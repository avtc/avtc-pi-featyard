// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The plugin's skills as the person runs them: what the model reads in the
 * place of a skill, and what running one does to the feature.
 *
 * What the model reads is compared with the golden render: the same template
 * pipeline, run here for the state the engine wrote, with the names the host
 * knows the plugin's commands, skills and tools by.
 */

import fs from "node:fs";
import path from "node:path";
import { type FakeHost, TYPED } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { renderSkillInvocation } from "../../tests/helpers/golden-matrix.js";
import { setTestSettings } from "../../tests/helpers/settings-test-helpers.js";
import {
  bandOf,
  closeSessions,
  PLUGIN,
  type PlayedSession,
  startSession,
  stateFileOf,
  stateOf,
} from "./session-kit.js";

const SKILLS = fs.readdirSync(path.join(PLUGIN, "skills")).sort();

const SLUG = "2026-01-05-skills-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;
const NO_ARGS = "";

/** How reviewers are dispatched under the default settings: fresh and as a fork in design and plan, fresh after. */
const DUAL = "new+fork";
const FRESH = "new";

/**
 * One feature's way through the nine skills: each with what the person passes
 * it, and the reviewers' dispatch mode of the phase the skill leaves the
 * feature in.
 */
const FLIGHT: [string, string, string][] = [
  ["fy-design", DESIGN_DOC, DUAL],
  ["fy-research", "how the importer reads a file", DUAL],
  ["fy-design-review", NO_ARGS, DUAL],
  ["fy-plan", DESIGN_DOC, DUAL],
  ["fy-plan-review", NO_ARGS, DUAL],
  ["fy-implement", PLAN_DOC, FRESH],
  ["fy-verify", NO_ARGS, FRESH],
  ["fy-review", "the importer only", FRESH],
  ["fy-finish", NO_ARGS, FRESH],
];

/** The variables the engine's process renders under, for a render in this process. */
function engineEnv(session: PlayedSession, forkMode: string): Record<string, string> {
  return {
    PI_FY_HOST: "claude",
    PI_FY_DATA_DIR: session.dataDir,
    PI_FY_HOME: session.home,
    PI_SUBAGENT_FORK_MODE: forkMode,
  };
}

/**
 * What the golden render's pipeline makes of the skill for the state the
 * engine wrote: in the session's repository, under the engine's variables and
 * the default settings.
 */
function rendered(session: PlayedSession, skill: string, args: string, forkMode: string): string {
  const state = stateOf(session, SLUG);
  if (state === null) throw new Error(`the engine wrote no state of ${SLUG}`);
  const invocation = args === NO_ARGS ? `/skill:${skill}` : `/skill:${skill} ${args}`;
  const env = engineEnv(session, forkMode);
  const savedEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const savedCwd = process.cwd();
  Object.assign(process.env, env);
  process.chdir(session.repo);
  try {
    setTestSettings(null);
    return renderSkillInvocation(invocation, { state, emptyLoops: {}, isAutoAgent: false });
  } finally {
    process.chdir(savedCwd);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/**
 * `text` with the names the host knows the plugin's things by: `/skill:<name>`
 * is `/featyard:<name>`, a command's colon is a hyphen, and a tool is
 * `mcp__featyard__<tool>` where it stands in backticks or is called.
 */
function inHostNames(text: string, host: FakeHost): string {
  const commands = new Set(host.commands.map((command) => command.name));
  let out = text.replace(/(?<![\w/\\.~-])\/skill:([\w-]+)/g, (found: string, name: string) =>
    SKILLS.includes(name) ? `/featyard:${name}` : found,
  );
  out = out.replace(/(?<![\w/\\.~-])\/([\w-]+):([\w-]+)(?!:\w)/g, (found: string, group: string, name: string) =>
    commands.has(`${group}-${name}`) ? `/${group}-${name}` : found,
  );
  for (const tool of host.tools) {
    out = out.replaceAll(`\`${tool.name}\``, `\`mcp__featyard__${tool.name}\``);
    out = out.replace(new RegExp(`(?<![\\w.-])${tool.name}\\(`, "g"), `mcp__featyard__${tool.name}(`);
  }
  return out;
}

describe("a skill the person runs", () => {
  afterEach(closeSessions);

  it("is answered with the golden render for the session's state, in the host's names", async () => {
    const session = await startSession({});
    for (const [skill, args, forkMode] of FLIGHT) {
      const answer = await session.host.skill(skill, args);
      const expected = inHostNames(rendered(session, skill, args, forkMode), session.host);
      expect(answer, skill).toBe(expected);

      // What holds for every state: pi's block of the skill, then the arguments, and nothing of pi's names.
      expect(answer.startsWith(`<skill name="${skill}" location="`), skill).toBe(true);
      expect(answer.endsWith(args === NO_ARGS ? "</skill>" : `</skill>\n\n${args}`), skill).toBe(true);
      expect(answer, skill).not.toContain("Base directory for this skill");
      expect(answer, skill).not.toContain("{{PI_FY_");
      expect(answer, skill).not.toContain("subagent(");
      expect(answer, skill).not.toMatch(/\/skill:fy-|\/fy:[a-z]/);
      expect(answer, skill).not.toMatch(/`(?:phase_ready|task_ready_advance|add_to_backlog|todo_[a-z]+)`/);
    }
    expect(FLIGHT.map(([skill]) => skill).sort()).toEqual(SKILLS);
    expect(await bandOf(session)).toEqual([`🅵 ■■■■■■◧ finish · ${SLUG}`]);
  });

  it("names the plugin's tools, commands and skills as the host knows them", async () => {
    const session = await startSession({});
    const design = await session.host.skill("fy-design", DESIGN_DOC);
    expect(design).toContain("`/fy-reset`");
    expect(design).toContain("`/featyard:fy-review`");
    const review = await session.host.skill("fy-design-review", NO_ARGS);
    expect(review).toContain("Agent({ subagent_type: 'featyard:fy-design-reviewer', ");
    expect(review).toContain("Agent({ subagent_type: 'fork', ");
    expect(review).toContain("prompt: '[featyard:fy-design-reviewer] ");
    const implement = await session.host.skill("fy-implement", PLAN_DOC);
    expect(implement).toContain("mcp__featyard__todo_init({");
    expect(implement).toContain("`mcp__featyard__task_ready_advance`");
  });

  it("fy-plan with a design document's path activates the feature at plan", async () => {
    const session = await startSession({});
    expect(await bandOf(session)).toEqual([]);

    const answer = await session.host.skill("fy-plan", DESIGN_DOC);

    const state = stateOf(session, SLUG);
    expect(state?.featureSlug).toBe(SLUG);
    expect(state?.workflow).toEqual({ currentPhase: "plan", designDoc: DESIGN_DOC, planDoc: null });
    expect(await bandOf(session)).toEqual([`🅵 ■◧□□□□□ plan · ${SLUG}`]);
    expect(answer).toContain(`**Design doc:** \`${DESIGN_DOC}\``);
  });

  it("fy-implement with a plan's path activates the feature at implement", async () => {
    const session = await startSession({});

    const answer = await session.host.skill("fy-implement", PLAN_DOC);

    const state = stateOf(session, SLUG);
    expect(state?.featureSlug).toBe(SLUG);
    expect(state?.workflow).toEqual({ currentPhase: "implement", designDoc: null, planDoc: PLAN_DOC });
    expect(await bandOf(session)).toEqual([`🅵 ■■◧□□□□ implement · ${SLUG}`]);
    expect(answer).toContain(`**Plan doc:** \`${PLAN_DOC}\``);
  });

  it("a path that names no feature moves the phase and activates none", async () => {
    const session = await startSession({});

    await session.host.skill("fy-plan", "docs/notes.md");

    expect(await bandOf(session)).toEqual(["🅵 ■◧□□□□□ plan"]);
    expect(fs.existsSync(path.dirname(stateFileOf(session, SLUG)))).toBe(false);
  });

  it("counts each design review and each plan review the person starts", async () => {
    const session = await startSession({});
    await session.host.skill("fy-design", DESIGN_DOC);
    expect(stateOf(session, SLUG)?.design).toMatchObject({ reviewActive: false, reviewLoopCount: 0 });

    const first = await session.host.skill("fy-design-review", NO_ARGS);
    expect(stateOf(session, SLUG)?.design).toMatchObject({ reviewActive: true, reviewLoopCount: 1 });
    expect(first).toContain("**Review loop:** `0`");
    expect(await bandOf(session)).toEqual([`🅵 ◧□□□□□□ design #1 · ${SLUG}`]);

    const second = await session.host.skill("fy-design-review", NO_ARGS);
    expect(stateOf(session, SLUG)?.design).toMatchObject({ reviewActive: true, reviewLoopCount: 2 });
    expect(second).toContain("**Review loop:** `1`");
    expect(await bandOf(session)).toEqual([`🅵 ◧□□□□□□ design #2 · ${SLUG}`]);

    await session.host.skill("fy-plan", DESIGN_DOC);
    await session.host.skill("fy-plan-review", NO_ARGS);
    expect(stateOf(session, SLUG)?.plan).toMatchObject({ reviewActive: true, reviewLoopCount: 1 });
    expect(stateOf(session, SLUG)?.design).toMatchObject({ reviewLoopCount: 2 });
    expect(await bandOf(session)).toEqual([`🅵 ■◧□□□□□ plan #1 · ${SLUG}`]);
  });

  it("is answered with the reason while the engine cannot run", async () => {
    const session = await startSession({ node: async () => ({ exitCode: 1, stdout: "", stderr: "not found" }) });
    expect(session.host.availability()).toMatchObject({ kind: "unavailable", reason: { code: "node" } });

    for (const skill of SKILLS) {
      expect(await session.host.skill(skill, DESIGN_DOC), skill).toBe(
        "featyard is unavailable: Node ≥ 22.13 not found. Fix it and run the skill again.",
      );
    }
    expect(stateOf(session, SLUG)).toBeNull();
  });
});

describe("a prompt the person types", () => {
  afterEach(closeSessions);

  it("enters the session as it was typed", async () => {
    const session = await startSession({});
    const typed = "what does the build script do?";

    expect(await session.host.prompt(typed, TYPED)).toEqual({ drop: null, text: typed, context: [] });
    expect(await bandOf(session)).toEqual([]);
  });
});
