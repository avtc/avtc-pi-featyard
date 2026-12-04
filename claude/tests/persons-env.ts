// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What a person's pi, featyard or Claude Code exports around a process of theirs, and
 * nothing of it in the environment of a worker that plays the plugin.
 *
 * The fake host starts the engine with the worker's environment, as the real hooks module
 * starts it with the host's. A worker started from an agent session inherits that session's
 * variables — the PI_SETTINGS_* of the person's extensions, a FEATYARD_* of their shell — and
 * the engine takes them for the session's own settings: a guardrail set to ask where the suite
 * plays a strict one, a compaction threshold of the person's where the suite names its own.
 * worker-env.ts removes them before any suite runs.
 */

/** The names that are the person's: their pi extensions' settings, featyard's, Claude Code's. */
const PERSONS_VARIABLES = /^(PI_|FY_|FEATYARD|CLAUDE_|ANTHROPIC_)/;

/** Whether a variable is the person's. */
export function isPersonsVariable(name: string): boolean {
  return PERSONS_VARIABLES.test(name);
}

/** `env` without the person's variables. The given object is left as it is. */
export function withoutPersonsVariables(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !isPersonsVariable(name)));
}
