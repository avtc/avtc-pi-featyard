// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A worker that plays the plugin has none of the person's environment: what their pi,
 * featyard or Claude Code exported around vitest is left out, and nothing else is.
 */
import { describe, expect, it } from "vitest";
import { withoutPersonsVariables } from "../../claude/tests/persons-env.js";

describe("the environment of a suite's worker", () => {
  it("leaves out what a person's pi, featyard and Claude Code export, and keeps the rest", () => {
    const env = {
      PATH: "C:\\bin",
      TEMP: "C:\\temp",
      PI_SETTINGS_PARALLEL_WORK_GUARDRAIL: '{"parallelWorkGuardrail":"ask"}',
      PI_FY_SETTINGS: '{"interTaskCompact":"none"}',
      PI_SUBAGENT_TOOLS_ADD: "todo_init",
      FEATYARD_DATA_DIR: "C:\\person",
      CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
      ANTHROPIC_API_KEY: "sk-person",
      VITEST: "true",
    };
    expect(withoutPersonsVariables(env)).toEqual({ PATH: "C:\\bin", TEMP: "C:\\temp", VITEST: "true" });
    expect(Object.keys(env)).toHaveLength(9); // the given environment is left as it is
  });
});
