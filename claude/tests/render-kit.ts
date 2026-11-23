// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What a suite expects the model to read in the place of a skill: the golden
 * render's pipeline, run in the suite's process for the state the engine
 * wrote, then put into the names the host knows the plugin's things by.
 */

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { FakeHost } from "avtc-claude-pi-bridge/testing";
import { _setExecSync } from "../../src/git/worktrees/worktree-lifecycle.js";
import { renderAgentBody, renderSkillInvocation } from "../../tests/helpers/golden-matrix.js";
import { setTestSettings } from "../../tests/helpers/settings-test-helpers.js";
import { PLUGIN, type PlayedSession, stateOf } from "./session-kit.js";

/** The plugin's skills, by name. */
export const SKILLS = fs.readdirSync(path.join(PLUGIN, "skills")).sort();

/** A skill run with nothing after its name. */
export const NO_ARGS = "";

/** How reviewers are dispatched unless the person's settings say otherwise: fresh and as a fork in design and plan, fresh after. */
export const DUAL = "new+fork";
export const FRESH = "new";

/** The file of the settings a person changed, under the host's config folder and under a project's `.claude`. */
const SETTINGS_FILE = "avtc-pi-featyard-settings.json";

/** The settings the session's person changed: the ones for every project, then this project's over them. */
function settingsOf(session: PlayedSession): Parameters<typeof setTestSettings>[0] {
  const files = [path.join(session.configDir, SETTINGS_FILE), path.join(session.repo, ".claude", SETTINGS_FILE)];
  const changed = files.filter((file) => fs.existsSync(file)).map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  return Object.assign({}, ...changed);
}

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
 * Put this process where the engine's renders: under its variables, in the
 * session's repository, with the person's settings. The answer puts the
 * variables and the folder back.
 */
function asEngine(session: PlayedSession, forkMode: string): () => void {
  const env = engineEnv(session, forkMode);
  const savedEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const savedCwd = process.cwd();
  Object.assign(process.env, env);
  process.chdir(session.repo);
  setTestSettings(settingsOf(session));
  // The repository's root is remembered once found: a render for another session's repository finds it anew.
  _setExecSync(execSync);
  return () => {
    process.chdir(savedCwd);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

/**
 * What the golden render's pipeline makes of the skill for the state the
 * engine wrote of the feature `slug`: in the session's repository, under the
 * engine's variables and the person's settings. `forkMode` is the reviewers'
 * dispatch mode of the phase the feature is in.
 */
function rendered(session: PlayedSession, slug: string, skill: string, args: string, forkMode: string): string {
  const state = stateOf(session, slug);
  if (state === null) throw new Error(`the engine wrote no state of ${slug}`);
  const invocation = args === NO_ARGS ? `/skill:${skill}` : `/skill:${skill} ${args}`;
  const leave = asEngine(session, forkMode);
  try {
    return renderSkillInvocation(invocation, { state, emptyLoops: {}, isAutoAgent: false });
  } finally {
    leave();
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

/** What the model reads in the place of the skill, as the suite expects it for the state the engine wrote. */
export function expectedSkill(
  session: PlayedSession,
  slug: string,
  skill: string,
  args: string,
  forkMode: string,
): string {
  return inHostNames(rendered(session, slug, skill, args, forkMode), session.host);
}

/** A dispatch that gives the agent no task: what its type is registered with. */
export const NO_TASK = null;
/** No feature is in work. */
export const NO_FEATURE = null;

/** The end of the name an agent goes by when it runs as a fork. */
const FORK_SUFFIX = "-fork";

/** An agent's file without its frontmatter and the space around the rest: its prompt before anything is rendered into it. */
function agentBody(agent: string): string {
  const text = fs.readFileSync(path.join(PLUGIN, "..", "agents", `${agent}.md`), "utf8");
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
}

/**
 * The role instructions an agent reads, as the suite expects them for a
 * dispatch: the extension's own render of the agent's file for the state the
 * engine wrote of the feature `slug` (null for a session without a feature),
 * in the host's names. For an agent that preloads no skill.
 */
export async function expectedAgent(
  session: PlayedSession,
  slug: string | null,
  agent: string,
  task: string | null,
  isFork: boolean,
): Promise<string> {
  const state = slug === NO_FEATURE ? NO_FEATURE : stateOf(session, slug);
  const leave = asEngine(session, FRESH);
  try {
    const agentName = isFork ? `${agent}${FORK_SUFFIX}` : agent;
    return inHostNames(await renderAgentBody(agentBody(agent), { agentName, task, isFork }, state), session.host);
  } finally {
    leave();
  }
}
