// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The rhythm of a feature: the model signals a phase or a task ready, the
 * plugin moves the feature and starts the next turn with the next skill.
 *
 * A turn is played as the host runs one: the model's requests, its calls of
 * the plugin's tools, the turn's end. What the plugin enters after a turn is
 * compared with the golden render for the state the engine wrote.
 */

import { type FakeTurn, type HostToolAnswer, shellRan } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { DRAIN_DELAY_MS } from "../../src/state/post-turn-dispatch.js";
import { DUAL, expectedSkill, FRESH, NO_ARGS } from "./render-kit.js";
import { bandOf, closeSessions, type PlayedSession, startSession, stateOf } from "./session-kit.js";

const SLUG = "2026-01-05-rhythm-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;

const MAIN_LOOP = null;
const PHASE_READY = "mcp__featyard__phase_ready";
const ADVANCE = "mcp__featyard__task_ready_advance";
/** The host runs none of the plugin's tools: the plugin answers each call itself. */
const NOT_RUN = { deny: "the host does not run the plugin's tools" };
const NO_INPUT = {};

/** What `phase_ready` answers when it was honored, and when it was asked a second time in a turn. */
const HONORED = { result: "" };
const GATE_RESULT = "End your turn, wait for instructions.";
const REDIRECT =
  "During implementation, use task_ready_advance to move between tasks, and to advance to verify on the last task (call it with taskToActivate set to null). phase_ready is not used in implement.";

const FIRST_TASK = "1 The reader";
const LAST_TASK = "2 The writer";

/** Longer than the plugin waits after a turn before it enters a follow-up. */
const SETTLE_MS = DRAIN_DELAY_MS + 400;

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

async function ready(turn: FakeTurn, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return (await turn.call(PHASE_READY, input, NOT_RUN)).answer;
}

async function advance(turn: FakeTurn, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return (await turn.call(ADVANCE, input, NOT_RUN)).answer;
}

/** The first line of a gate round's skill: the plugin's block of it, and the round. */
function gateHead(round: number): string {
  return `<skill name="fy-task-gate" location=" ">\n# Per-Task Gate — Round ${round}\n`;
}

/** The call a gate round tells the model to make when its work is done. */
function gateCall(next: string): string {
  return `Then call \`${ADVANCE}({ verifierIssuesFixed: <count>, reviewerIssuesFixed: <count>, taskToActivate: ${next} })\``;
}

/** The feature of the suite: its phase, and what the phase's part of the state says. */
function feature(session: PlayedSession) {
  const state = stateOf(session, SLUG);
  if (state === null) throw new Error(`the engine wrote no state of ${SLUG}`);
  return state;
}

/**
 * The prompts the plugin entered, counted as the flight goes: each follow-up
 * is one prompt, and no other prompt may come between two of them.
 */
function followUps(session: PlayedSession) {
  const { host } = session;
  let entered = 0;
  return {
    /** The turn ends, and the one follow-up staged in it starts the next: the skill, run as the plugin's. */
    async next(turn: FakeTurn, skill: string, args: string, forkMode: string): Promise<string> {
      expect(host.submits, `before ${skill}`).toHaveLength(entered);
      await turn.end("Done.", "answer");
      const text = await host.nextSubmitted();
      entered += 1;
      expect(text, skill).toBe(expectedSkill(session, SLUG, skill, args, forkMode));
      expect(host.submits, skill).toHaveLength(entered);
      expect(host.submitsAsUser.at(-1), skill).toBe(false);
      expect(host.runs.at(-1), skill).toEqual({ command: `featyard:${skill}`, args });
      return text;
    },
    /** After the time a follow-up takes, none came beyond those counted. */
    async none(): Promise<void> {
      await settle();
      expect(host.submits).toHaveLength(entered);
      expect(host.runs).toHaveLength(entered);
    },
    count: () => entered,
  };
}

describe("a feature from design to done", () => {
  afterEach(closeSessions);

  it("moves a phase at a time, each follow-up starting one turn", async () => {
    const session = await startSession({});
    const { host } = session;
    const flight = followUps(session);

    // design: the person starts it; the model's first signal starts the design review.
    await host.skill("fy-design", DESIGN_DOC);
    let turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    expect(await bandOf(session)).toEqual([`🅵 ◧□□□□□□ design #1 · ${SLUG}`]);
    // A second signal in the same turn is answered and changes nothing.
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(feature(session).design).toMatchObject({ reviewActive: true, reviewLoopCount: 1 });
    expect(host.asks).toEqual([]);
    await flight.next(turn, "fy-design-review", "Run design review iteration #1", DUAL);

    // design review: nothing found, the person lets the feature on; the plan starts.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(host.asks).toEqual([
      {
        question: "Design phase complete. What would you like to do?",
        options: ["Proceed with implementation", "Discuss"],
      },
    ]);
    expect(feature(session).workflow.currentPhase).toBe("plan");
    expect(await bandOf(session)).toEqual([`🅵 ■◧□□□□□ plan · ${SLUG}`]);
    const plan = await flight.next(turn, "fy-plan", NO_ARGS, DUAL);
    expect(plan).toContain(`**Design doc:** \`${DESIGN_DOC}\``);
    expect(plan).toContain(`\`${PHASE_READY}\``);

    // plan: the signal starts the plan review, the next one the implementation.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    expect(await bandOf(session)).toEqual([`🅵 ■◧□□□□□ plan #1 · ${SLUG}`]);
    await flight.next(turn, "fy-plan-review", "Run plan review iteration #1", DUAL);

    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(feature(session).workflow.currentPhase).toBe("implement");
    expect(await bandOf(session)).toEqual([`🅵 ■■◧□□□□ implement · ${SLUG}`]);
    const implement = await flight.next(turn, "fy-implement", NO_ARGS, FRESH);
    expect(implement).toContain(`**Plan doc:** \`${PLAN_DOC}\``);
    expect(implement).toContain(`\`${ADVANCE}\``);
    expect(implement).toContain("mcp__featyard__todo_init({");

    // implement: the phase signal is turned away; the tasks go through their gates.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual({ deny: REDIRECT });
    expect(feature(session).workflow.currentPhase).toBe("implement");

    expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({
      result: `Current task: "${FIRST_TASK}".`,
    });
    expect(feature(session).implement).toEqual({ currentTask: FIRST_TASK, taskReviewRounds: { "1-the-reader": 0 } });
    expect(await bandOf(session)).toEqual([`🅵 ■■◧□□□□ implement · ${SLUG} ▶ ${FIRST_TASK}`]);

    // The task is implemented: the first gate round reaches the model beside the result, in this turn.
    const entry = await advance(turn, { taskToActivate: LAST_TASK });
    expect(entry.result).toBe(GATE_RESULT);
    expect(entry.context).toHaveLength(1);
    const round1 = entry.context?.[0] ?? "";
    expect(round1.startsWith(gateHead(1))).toBe(true);
    expect(round1).toContain(`Task "${FIRST_TASK}" is not ready to advance.`);
    expect(round1).toContain(
      '#### Verify\nSpawn fy-task-verifier — `Agent({ subagent_type: "featyard:fy-task-verifier", ',
    );
    expect(round1).toContain(
      '#### Review\nSpawn fy-general-reviewer — `Agent({ subagent_type: "featyard:fy-general-reviewer", ',
    );
    expect(round1).toContain(gateCall(`"${LAST_TASK}"`));
    expect(round1.endsWith("</skill>")).toBe(true);
    expect(round1).not.toContain("{{PI_FY_");
    expect(round1).not.toContain("subagent(");
    expect(host.logs.at(-1)).toBe("info: skill fy-task-gate");
    expect(feature(session).implement.taskReviewRounds).toEqual({ "1-the-reader": 1 });

    // Fixes after the reviewer alone: the reviewer runs again, the verifier does not.
    const again = await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 2, taskToActivate: LAST_TASK });
    expect(again.result).toBe(GATE_RESULT);
    const round2 = again.context?.[0] ?? "";
    expect(round2.startsWith(gateHead(2))).toBe(true);
    expect(round2).toContain("#### Review\n");
    expect(round2).not.toContain("#### Verify\n");
    expect(feature(session).implement.taskReviewRounds).toEqual({ "1-the-reader": 2 });

    // Clean: the next task is the current one, and the model goes on in the same turn.
    expect(await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 0, taskToActivate: LAST_TASK })).toEqual({
      result: `Current task: "${LAST_TASK}", do not end your turn, work on it.`,
    });
    expect(feature(session).implement).toEqual({
      currentTask: LAST_TASK,
      taskReviewRounds: { "1-the-reader": 2, "2-the-writer": 0 },
    });
    expect(await bandOf(session)).toEqual([`🅵 ■■◧□□□□ implement · ${SLUG} ▶ ${LAST_TASK}`]);

    // The last task: its gate, then no next task, and the feature is in verify.
    const last = await advance(turn, { taskToActivate: null });
    expect(last.result).toBe(GATE_RESULT);
    expect(last.context?.[0]?.startsWith(gateHead(1))).toBe(true);
    expect(last.context?.[0]).toContain(gateCall("null"));
    expect(await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 0, taskToActivate: null })).toEqual({
      result: "End your turn, wait for instructions for advancing to the next phase.",
    });
    expect(feature(session).workflow.currentPhase).toBe("verify");
    expect(feature(session).implement.currentTask).toBeNull();
    expect(await bandOf(session)).toEqual([`🅵 ■■■◧□□□ verify · ${SLUG}`]);
    // The gates were read inside the turn: none of them was entered as a prompt.
    await flight.next(turn, "fy-verify", NO_ARGS, FRESH);

    // verify: the signal waits for a test run that passed.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual({
      result: "Tests have not passed yet. Run the test suite and ensure it passes before calling phase_ready.",
    });
    const failed = await turn.call("Bash", { command: "npm test" }, shellRan(1, "Tests  1 failed | 11 passed (12)"));
    expect(failed.ran).toEqual({ command: "npm test" });
    expect((await ready(turn, NO_INPUT)).result).toMatch(/^Tests have not passed yet\./);
    await turn.call("Bash", { command: "npm test" }, shellRan(0, "Tests  12 passed (12)"));
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    expect(feature(session).workflow.currentPhase).toBe("review");
    expect(await bandOf(session)).toEqual([`🅵 ■■■■◧□□ review · ${SLUG}`]);
    await flight.next(turn, "fy-review", NO_ARGS, FRESH);

    // review: an issue found starts another iteration; none found hands the feature to the person.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 1 })).toEqual(HONORED);
    expect(feature(session).review.reviewLoopCount).toBe(1);
    expect(await bandOf(session)).toEqual([`🅵 ■■■■◧□□ review #1 · ${SLUG}`]);
    await flight.next(turn, "fy-review", NO_ARGS, FRESH);

    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(feature(session).workflow.currentPhase).toBe("uat");
    expect(await bandOf(session)).toEqual([`🅵 ■■■■■◧□ uat · ${SLUG}`]);
    const handoff = host.toasts.at(-1) ?? "";
    expect(handoff).toContain(
      "Code Review\n  Round #0: 1 issue found, 0 false positives, 0 cannot-fix\n  Round #1: 0 issues",
    );
    expect(handoff.endsWith(`Feature "${SLUG}" is ready for UAT. Work in place, then /fy-next to advance.`)).toBe(true);
    await turn.end("Done.", "answer");
    await flight.none();

    // uat: the person's command lets the feature on to finish, with no turn running.
    expect(await host.command("fy-next", NO_ARGS)).toEqual({ isHosts: false, text: null });
    expect(host.toasts.at(-1)).toBe("✓ uat completed. Advancing to finish...");
    expect(await bandOf(session)).toEqual([`🅵 ■■■■■■◧ finish · ${SLUG}`]);
    const finish = await host.nextSubmitted();
    expect(finish).toBe(expectedSkill(session, SLUG, "fy-finish", NO_ARGS, FRESH));
    expect(host.runs.at(-1)).toEqual({ command: "featyard:fy-finish", args: NO_ARGS });

    // finish: the signal completes the feature.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    expect(feature(session).completedAt).not.toBeNull();
    expect(host.toasts.at(-1)).toBe(`Feature "${SLUG}" completed.`);
    expect(await bandOf(session)).toEqual([`🅵 ■■■■■■■ done · ${SLUG}`]);
    await turn.end("Done.", "answer");

    // Eight skills started eight turns, each once, and nothing else was entered.
    await settle();
    expect(host.runs.map((run) => run.command)).toEqual([
      "featyard:fy-design-review",
      "featyard:fy-plan",
      "featyard:fy-plan-review",
      "featyard:fy-implement",
      "featyard:fy-verify",
      "featyard:fy-review",
      "featyard:fy-review",
      "featyard:fy-finish",
    ]);
    expect(host.submits).toHaveLength(host.runs.length);
    expect(flight.count()).toBe(host.runs.length - 1);
    expect(host.rows).toEqual([]);
  }, 120_000);

  it("stays in design while the person wants to discuss", async () => {
    const session = await startSession({});
    const { host } = session;
    const flight = followUps(session);
    host.answers.ask = async () => "Discuss";

    await host.skill("fy-design", DESIGN_DOC);
    let turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual(HONORED);
    await flight.next(turn, "fy-design-review", "Run design review iteration #1", DUAL);

    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(host.asks).toHaveLength(1);
    expect(feature(session).workflow.currentPhase).toBe("design");
    await turn.end("Done.", "answer");
    await flight.none();

    // The answer used nothing up: the next signal asks again, and the person lets the feature on.
    host.answers.ask = async (_question, options) => options[0] ?? "";
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual(HONORED);
    expect(host.asks).toHaveLength(2);
    expect(feature(session).workflow.currentPhase).toBe("plan");
    await flight.next(turn, "fy-plan", NO_ARGS, DUAL);
  }, 60_000);
});

describe("the plugin's phase tools outside their place", () => {
  afterEach(closeSessions);

  it("say so when no feature is in work", async () => {
    const session = await startSession({});
    const turn = await session.host.turn(MAIN_LOOP);

    expect(await ready(turn, NO_INPUT)).toEqual({ result: "phase_ready is not supported — no active workflow." });
    expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({
      result: "Not available outside featyard implement phase.",
    });
    await turn.end("Done.", "answer");
    await settle();
    expect(session.host.submits).toEqual([]);
    expect(await bandOf(session)).toEqual([]);
  });

  it("task_ready_advance is of the implementation alone", async () => {
    const session = await startSession({});
    await session.host.skill("fy-design", DESIGN_DOC);
    const turn = await session.host.turn(MAIN_LOOP);

    expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({
      result: "Not available outside featyard implement phase.",
    });
    expect(feature(session).implement).toEqual({ currentTask: null, taskReviewRounds: {} });
  });

  it("a feature started at its plan goes through the gates the same", async () => {
    const session = await startSession({});
    await session.host.skill("fy-implement", PLAN_DOC);
    const turn = await session.host.turn(MAIN_LOOP);

    expect(await ready(turn, NO_INPUT)).toEqual({ deny: REDIRECT });
    // No task named: nothing starts.
    expect(await advance(turn, { taskToActivate: null })).toEqual({
      result: "Provide a task to activate to start a task.",
    });
    expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({ result: `Current task: "${FIRST_TASK}".` });
    expect((await advance(turn, { taskToActivate: LAST_TASK })).context?.[0]?.startsWith(gateHead(1))).toBe(true);
    // The task that is current is no next task.
    expect(await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 0, taskToActivate: FIRST_TASK })).toEqual(
      {
        result: `"${FIRST_TASK}" is already the active task. To advance, pass a next task's number + name; to finish the last task, pass taskToActivate: null.`,
      },
    );
    expect(feature(session).implement.currentTask).toBe(FIRST_TASK);
  });
});
