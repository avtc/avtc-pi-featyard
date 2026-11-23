// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The plugin's hook on tool calls: it guards while the engine answers, and is
 * never in a tool's way when the engine does not.
 */

import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import { NO_NODE, NOTHING_SAID, started, WITH_NODE } from "./session.js";

const RAN = { stdout: "ran", stderr: "", interrupted: false };
const PUSH = { tool: "Bash", command: "git push" } as const;
const PUBLISH_REASON =
  "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.";
const READY_TOOL = "mcp__featyard__phase_ready";
const READY_ANSWER = "Phase ready: design → plan.";

/** The host runs every tool that reaches it. Returns the calls it ran. */
function hostRuns(on: On): unknown[] {
  const ran: unknown[] = [];
  on("tool.call", (_$, e) => {
    ran.push(e);
    return { result: RAN };
  });
  return ran;
}

test("a call a guardrail refuses does not run, and the model reads the reason", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "event" && call.event === "tool.call"
      ? { done: { result: { deny: PUBLISH_REASON, input: null }, effects: [] } }
      : NOTHING_SAID;
  expect(await $.tool.call(PUSH)).toEqual({ deny: PUBLISH_REASON });
  expect(ran).toEqual([]);
  expect(engine.events("tool.call")).toMatchObject([{ name: "Bash", input: { command: "git push" } }]);
});

test("a call the guardrails leave alone runs as it came, and its end is told", async ($, on) => {
  const ran = hostRuns(on);
  const { engine, clock } = await started($, on, WITH_NODE);
  expect(await $.tool.call({ tool: "Bash", command: "npm test" })).toMatchObject({ result: RAN });
  await clock.settle();
  expect(ran).toMatchObject([{ tool: "Bash", command: "npm test" }]);
  expect(engine.events("tool.result")).toMatchObject([
    { name: "Bash", input: { command: "npm test" }, isError: false },
  ]);
});

test("a subagent's call is guarded as the main loop's is", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "event" && call.event === "tool.call"
      ? { done: { result: { deny: PUBLISH_REASON, input: null }, effects: [] } }
      : NOTHING_SAID;
  expect(await $.tool.call({ ...PUSH, agentId: "agent-1" })).toEqual({ deny: PUBLISH_REASON });
  expect(ran).toEqual([]);
});

test("a call goes on untouched when the engine answers with an error", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = () => ({ error: { code: "internal", message: "a guardrail threw" } });
  expect(await $.tool.call(PUSH)).toMatchObject({ result: RAN });
  expect(ran).toMatchObject([PUSH]);
});

test("a call goes on untouched when the engine cannot be reached", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = () => {
    throw new Error("connection refused");
  };
  expect(await $.tool.call(PUSH)).toMatchObject({ result: RAN });
  expect(ran).toMatchObject([PUSH]);
});

test("a call goes on untouched once the engine is gone", async ($, on) => {
  const ran = hostRuns(on);
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.exit(1);
  await clock.settle();
  const before = engine.calls.length;
  expect(await $.tool.call(PUSH)).toMatchObject({ result: RAN });
  expect(engine.calls).toHaveLength(before);
  expect(ran).toHaveLength(1);
});

test("a call goes on untouched on a machine without Node", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, NO_NODE);
  expect(await $.tool.call(PUSH)).toMatchObject({ result: RAN });
  expect(engine.calls).toEqual([]);
  expect(ran).toHaveLength(1);
});

test("featyard's own tool is run by the engine, and the host runs nothing for it", async ($, on) => {
  const ran = hostRuns(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "tool"
      ? {
          done: {
            result: { content: [{ type: "text", text: READY_ANSWER }], details: null, isError: false },
            effects: [],
          },
        }
      : NOTHING_SAID;
  expect(await $.tool.call({ tool: READY_TOOL, issuesFound: 0 })).toEqual({ result: READY_ANSWER });
  expect(engine.calls.filter((call) => call.op === "tool")).toMatchObject([
    { op: "tool", name: "phase_ready", params: { issuesFound: 0 } },
  ]);
  expect(ran).toEqual([]);
});
