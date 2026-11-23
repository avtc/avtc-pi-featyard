// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { _resetFeatureState } from "../../src/index.js";
import { initSubagentIntegration } from "../../src/integrations/subagent-integration.js";
import {
  buildCurrentBranchAutoAgentSection,
  buildCurrentBranchInteractiveSection,
  buildWorktreeAutoAgentSection,
  buildWorktreeInteractiveSection,
  type FinishContext,
} from "../../src/prompts/finish-instructions.js";
import { expandSkillCommand, type GetAutoAgentCb, substituteTemplates } from "../../src/prompts/skill-expansion.js";
import { buildTaskGateSkill } from "../../src/prompts/task-gate-skill.js";
import { setHandlerRef } from "../../src/shared/workflow-refs.js";
import type { FeatureSession } from "../../src/state/feature-session.js";
import { createFeatureStateFromKanban, type FeatureState } from "../../src/state/feature-state.js";
import { initGitDir } from "./git-template.js";
import { setSetting, setTestSettings } from "./settings-test-helpers.js";
import { resetSettingsToDefaults, withTempCwd } from "./workflow-monitor-test-helpers.js";

/** The package root: the folder holding `skills/` and `agents/`. */
const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..", "..");

const GOLDEN_SLUG = "golden-slug";
const GOLDEN_TASK = "Task 2: golden task";
const GOLDEN_NEXT_TASK = "Task 3: next golden task";

/** One rendering case: a name and the settings it varies from the defaults. */
export interface GoldenCase {
  name: string;
  settings: Record<string, string>;
}

/** A pseudo-setting: whether an auto-agent drives the session (changes the finish instructions). */
const AUTO_AGENT_AXIS = "autoAgent";

/** Settings varied one at a time from the defaults. */
const SINGLE_AXES: Record<string, string[]> = {
  implementMode: ["current-session", "subagent-driven", "subagent-driven-fork"],
  featureReviewMode: ["general", "comprehensive"],
  planReviewMode: ["in-session", "parallel-subagents"],
  perTaskReviewMode: ["off", "general"],
  verifyPhases: ["off", "verify", "plan+verify", "plan+implement+verify"],
  branchPolicy: ["current-branch", "worktree"],
  designDocStorage: ["local", "committed"],
  uatMode: ["off", "after-review", "after-finish"],
  nestedResearchers: ["off", "on"],
  planReviewSubagentsMode: ["new", "fork", "new+fork"],
  featureReviewSubagentsMode: ["new", "fork", "new+fork"],
  [AUTO_AGENT_AXIS]: ["off", "on"],
};

/** Setting pairs whose values interact in the rendered text: covered in full. */
const PAIR_AXES: [string, string][] = [
  ["planReviewSubagentsMode", "planReviewMode"],
  ["featureReviewSubagentsMode", "featureReviewMode"],
  ["implementMode", "nestedResearchers"],
];

/** The case list: defaults, each setting alone, and the interacting pairs. */
export function goldenCases(): GoldenCase[] {
  const cases: GoldenCase[] = [{ name: "default", settings: {} }];
  for (const [key, values] of Object.entries(SINGLE_AXES)) {
    for (const value of values) cases.push({ name: `${key}=${value}`, settings: { [key]: value } });
  }
  for (const [first, second] of PAIR_AXES) {
    for (const a of SINGLE_AXES[first] ?? []) {
      for (const b of SINGLE_AXES[second] ?? []) {
        cases.push({ name: `${first}=${a},${second}=${b}`, settings: { [first]: a, [second]: b } });
      }
    }
  }
  return cases;
}

type PromptTransformer = (
  systemPrompt: string,
  context: { agentName: string; task: string | null; isFork: boolean },
) => Promise<string> | string;

/** Wire the real subagent integration against a recording `pi` and return its prompt transformer. */
function captureAgentTransformer(): PromptTransformer {
  const listeners = new Map<string, (data: unknown) => void>();
  const fakePi = {
    on: () => undefined,
    events: {
      on: (name: string, listener: (data: unknown) => void) => {
        listeners.set(name, listener);
        return () => listeners.delete(name);
      },
    },
  };
  initSubagentIntegration(fakePi as unknown as ExtensionAPI);
  let transformer: PromptTransformer | null = null;
  listeners.get("pi-subagent:ready")?.({
    addPromptTransformer: (fn: PromptTransformer) => {
      transformer = fn;
    },
    addModelResolver: () => undefined,
    addSkillPaths: () => undefined,
    addAgentsPaths: () => undefined,
  });
  if (!transformer) throw new Error("subagent integration registered no prompt transformer");
  return transformer;
}

function stripFrontmatterBlock(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

function listNames(dir: string, pick: (entry: fs.Dirent) => string | null): string[] {
  return fs
    .readdirSync(path.join(PACKAGE_ROOT, dir), { withFileTypes: true })
    .map(pick)
    .filter((name): name is string => name !== null)
    .sort();
}

/** Replace machine- and day-specific text so a render compares across machines and days. */
function normalize(text: string, cwd: string): string {
  const roots: [string, string][] = [
    [fs.realpathSync(cwd), "<CWD>"],
    [cwd, "<CWD>"],
    [PACKAGE_ROOT, "<PKG>"],
  ];
  let out = text;
  for (const [root, label] of roots) {
    out = out.replaceAll(root, label).replaceAll(root.replaceAll("\\", "/"), label);
  }
  out = out.replace(/<(?:CWD|PKG)>[^\s"'`)]*/g, (token) => token.replaceAll("\\", "/"));
  return out.replace(/\b20\d{2}-\d{2}-\d{2}\b/g, "<DATE>").replaceAll("\r\n", "\n");
}

/** The phases a skill is rendered under: phase-scoped markers resolve differently in each. */
const GOLDEN_PHASES = ["design", "plan", "implement", "review"] as const;
type GoldenPhase = (typeof GOLDEN_PHASES)[number];

function makeGoldenState(cwd: string, phase: GoldenPhase): FeatureState {
  const state = createFeatureStateFromKanban(GOLDEN_SLUG, {
    lane: "in-progress",
    branch: `feature/${GOLDEN_SLUG}`,
    worktreePath: path.join(cwd, ".worktrees", GOLDEN_SLUG),
  });
  state.git = { ...state.git, baseBranch: "main", baseCommitSha: "abc1234" };
  state.workflow = {
    ...state.workflow,
    designDoc: `.featyard/designs/${GOLDEN_SLUG}-design.md`,
    planDoc: `.featyard/task-plans/${GOLDEN_SLUG}-task-plan.md`,
  };
  state.workflow.currentPhase = phase;
  state.design = { doc: state.workflow.designDoc, reviewActive: phase === "design", reviewLoopCount: 1 };
  state.plan = { doc: state.workflow.planDoc, verifyLoopCount: 0, reviewActive: phase === "plan", reviewLoopCount: 2 };
  state.implement = { ...state.implement, currentTask: GOLDEN_TASK };
  return state;
}

/** The session surface the template pipeline reads: the active feature and its phase. */
function sessionFor(featureState: FeatureState): FeatureSession {
  return {
    getActiveFeatureState: () => featureState,
    getActiveFeatureSlug: () => featureState.featureSlug,
    getWorkflowState: () => featureState.workflow,
  } as unknown as FeatureSession;
}

/** What a session's feature has beside its state when a skill is rendered. */
export interface SkillRenderSession {
  /** The active feature, as the session holds it. */
  state: FeatureState;
  /** The reviewers' empty-loop counts of the feature. */
  emptyLoops: Record<string, number>;
  /** Whether an auto-agent drives the session. */
  isAutoAgent: boolean;
}

/**
 * What a skill invocation (`/skill:<name> <args>`) renders to through the real template pipeline
 * for a session's feature, under the settings and host variables in force.
 */
export function renderSkillInvocation(invocation: string, session: SkillRenderSession): string {
  const getAutoAgentCb = (() => ({ isActive: () => session.isAutoAgent })) as unknown as GetAutoAgentCb;
  return expandSkillCommand(
    invocation,
    sessionFor(session.state),
    () => session.emptyLoops,
    session.state,
    getAutoAgentCb,
    null,
  );
}

/** How an agent is dispatched: the name it goes by, its task, and whether it runs as a fork. */
export interface AgentDispatch {
  agentName: string;
  task: string | null;
  isFork: boolean;
}

/**
 * What an agent's `body` renders to through the real subagent integration for a dispatch, in a
 * session whose active feature is `state` (null when it has none), under the settings and host
 * variables in force.
 */
export async function renderAgentBody(
  body: string,
  dispatch: AgentDispatch,
  state: FeatureState | null,
): Promise<string> {
  setHandlerRef(state === null ? null : sessionFor(state));
  try {
    return await captureAgentTransformer()(body, dispatch);
  } finally {
    setHandlerRef(null);
  }
}

/**
 * Render every prompt artifact for one case through the real template pipeline, with `hostEnv`
 * set for the duration (the host integration variables):
 * each skill, each agent body (fresh and fork), the task-gate block and the finish instructions.
 * Returns artifact name → normalized text.
 */
export async function renderGoldenArtifacts(
  goldenCase: GoldenCase,
  hostEnv: Record<string, string>,
): Promise<Record<string, string>> {
  const savedEnv = Object.fromEntries(Object.keys(hostEnv).map((key) => [key, process.env[key]]));
  Object.assign(process.env, hostEnv);
  try {
    return await renderArtifacts(goldenCase);
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function renderArtifacts(goldenCase: GoldenCase): Promise<Record<string, string>> {
  setTestSettings(null);
  const cwd = withTempCwd();
  initGitDir(cwd);
  _resetFeatureState();
  resetSettingsToDefaults();
  for (const [key, value] of Object.entries(goldenCase.settings)) {
    if (key !== AUTO_AGENT_AXIS) setSetting(key, value);
  }
  const isAutoAgent = goldenCase.settings[AUTO_AGENT_AXIS] === "on";
  const getAutoAgentCb = (() => ({ isActive: () => isAutoAgent })) as unknown as GetAutoAgentCb;
  const emptyLoops: Record<string, number> = { "fy-security-reviewer": 2, "fy-performance-reviewer": 1 };
  const getEmptyLoops = (): Record<string, number> => emptyLoops;

  const state = makeGoldenState(cwd, "implement");
  const artifacts: Record<string, string> = {};
  const put = (name: string, text: string): void => {
    artifacts[name] = normalize(text, cwd);
  };

  const skills = listNames("skills", (entry) => (entry.isDirectory() ? entry.name : null));
  for (const phase of GOLDEN_PHASES) {
    const phaseState = makeGoldenState(cwd, phase);
    for (const skill of skills) {
      put(
        `skill:${skill}@${phase}`,
        renderSkillInvocation(`/skill:${skill} golden-args`, { state: phaseState, emptyLoops, isAutoAgent }),
      );
    }
  }

  const previousFeature = process.env.PI_FY_FEATURE;
  process.env.PI_FY_FEATURE = GOLDEN_SLUG;
  setHandlerRef(sessionFor(state));
  try {
    const transform = captureAgentTransformer();
    const agents = listNames("agents", (entry) => (entry.name.endsWith(".md") ? entry.name.slice(0, -3) : null));
    for (const agent of agents) {
      const body = stripFrontmatterBlock(fs.readFileSync(path.join(PACKAGE_ROOT, "agents", `${agent}.md`), "utf8"));
      for (const isFork of [false, true]) {
        const rendered = await transform(body, { agentName: agent, task: "golden agent task", isFork });
        put(`agent:${agent}:${isFork ? "fork" : "new"}`, rendered);
      }
    }
  } finally {
    setHandlerRef(null);
    if (previousFeature === undefined) delete process.env.PI_FY_FEATURE;
    else process.env.PI_FY_FEATURE = previousFeature;
  }

  const substitute = (text: string): string =>
    substituteTemplates(text, sessionFor(state), getEmptyLoops, state, getAutoAgentCb, null).text;
  const gates: [string, number, boolean, boolean, string | null][] = [
    ["gate:round1:verifier+reviewer", 1, true, true, GOLDEN_NEXT_TASK],
    ["gate:round2:verifier", 2, true, false, GOLDEN_NEXT_TASK],
    ["gate:round1:reviewer:last", 1, false, true, null],
  ];
  for (const [name, round, runVerifier, runReviewer, next] of gates) {
    put(name, buildTaskGateSkill({ round, task: GOLDEN_TASK, next, runVerifier, runReviewer }, substitute));
  }

  const finishContext: FinishContext = {
    baseBranch: "main",
    currentBranch: `feature/${GOLDEN_SLUG}`,
    worktreePath: path.join(cwd, ".worktrees", GOLDEN_SLUG),
    mainRepoPath: cwd,
    slug: GOLDEN_SLUG,
    worktreeFallbackWarning: null,
  };
  put("finish:worktree:auto", buildWorktreeAutoAgentSection(finishContext));
  put("finish:worktree:interactive", buildWorktreeInteractiveSection(finishContext));
  put("finish:current-branch:auto", buildCurrentBranchAutoAgentSection(finishContext));
  put("finish:current-branch:interactive", buildCurrentBranchInteractiveSection(finishContext));

  return artifacts;
}

/** A short stable digest of one artifact. */
export function digest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

/** All artifacts of a case as one reviewable document. */
export function joinArtifacts(artifacts: Record<string, string>): string {
  return Object.entries(artifacts)
    .map(([name, text]) => `===== ${name} =====\n${text}\n`)
    .join("\n");
}
