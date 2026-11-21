// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { afterEach, describe, expect, test } from "vitest";
import {
  dispatchBlock,
  dispatchCall,
  dispatchExample,
  nestedSubagentsEnabled,
  worktreeCreationFailedNote,
  worktreeDispatchNote,
  worktreeToolPathsNote,
} from "../../src/prompts/host-vocabulary.js";

/** The dispatch syntax follows the host: pi's `subagent` tool, or the Agent tool under PI_FY_HOST=claude. */
describe("host vocabulary", () => {
  afterEach(() => {
    delete process.env.PI_FY_HOST;
    delete process.env.PI_FY_CAP_NESTED_SUBAGENTS;
    delete process.env.PI_SUBAGENT_FORK_MODE;
  });

  const verifier = { agent: "fy-task-verifier", task: "..." };
  const reviewer = { agent: "fy-quality-reviewer", task: "<filled template>" };

  describe("pi host", () => {
    test("an inline call names the subagent tool, in the quote style asked for", () => {
      expect(dispatchCall(verifier, '"')).toBe('subagent({ agent: "fy-task-verifier", task: "..." })');
      expect(dispatchCall(verifier, "'")).toBe("subagent({ agent: 'fy-task-verifier', task: '...' })");
    });

    test("a block follows its layout", () => {
      expect(dispatchBlock([verifier], "single")).toBe(
        'subagent({\n  tasks: [{ agent: "fy-task-verifier", task: "..." }]\n})',
      );
      expect(dispatchBlock([verifier], "single-template")).toBe(
        'subagent({\n  tasks: [{ agent: "fy-task-verifier", task: `...` }],\n})',
      );
      expect(dispatchBlock([verifier, reviewer], "list")).toBe(
        [
          "subagent({",
          "  tasks: [",
          '    { agent: "fy-task-verifier", task: "..." },',
          '    { agent: "fy-quality-reviewer", task: "<filled template>" },',
          "  ],",
          "})",
        ].join("\n"),
      );
    });

    test("the fork mode and the nesting flag leave the text unchanged", () => {
      const plain = dispatchBlock([reviewer], "single");
      const example = dispatchExample("reviewer-researcher");
      process.env.PI_SUBAGENT_FORK_MODE = "new+fork";
      process.env.PI_FY_CAP_NESTED_SUBAGENTS = "0";
      expect(dispatchBlock([reviewer], "single")).toBe(plain);
      expect(dispatchExample("reviewer-researcher")).toBe(example);
    });
  });

  describe("worktree notes", () => {
    test("pi tells the model to pass the worktree as the dispatch working directory", () => {
      expect(worktreeDispatchNote("/repo/.worktrees/x")).toContain('cwd: "/repo/.worktrees/x"');
      expect(worktreeToolPathsNote()).toContain("use relative paths as normal");
      expect(worktreeCreationFailedNote()).toContain("Do NOT set cwd on subagent dispatches");
    });

    test("claude describes the automatic redirect and names no working directory parameter", () => {
      process.env.PI_FY_HOST = "claude";
      expect(worktreeDispatchNote("/repo/.worktrees/x")).not.toContain("cwd");
      expect(worktreeToolPathsNote()).toContain("redirects file and shell tools into the worktree");
      expect(worktreeCreationFailedNote()).toBe(
        "⚠️ Worktree creation failed. You are working in the main repo directory.",
      );
    });
  });

  describe("claude host", () => {
    test("an inline call names the Agent tool and the namespaced agent type", () => {
      process.env.PI_FY_HOST = "claude";
      expect(dispatchCall(verifier, '"')).toBe(
        'Agent({ subagent_type: "featyard:fy-task-verifier", description: "<3-5 word label>", prompt: "..." })',
      );
    });

    test("a block lists one Agent call per agent, with the wait note", () => {
      process.env.PI_FY_HOST = "claude";
      const single = dispatchBlock([verifier], "single").split("\n");
      expect(single).toHaveLength(2);
      expect(single[0]).toContain("wait for every report");
      const several = dispatchBlock([verifier, reviewer], "list").split("\n");
      expect(several).toHaveLength(4);
      expect(several[0]).toContain("one message");
      expect(several[3]).toContain('subagent_type: "featyard:fy-quality-reviewer"');
    });

    test("fork mode forks review agents only, with the role marker in the prompt", () => {
      process.env.PI_FY_HOST = "claude";
      process.env.PI_SUBAGENT_FORK_MODE = "fork";
      expect(dispatchCall(reviewer, '"')).toBe(
        'Agent({ subagent_type: "fork", description: "<3-5 word label>", prompt: "[featyard:fy-quality-reviewer] <filled template>" })',
      );
      expect(dispatchCall(verifier, '"')).toContain('subagent_type: "featyard:fy-task-verifier"');
    });

    test("new+fork dispatches a review agent twice", () => {
      process.env.PI_FY_HOST = "claude";
      process.env.PI_SUBAGENT_FORK_MODE = "new+fork";
      const lines = dispatchBlock([reviewer], "single").split("\n");
      expect(lines.filter((line) => line.startsWith("Agent("))).toHaveLength(2);
      expect(lines.at(-1)).toContain('subagent_type: "fork"');
    });

    test("without nesting, a reviewer's own dispatch example becomes a note", () => {
      process.env.PI_FY_HOST = "claude";
      expect(nestedSubagentsEnabled()).toBe(true);
      expect(dispatchExample("reviewer-researcher")).toContain("featyard:fy-researcher");
      process.env.PI_FY_CAP_NESTED_SUBAGENTS = "0";
      expect(nestedSubagentsEnabled()).toBe(false);
      expect(dispatchExample("reviewer-researcher")).not.toContain("Agent(");
      expect(dispatchExample("researcher")).toContain("featyard:fy-researcher");
    });
  });
});
