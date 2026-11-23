// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What a suite expects the model to read in the place of a skill: the golden
 * render's pipeline, run in the suite's process for the state the engine
 * wrote, then put into the names the host knows the plugin's things by.
 */

import fs from "node:fs";
import path from "node:path";
import type { FakeHost } from "avtc-claude-pi-bridge/testing";
import { renderSkillInvocation } from "../../tests/helpers/golden-matrix.js";
import { setTestSettings } from "../../tests/helpers/settings-test-helpers.js";
import { PLUGIN, type PlayedSession, stateOf } from "./session-kit.js";

/** The plugin's skills, by name. */
export const SKILLS = fs.readdirSync(path.join(PLUGIN, "skills")).sort();

/** A skill run with nothing after its name. */
export const NO_ARGS = "";

/** How reviewers are dispatched under the default settings: fresh and as a fork in design and plan, fresh after. */
export const DUAL = "new+fork";
export const FRESH = "new";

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
 * engine wrote of the feature `slug`: in the session's repository, under the
 * engine's variables and the default settings. `forkMode` is the reviewers'
 * dispatch mode of the phase the feature is in.
 */
function rendered(session: PlayedSession, slug: string, skill: string, args: string, forkMode: string): string {
  const state = stateOf(session, slug);
  if (state === null) throw new Error(`the engine wrote no state of ${slug}`);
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
