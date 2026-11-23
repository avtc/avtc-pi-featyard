// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What the plugin keeps of a feature, and where it takes the work up again.
 *
 * A feature's state is a file in the project's store. What belongs to one
 * conversation (the feature it works on, the todo list) is in the session's
 * journal, which the bridge keeps beside the host's own files: a conversation
 * that is resumed gets it back, in a new process of the host as well as after
 * the engine was started again.
 */

import path from "node:path";
import { type FakeHost, type FakeTurn, shellRan } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  bandWhen,
  closeSessions,
  commitRepo,
  journalOf,
  type PlayedSession,
  reopen,
  restartEngine,
  startSession,
  startWith,
  stateOf,
  writeSettings,
} from "./session-kit.js";
import { advance, callOwn, featureOf, MAIN_LOOP, NO_INPUT, ready, settle } from "./turn-kit.js";

const SLUG = "2026-01-05-state-suite";
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;

const FEATYARD = "avtc-pi-featyard";
const KEPT = "the-kept-conversation";
const FIRST_TASK = "1 The reader";
const LAST_TASK = "2 The writer";
const CLEAN = { verifierIssuesFixed: 0, reviewerIssuesFixed: 0 };

const TODO_INIT = "mcp__featyard__todo_init";
const TODO_COMPLETE = "mcp__featyard__todo_complete";
const TODO_LIST = "mcp__featyard__todo_list";
const ITEMS = [
  { name: "Read the file", details: "Open it and parse the header." },
  { name: "Write the file", details: "Serialize and flush." },
];
/** The list with its first item done. */
const LISTED = { result: "✅ 1 Read the file\n▶ 2 Write the file" };

/** The band of a feature whose first task is in work, with the first todo item done. */
const MID_TASK = [`🅵 ■■◧□□□□ implement · 1. ${SLUG} ▶ ${FIRST_TASK}`, "TODO: 1/2 ▶ 2: Write the file"];

const GATE_RESULT = "End your turn, wait for instructions.";
const UNAVAILABLE = "⚠ featyard unavailable — the engine stopped: it exited with code null";
const TESTS_FIRST = "Tests have not passed yet. Run the test suite and ensure it passes before calling phase_ready.";

/** The feature's implementation with its first task in work and the first of two todo items done; the turn goes on. */
async function taskInWork(host: FakeHost): Promise<FakeTurn> {
  await host.skill("fy-implement", PLAN_DOC);
  const turn = await host.turn(MAIN_LOOP);
  await advance(turn, { taskToActivate: FIRST_TASK });
  await callOwn(turn, TODO_INIT, { items: ITEMS });
  await callOwn(turn, TODO_COMPLETE, { id: "1" });
  return turn;
}

/** The head of the gate the model reads when it reports the first task ready. */
function gateHead(round: number): string {
  return `<skill name="fy-task-gate" location=" ">\n# Per-Task Gate — Round ${round}\n\nTask "${FIRST_TASK}" is not ready to advance.`;
}

/** Who wrote the entries of the kept conversation's journal, each writer once, in the order they first wrote. */
function writersOf(session: PlayedSession): string[] {
  return [...new Set(journalOf(session, KEPT).map((entry) => entry.customType))];
}

describe("a conversation the person takes up again in a new process", () => {
  afterEach(closeSessions);

  it.each([
    ["resumes it", "resume"],
    // The host does not always say that a conversation is an old one: the journal does.
    ["starts with it", "startup"],
  ])(
    "has the feature and the todo list where they were, when the host %s",
    async (_how, source) => {
      const first = await startSession({ sessionId: KEPT });
      await (await taskInWork(first.host)).end("Done.", "answer");
      expect(await bandWhen(first, MID_TASK)).toEqual(MID_TASK);
      const before = featureOf(first, SLUG);
      expect(writersOf(first)).toEqual(["featyard_state", "pi_todo"]);

      const again = await reopen(first, { sessionId: KEPT });
      const { host } = again;
      await host.start(source);
      expect(await bandWhen(again, MID_TASK)).toEqual(MID_TASK);
      expect(featureOf(again, SLUG)).toEqual(before);
      // Nothing is asked, entered or said: the work is simply there.
      await settle();
      expect(host.asks).toEqual([]);
      expect(host.submits).toEqual([]);
      expect(host.toasts).toEqual([]);

      // The model goes on from the task and the list it had.
      const turn = await host.turn(MAIN_LOOP);
      expect(await callOwn(turn, TODO_LIST, NO_INPUT)).toEqual(LISTED);
      const gate = await advance(turn, { taskToActivate: LAST_TASK });
      expect(gate.result).toBe(GATE_RESULT);
      expect(gate.context?.[0]?.startsWith(gateHead(1))).toBe(true);
      expect(featureOf(again, SLUG).implement).toEqual({
        currentTask: FIRST_TASK,
        taskReviewRounds: { "1-the-reader": 1 },
      });
      await turn.end("Done.", "answer");
    },
    120_000,
  );

  it("leaves the feature in its file for a conversation that is new", async () => {
    const first = await startSession({ sessionId: KEPT });
    await (await taskInWork(first.host)).end("Done.", "answer");
    const before = featureOf(first, SLUG);

    const other = await reopen(first, { sessionId: "another-conversation" });
    const { host } = other;
    await host.start("startup");
    await settle();
    expect(await bandWhen(other, [])).toEqual([]);
    expect(host.asks).toEqual([]);
    const turn = await host.turn(MAIN_LOOP);
    expect(await advance(turn, { taskToActivate: LAST_TASK })).toEqual({
      result: "Not available outside featyard implement phase.",
    });
    expect(await callOwn(turn, TODO_LIST, NO_INPUT)).toEqual({
      result: "No todos active. Use todo_init to create a list.",
    });
    await turn.end("Done.", "answer");
    expect(stateOf(other, SLUG)).toEqual(before);

    // The person takes the feature up by its plan: it is where it was. The todo list was the other conversation's.
    await host.skill("fy-implement", PLAN_DOC);
    const taken = [`🅵 ■■◧□□□□ implement · 1. ${SLUG} ▶ ${FIRST_TASK}`];
    expect(await bandWhen(other, taken)).toEqual(taken);
    expect(featureOf(other, SLUG).implement).toEqual(before.implement);
  }, 120_000);
});

describe("an engine that dies in the middle of the work", () => {
  afterEach(closeSessions);

  it("is started again, and the feature goes on from where it was", async () => {
    const session = await startWith({ sessionId: KEPT }, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, { testingDiscipline: "tdd-strict" });
    });
    const { host } = session;
    const turn = await taskInWork(host);
    const gate = await advance(turn, { taskToActivate: LAST_TASK });
    expect(gate.context?.[0]?.startsWith(gateHead(1))).toBe(true);
    const before = featureOf(session, SLUG);

    await restartEngine(host);
    expect(await bandWhen(session, MID_TASK)).toEqual(MID_TASK);
    expect(featureOf(session, SLUG)).toEqual(before);
    // The person is told once that the plugin was away; nothing is entered on its account.
    expect(host.toasts).toEqual([UNAVAILABLE]);
    expect(host.asks).toEqual([]);
    expect(host.submits).toEqual([]);

    // The turn that was running goes on: the gate counts on, and the list is the same.
    const again = await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 1, taskToActivate: LAST_TASK });
    expect(again.result).toBe(GATE_RESULT);
    expect(again.context?.[0]?.startsWith(gateHead(2))).toBe(true);
    expect(await callOwn(turn, TODO_LIST, NO_INPUT)).toEqual(LISTED);

    // The guardrails guard as before.
    const source = { file_path: path.join(session.repo, "src", "reader.ts"), content: "export const a = 1;\n" };
    expect((await turn.call("Write", source, { result: "written" })).answer).toEqual({
      deny: "TDD write-order violation: write tests before source code (tdd-strict mode).",
    });
    expect((await turn.call("Bash", { command: "git push origin main" }, shellRan(0, "pushed"))).answer).toEqual({
      deny: "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.",
    });

    expect(await advance(turn, { ...CLEAN, taskToActivate: LAST_TASK })).toEqual({
      result: `Current task: "${LAST_TASK}", do not end your turn, work on it.`,
    });
    await turn.end("Done.", "answer");
  }, 120_000);

  it("takes with it what it held in memory alone: a test run that passed is asked for again", async () => {
    const session = await startSession({ sessionId: KEPT });
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    let turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: FIRST_TASK });
    await advance(turn, { taskToActivate: null });
    await advance(turn, { ...CLEAN, taskToActivate: null });
    await turn.end("Done.", "answer");
    await host.nextSubmitted();
    const verify = [`🅵 ■■■◧□□□ verify · 1. ${SLUG}`];
    expect(await bandWhen(session, verify)).toEqual(verify);

    turn = await host.turn(MAIN_LOOP);
    await turn.call("Bash", { command: "npm test" }, shellRan(0, "Tests  12 passed (12)"));
    await restartEngine(host);
    expect(await bandWhen(session, verify)).toEqual(verify);

    expect(await ready(turn, NO_INPUT)).toEqual({ result: TESTS_FIRST });
    await turn.call("Bash", { command: "npm test" }, shellRan(0, "Tests  12 passed (12)"));
    expect(await ready(turn, NO_INPUT)).toEqual({ result: "" });
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("review");
    await turn.end("Done.", "answer");
  }, 120_000);
});
