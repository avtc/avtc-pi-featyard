// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Compaction of the session's context: the one the plugin asks for at a
 * boundary of the work, and the ones the person or the host makes.
 *
 * The host compacts between turns only. A compaction the plugin asks for
 * during a turn ends that turn without asking the model again; the host
 * compacts; one follow-up starts the next turn with the skill of the phase,
 * a line that says the context was compacted, and what comes next.
 */

import { type FakeHost, type FakeTurn, shellRan } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { DUAL, expectedSkill, FRESH } from "./render-kit.js";
import { bandWhen, closeSessions, type PlayedSession, restartEngine, startWith, writeSettings } from "./session-kit.js";
import { advance, callOwn, featureOf, MAIN_LOOP, NO_INPUT, ready, settle } from "./turn-kit.js";

const SLUG = "2026-01-05-compaction-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;

const FEATYARD = "avtc-pi-featyard";
const TODO = "avtc-pi-todo";
/** Every boundary between two tasks compacts. */
const BETWEEN_TASKS = { interTaskCompact: "compact" };
const DEFAULTS = {};
const INTERACTIVE = {};

const FIRST_TASK = "1 The reader";
const LAST_TASK = "2 The writer";
const CLEAN = { verifierIssuesFixed: 0, reviewerIssuesFixed: 0 };

/** What the turn's last request is answered with in the model's place. */
const COMPACTION_LINE = "featyard: compacting context at a workflow boundary.";
/** A response of the model that the host must not come to ask for. */
const NEVER_SENT = { answer: "never sent", toolUses: [] };
/** The plugin passes the host no instructions for the summary. */
const NO_INSTRUCTIONS = null;
const TOKENS_BEFORE = 150_000;

const HONOR = "Honor the user's most recent instruction first; this is a reminder, not a new directive.";
const REVIEW_FRAMING = `Context was compacted. Reminder of planned work: continue the review from where you left off. ${HONOR}`;
const STAGED_TOAST = "Context compacted. Run /fy-continue <your message, optional> to resume";
const NOTHING_STAGED_TOAST =
  "Nothing to continue — run /fy-continue to resume after /compact or an automatic compaction.";

/** The line that says the context was compacted, for a feature in `phase`. */
function framing(phase: string): string {
  return `Context was compacted. Reminder of planned work: you are in ${phase} phase; continue from where you left off. ${HONOR}`;
}

/** A session whose person set `values` for the extension `extension` before it started. */
function configured(
  overrides: Parameters<typeof startWith>[0],
  extension: string,
  values: Record<string, string>,
): Promise<PlayedSession> {
  return startWith(overrides, (session) => writeSettings(session, extension, values));
}

/**
 * What the plugin enters after a compaction: the skill, run as the plugin's,
 * with the paragraphs `after` it. Compared with the golden render for the
 * state the engine wrote.
 */
function expectResumed(session: PlayedSession, text: string, skill: string, forkMode: string, after: string[]): void {
  const { host } = session;
  const args = after.join("\n\n");
  expect(text, skill).toBe(expectedSkill(session, SLUG, skill, args, forkMode));
  expect(host.runs.at(-1), skill).toEqual({ command: `featyard:${skill}`, args });
  expect(host.submitsAsUser.at(-1), skill).toBe(false);
}

/**
 * The turn's next request is answered in the model's place and ends the turn;
 * the host is asked to compact only after the turn's end. Resolves to the
 * follow-up that starts the next turn.
 */
async function endsCompacted(host: FakeHost, turn: FakeTurn): Promise<string> {
  const asked = host.compactions.length;
  const step = await turn.step(NEVER_SENT);
  expect(step).toMatchObject({ isSent: false, model: null, answer: COMPACTION_LINE });
  expect(host.compactions).toHaveLength(asked);
  await turn.end(step.answer, "answer");
  const text = await host.nextSubmitted();
  expect(host.compactions).toHaveLength(asked + 1);
  expect(host.compactions.at(-1)).toBe(NO_INSTRUCTIONS);
  return text;
}

/** A feature in implement whose first task was started in `turn`: the start asks for a compaction. */
async function firstTaskStarted(session: PlayedSession): Promise<FakeTurn> {
  await session.host.skill("fy-implement", PLAN_DOC);
  const turn = await session.host.turn(MAIN_LOOP);
  expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({ result: `Current task: "${FIRST_TASK}".` });
  return turn;
}

/** What follows the compaction asked for at the first task's start. */
const AFTER_FIRST_START = [framing("implement"), `Next: "${FIRST_TASK}".`];

describe("a compaction the plugin asks for at a boundary", () => {
  afterEach(closeSessions);

  it("between tasks ends the turn, is made once, and one follow-up starts the next turn", async () => {
    const session = await configured(INTERACTIVE, FEATYARD, BETWEEN_TASKS);
    const { host } = session;

    // The first task's start.
    let turn = await firstTaskStarted(session);
    expectResumed(session, await endsCompacted(host, turn), "fy-implement", FRESH, AFTER_FIRST_START);
    // The host's two signals of the compaction made one follow-up, and the turn's end drained none.
    await settle();
    expect(host.submits).toHaveLength(1);
    expect(await bandWhen(session, [`🅵 ■■◧□□□□ implement · 1. ${SLUG} ▶ ${FIRST_TASK}`])).toEqual([
      `🅵 ■■◧□□□□ implement · 1. ${SLUG} ▶ ${FIRST_TASK}`,
    ]);

    // The gate reaches the model in its turn and compacts nothing; the advance to the next task does.
    turn = await host.turn(MAIN_LOOP);
    expect((await advance(turn, { taskToActivate: LAST_TASK })).result).toBe("End your turn, wait for instructions.");
    expect(await advance(turn, { ...CLEAN, taskToActivate: LAST_TASK })).toEqual({
      result: `Current task: "${LAST_TASK}", do not end your turn, work on it.`,
    });
    expectResumed(session, await endsCompacted(host, turn), "fy-implement", FRESH, [
      framing("implement"),
      `Next: "${LAST_TASK}".`,
    ]);
    expect(featureOf(session, SLUG).implement.currentTask).toBe(LAST_TASK);

    // The last task: the feature is in verify when the context is compacted, and the follow-up is the verify skill.
    turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: null });
    expect(await advance(turn, { ...CLEAN, taskToActivate: null })).toEqual({
      result: "End your turn, wait for instructions for advancing to the next phase.",
    });
    expectResumed(session, await endsCompacted(host, turn), "fy-verify", FRESH, [
      framing("verify"),
      "Implementation complete — advancing to the verify phase.",
    ]);
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("verify");

    // Three boundaries: three compactions, three follow-ups, and nothing told the person.
    await settle();
    expect(host.compactions).toHaveLength(3);
    expect(host.submits).toHaveLength(3);
    expect(host.toasts).toEqual([]);
    expect(host.rows).toEqual([]);
  }, 60_000);

  it("of a review iteration waits for the context to grow past the setting's mark", async () => {
    const session = await configured(INTERACTIVE, FEATYARD, DEFAULTS);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);

    // Below the mark: the turn goes on, and the iteration starts as it does with no compaction.
    host.measure({ tokens: 100_000, window: 200_000 });
    let turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, NO_INPUT)).toEqual({ result: "" });
    expect(await turn.step({ answer: "Done.", toolUses: [] })).toMatchObject({ isSent: true, answer: "Done." });
    await turn.end("Done.", "answer");
    const plain = await host.nextSubmitted();
    expect(plain).toBe(expectedSkill(session, SLUG, "fy-design-review", "Run design review iteration #1", DUAL));
    expect(host.compactions).toEqual([]);

    // Past it: the next iteration starts after a compaction.
    host.measure({ tokens: 150_000, window: 200_000 });
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 2 })).toEqual({ result: "" });
    expectResumed(session, await endsCompacted(host, turn), "fy-design-review", DUAL, [
      REVIEW_FRAMING,
      "Run design review iteration #2",
    ]);
    expect(await bandWhen(session, [`🅵 ◧□□□□□□ design #2 · 1. ${SLUG}`])).toEqual([`🅵 ◧□□□□□□ design #2 · 1. ${SLUG}`]);

    // The design's end: the person is asked first, then the plan starts in a compacted context.
    turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, { issuesFound: 0 })).toEqual({ result: "" });
    expect(host.asks.map((ask) => ask.question)).toEqual(["Design phase complete. What would you like to do?"]);
    expectResumed(session, await endsCompacted(host, turn), "fy-plan", DUAL, [framing("plan")]);
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("plan");

    await settle();
    expect(host.submits).toHaveLength(3);
  }, 60_000);

  it("after a todo item names the item done and the one in progress", async () => {
    const session = await configured(INTERACTIVE, TODO, { todoItemCompleteContextCompact: "compact" });
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    const items = [
      { name: "Read the file", details: "Open it and parse the header." },
      { name: "Write the file", details: "Serialize and flush." },
    ];
    expect(await callOwn(turn, "mcp__featyard__todo_init", { items })).toEqual({
      result: "▶ 1 Read the file\n○ 2 Write the file\n\nIn progress: ▶ 1: Read the file\nOpen it and parse the header.",
    });
    expect(await callOwn(turn, "mcp__featyard__todo_complete", { id: "1" })).toEqual({ result: "✅ 1" });

    expectResumed(session, await endsCompacted(host, turn), "fy-implement", FRESH, [
      framing("implement"),
      "✅ 1",
      "In progress: ▶ 2: Write the file\nSerialize and flush.",
    ]);
    expect(await bandWhen(session, [`🅵 ■■◧□□□□ implement · 1. ${SLUG}`, "TODO: 1/2 ▶ 2: Write the file"])).toEqual([
      `🅵 ■■◧□□□□ implement · 1. ${SLUG}`,
      "TODO: 1/2 ▶ 2: Write the file",
    ]);
    await settle();
    expect(host.submits).toHaveLength(1);
  }, 60_000);

  /** The ways the host tells of the compaction it made for the plugin: each is one compaction. */
  const SIGNALS: [string, (host: FakeHost) => Promise<void>][] = [
    [
      "the hook alone",
      (host) => host.compacted({ trigger: "manual", summary: "What was done.", agentId: MAIN_LOOP, signals: "hook" }),
    ],
    [
      "the session's start alone",
      (host) => host.compacted({ trigger: "manual", summary: "What was done.", agentId: MAIN_LOOP, signals: "start" }),
    ],
    ["neither before its call is answered", async () => {}],
  ];

  it.each(SIGNALS)(
    "is one compaction when the host tells of it with %s",
    async (_name, tell) => {
      const session = await configured(INTERACTIVE, FEATYARD, BETWEEN_TASKS);
      const { host } = session;
      host.answers.compact = async () => {
        await tell(host);
        return { tokensBefore: TOKENS_BEFORE };
      };
      const turn = await firstTaskStarted(session);
      expectResumed(session, await endsCompacted(host, turn), "fy-implement", FRESH, AFTER_FIRST_START);

      // Both signals after the call was answered are still that compaction.
      await host.compacted({ trigger: "manual", summary: "What was done.", agentId: MAIN_LOOP, signals: "both" });
      await settle();
      expect(host.submits).toHaveLength(1);
      expect(host.toasts).toEqual([]);
    },
    60_000,
  );

  /** The ways the host makes no compaction of the one it was asked for. */
  const FAILURES: [string, () => Promise<{ skip: string }>][] = [
    ["has nothing to compact", async () => ({ skip: "nothing to compact" })],
    [
      "fails at it",
      async () => {
        throw new Error("the summary could not be made");
      },
    ],
  ];

  it.each(FAILURES)(
    "resumes the work all the same when the host %s",
    async (_name, answer) => {
      const session = await configured(INTERACTIVE, FEATYARD, BETWEEN_TASKS);
      const { host } = session;
      host.answers.compact = answer;
      const turn = await firstTaskStarted(session);

      // The turn was ended for the compaction: the follow-up that would come after it comes without it.
      expectResumed(session, await endsCompacted(host, turn), "fy-implement", FRESH, AFTER_FIRST_START);
      await settle();
      expect(host.submits).toHaveLength(1);
      expect(host.toasts).toEqual([]);

      // The next boundary asks again.
      const next = await host.turn(MAIN_LOOP);
      await advance(next, { taskToActivate: LAST_TASK });
      await advance(next, { ...CLEAN, taskToActivate: LAST_TASK });
      expectResumed(session, await endsCompacted(host, next), "fy-implement", FRESH, [
        framing("implement"),
        `Next: "${LAST_TASK}".`,
      ]);
    },
    60_000,
  );

  it("is refused with nobody at the prompt: the turn goes on, and the follow-up comes after it", async () => {
    const session = await configured({ isInteractive: false }, FEATYARD, BETWEEN_TASKS);
    const { host } = session;
    const turn = await firstTaskStarted(session);

    expect(await turn.step({ answer: "On it.", toolUses: [] })).toMatchObject({ isSent: true, answer: "On it." });
    await turn.end("On it.", "answer");
    expectResumed(session, await host.nextSubmitted(), "fy-implement", FRESH, AFTER_FIRST_START);
    await settle();
    expect(host.compactions).toEqual([]);
    expect(host.submits).toHaveLength(1);
  }, 60_000);

  it("is still made when the engine was started again before the turn's end, and the person resumes", async () => {
    const session = await configured(INTERACTIVE, FEATYARD, BETWEEN_TASKS);
    const { host } = session;
    const turn = await firstTaskStarted(session);

    await restartEngine(host);

    // The request outlived the engine: the turn ends for it, and the host compacts.
    const step = await turn.step(NEVER_SENT);
    expect(step).toMatchObject({ isSent: false, answer: COMPACTION_LINE });
    await turn.end(step.answer, "answer");
    await host.until("the word of the compaction", () => host.toasts.at(-1) === STAGED_TOAST);
    expect(host.compactions).toEqual([NO_INSTRUCTIONS]);

    // The engine that asked is gone with what was to follow: nothing is entered until the person says so.
    await settle();
    expect(host.submits).toEqual([]);
    expect(await host.command("fy-continue", "")).toEqual({ isHosts: false, text: null });
    expectResumed(session, await host.nextSubmitted(), "fy-implement", FRESH, [framing("implement")]);
    expect(featureOf(session, SLUG).implement.currentTask).toBe(FIRST_TASK);
  }, 60_000);
});

describe("a compaction that is not the plugin's", () => {
  afterEach(closeSessions);

  /** A feature in implement with a task in work, and no turn running. */
  async function featureInWork(): Promise<PlayedSession> {
    const session = await configured(INTERACTIVE, FEATYARD, DEFAULTS);
    const turn = await firstTaskStarted(session);
    await turn.end("Working on it.", "answer");
    await settle();
    expect(session.host.submits).toEqual([]);
    return session;
  }

  it("says nothing while no feature is in work", async () => {
    const session = await configured(INTERACTIVE, FEATYARD, DEFAULTS);
    const { host } = session;

    await host.compacted({ trigger: "manual", summary: "A talk.", agentId: MAIN_LOOP, signals: "both" });
    await settle();
    expect(host.toasts).toEqual([]);
    expect(host.submits).toEqual([]);

    // Nothing was kept for the person to resume.
    expect(await host.command("fy-continue", "")).toEqual({ isHosts: false, text: null });
    expect(host.toasts).toEqual([NOTHING_STAGED_TOAST]);
    await settle();
    expect(host.submits).toEqual([]);
  }, 60_000);

  it("the person's own leaves the resuming to the person, with a note if they give one", async () => {
    const session = await featureInWork();
    const { host } = session;

    await host.compacted({ trigger: "manual", summary: "The work so far.", agentId: MAIN_LOOP, signals: "both" });
    await host.until("the word of it", () => host.toasts.length === 1);
    expect(host.toasts).toEqual([STAGED_TOAST]);
    await settle();
    expect(host.submits).toEqual([]);

    expect(await host.command("fy-continue", "also check the tests")).toEqual({ isHosts: false, text: null });
    expectResumed(session, await host.nextSubmitted(), "fy-implement", FRESH, [
      framing("implement"),
      "User message: also check the tests",
    ]);

    // What was kept is used up.
    await host.command("fy-continue", "");
    expect(host.toasts).toEqual([STAGED_TOAST, NOTHING_STAGED_TOAST]);
    await settle();
    expect(host.submits).toHaveLength(1);
    expect(host.compactions).toEqual([]);
  }, 60_000);

  it("the host's own between turns leaves the resuming to the person", async () => {
    const session = await featureInWork();
    const { host } = session;

    await host.compacted({ trigger: "auto", summary: "The work so far.", agentId: MAIN_LOOP, signals: "both" });
    await host.until("the word of it", () => host.toasts.length === 1);
    expect(host.toasts).toEqual([STAGED_TOAST]);
    await settle();
    expect(host.submits).toEqual([]);

    await host.command("fy-continue", "");
    expectResumed(session, await host.nextSubmitted(), "fy-implement", FRESH, [framing("implement")]);
  }, 60_000);

  it("the host's own during a turn is followed by the skill once the turn ends", async () => {
    const session = await featureInWork();
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);
    await turn.call("Bash", { command: "ls" }, shellRan(0, "reader.ts"));

    await host.compacted({ trigger: "auto", summary: "The work so far.", agentId: MAIN_LOOP, signals: "both" });
    // While the turn runs, nothing is entered: the model goes on with what the host kept.
    await settle();
    expect(host.submits).toEqual([]);
    expect(await turn.step({ answer: "Done.", toolUses: [] })).toMatchObject({ isSent: true });

    await turn.end("Done.", "answer");
    expectResumed(session, await host.nextSubmitted(), "fy-implement", FRESH, [framing("implement")]);
    await settle();
    expect(host.submits).toHaveLength(1);
    expect(host.toasts).toEqual([]);
  }, 60_000);
});
