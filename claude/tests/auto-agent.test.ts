// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The auto-agent in a session of the host: it takes cards from the board,
 * works each feature in a conversation of its own, hands a feature on, and is
 * paused, resumed and stopped by the person.
 */

import type { FakeHost } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_ID, type Board, boardAt, freePort, openBoard } from "./board-kit.js";
import {
  bandOf,
  bandWhen,
  closeSessions,
  commitRepo,
  keepTranscript,
  openBeside,
  openSession,
  type PlayedSession,
  picking,
  restartEngine,
  stateOf,
  writeSettings,
} from "./session-kit.js";
import {
  ADVANCE,
  CLEAN_REVIEW,
  callOwn,
  flyPlanToReview,
  MAIN_LOOP,
  NO_INPUT,
  ready,
  settle,
  signalTurn,
} from "./turn-kit.js";

const ONE = "2026-01-05-agent-suite-one";
const TWO = "2026-01-06-agent-suite-two";
const TASK = "1 The reader";

/** How often an agent with nothing to take looks at the board again: short, for a suite. */
const POLL_MS = 300;

const DESIGN_BAR = "🅵 ◧□□□□□□ design";
const PLAN_BAR = "🅵 ■◧□□□□□ plan";

/** What the person is told when an agent's own switch of sessions is not made. */
const NOT_SWITCHED = "warn: [main] the session was not switched (/clear): the host waits for the call that asks for it";

interface Played {
  session: PlayedSession;
  host: FakeHost;
  board: Board;
}

/** A session with a board; `settings` are featyard's, beside the short poll. */
async function withBoard(settings: Record<string, string | number | boolean>): Promise<Played> {
  const session = openSession({});
  writeSettings(session, "avtc-pi-featyard", { autoPollMs: POLL_MS, ...settings });
  commitRepo(session);
  await session.host.start("startup");
  const board = await openBoard(session);
  return { session, host: session.host, board };
}

const DEFAULTS = {};
const NO_APPROVAL = { designApprovalEnabled: false };

/** A card of the feature `slug`, as a person writes one on the board. */
function carded(board: Board, lane: string, slug: string): Promise<unknown> {
  return board.add(lane, slug, titleOf(slug), `About ${slug}.`);
}

function titleOf(slug: string): string {
  return `The feature ${slug}`;
}

/** The skill an agent enters for the card of `slug`, as the host runs it. */
function entered(skill: string, slug: string): { command: string; args: string } {
  return { command: `featyard:${skill}`, args: `Work on feature: ${titleOf(slug)}\nAbout ${slug}.` };
}

const CLEARED = { command: "clear", args: "" };

/** What the person was told since the board was opened. */
function told(host: FakeHost): string[] {
  return host.toasts.filter((toast) => !toast.startsWith("Kanban board: "));
}

/**
 * The person runs the plugin's command `command`, which tells `count` things. A command may
 * answer before it is done, so what it tells is waited for.
 */
async function commanded(host: FakeHost, command: string, count: number): Promise<void> {
  const before = host.toasts.length;
  await host.command(command, "");
  await host.until(`what /${command} tells`, () => host.toasts.length >= before + count);
}

/** The person starts an agent that has a card to take; resolves once the agent entered the card's skill. */
async function started(host: FakeHost, command: string): Promise<void> {
  await commanded(host, command, 1);
  await host.nextSubmitted();
}

/** The band is `lines`, once what the session shows has come. */
async function shows(session: PlayedSession, lines: string[]): Promise<void> {
  expect(await bandWhen(session, lines)).toEqual(lines);
}

/**
 * The design of the feature the session works on, to its end: the design's
 * signal, and a review that finds nothing.
 */
async function designed(host: FakeHost): Promise<void> {
  await signalTurn(host, NO_INPUT);
  const turn = await host.turn(MAIN_LOOP);
  await ready(turn, CLEAN_REVIEW);
  await turn.end("Done.", "answer");
  await settle();
}

/** The review of the feature the session works on finds nothing: the feature is handed over. */
async function reviewed(host: FakeHost): Promise<void> {
  const turn = await host.turn(MAIN_LOOP);
  await ready(turn, CLEAN_REVIEW);
  await turn.end("Done.", "answer");
  await settle();
}

/** The seconds the band counts down to the agent's next look at the board. */
function countdown(band: string[]): number {
  const shown = /⏳ (\d+)s$/.exec(band[0] ?? "");
  if (shown === null) throw new Error(`the band counts nothing down: ${band.join(" | ")}`);
  return Number(shown[1]);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(closeSessions);

describe("the auto-designer", () => {
  it("takes a design card into a conversation of its own: the engine, the board and the agent stay", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    const before = { conversation: host.session().sessionId, engines: host.children.length };

    await started(host, "fy-auto-designer");

    expect(told(host)).toEqual(["Auto-designer started"]);
    // The agent asked the host for a new conversation, and entered the card's skill in it.
    expect(host.runs).toEqual([CLEARED, entered("fy-design", ONE)]);
    expect(host.session().sessionId).not.toBe(before.conversation);
    expect(host.children).toHaveLength(before.engines);
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · 🤖 auto-designer`]);
    // The card is the agent's, and the board's server of before tells so.
    const card = await board.card(ONE);
    expect(card.lane).toBe("design");
    expect(card.locked_by_session).toMatch(AGENT_ID);
    expect(stateOf(session, ONE)).toMatchObject({ featureId: 1, workflow: { currentPhase: "design" } });

    await commanded(host, "fy-auto-designer", 1);
    expect(told(host).at(-1)).toBe("Warning: Auto-designer already running");
  });

  it("parks a finished design at the approval, and counts down to its next look at the board", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");

    await designed(host);

    expect(told(host).at(-1)).toBe(
      `✅ Auto-designer finished: "${ONE}" → design-approval. Searching for next feature in 30s...`,
    );
    expect(await board.lanes()).toEqual({ "design-approval": [ONE] });
    expect((await board.card(ONE)).locked_by_session).toBeNull();
    // Nobody is asked what to do with the design: the board's approval lane is the question.
    expect(host.asks).toEqual([]);
    // The engine's own clock counts, and the band shows it.
    const first = await bandOf(session);
    expect(first[0]).toMatch(new RegExp(`^${PLAN_BAR} · 1\\. ${ONE} · 🤖 auto-designer ⏳ \\d+s$`));
    await wait(2200);
    expect(countdown(await bandOf(session))).toBeLessThan(countdown(first));
  });

  it("with the approval turned off hands a finished design on, and tells the person in the same conversation", async () => {
    const { session, host, board } = await withBoard(NO_APPROVAL);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    const conversation = host.session().sessionId;

    await designed(host);

    expect(await board.lanes()).toEqual({ ready: [ONE] });
    expect((await board.card(ONE)).locked_by_session).toBeNull();
    // The design ended inside a call the host waits on: no new conversation is started for the wait.
    expect(told(host).at(-1)).toBe(`✅ Auto-designer finished: "${ONE}" → ready. Polling for next design feature...`);
    expect(host.runs.filter((run) => run.command === "clear")).toHaveLength(1);
    expect(host.logs).toContain(NOT_SWITCHED);
    expect(host.session().sessionId).toBe(conversation);
    expect(await bandWhen(session, ["💤 auto-designer"])).toEqual(["💤 auto-designer"]);
  });
});

describe("the auto-worker", () => {
  it("waits for a card, and takes one that comes", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);

    await commanded(host, "fy-auto-worker", 1);
    expect(told(host)).toEqual(["Auto-worker started"]);
    await shows(session, ["💤 auto-worker"]);
    expect(host.runs).toEqual([]);

    await carded(board, "ready", ONE);
    await host.nextSubmitted();

    expect(told(host).at(-1)).toBe("🔄 Auto-worker found new feature. Activating...");
    expect(host.runs).toEqual([CLEARED, entered("fy-plan", ONE)]);
    expect(await board.lanes()).toEqual({ "in-progress": [ONE] });
    expect((await board.card(ONE)).locked_by_session).toMatch(AGENT_ID);
    await shows(session, [`${PLAN_BAR} · 1. ${ONE} · 🤖 auto-worker`]);
  });

  it("keeps its card alive with every tool that ran", async () => {
    const { host, board } = await withBoard(DEFAULTS);
    await carded(board, "ready", ONE);
    await started(host, "fy-auto-worker");
    const taken = (await board.card(ONE)).last_heartbeat;

    await wait(50);
    const turn = await host.turn(MAIN_LOOP);
    await turn.call("Read", { file_path: "README.md" }, { result: "read" });
    await turn.end("Done.", "answer");

    const alive = (await board.card(ONE)).last_heartbeat;
    expect(Date.parse(alive ?? "")).toBeGreaterThan(Date.parse(taken ?? ""));
  });

  it("works its card to the hand-over, waits for the next one, and the person finishes the feature", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "ready", ONE);
    await started(host, "fy-auto-worker");

    await flyPlanToReview(host, TASK);
    await reviewed(host);

    // The feature is the person's to try: its card is nobody's, and the agent looks for another.
    expect(await board.lanes()).toEqual({ uat: [ONE] });
    expect((await board.card(ONE)).locked_by_session).toBeNull();
    expect(told(host).at(-1)).toContain(`Feature "${ONE}" is ready for UAT. Work in place, then /fy-next to advance.`);
    expect(await bandWhen(session, [`🅵 ■■■■■◧□ uat · 1. ${ONE} · 💤 auto-worker`])).toEqual([
      `🅵 ■■■■■◧□ uat · 1. ${ONE} · 💤 auto-worker`,
    ]);

    await host.command("fy-next", "");
    await host.nextSubmitted();
    const turn = await host.turn(MAIN_LOOP);
    await ready(turn, NO_INPUT);
    await turn.end("Done.", "answer");
    await settle();

    expect(await board.lanes()).toEqual({ done: [ONE] });
    expect(told(host).at(-1)).toBe(`Feature "${ONE}" completed.`);
  });

  it("takes the next card at a hand-over, in the same conversation", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "ready", ONE);
    await carded(board, "ready", TWO);
    await started(host, "fy-auto-worker");
    const conversation = host.session().sessionId;
    await flyPlanToReview(host, TASK);
    const runs = host.runs.length;

    await reviewed(host);

    // The hand-over came inside a call the host waits on: the next card's skill is entered here.
    expect(host.runs.slice(runs)).toEqual([entered("fy-plan", TWO)]);
    expect(host.logs).toContain(NOT_SWITCHED);
    expect(host.session().sessionId).toBe(conversation);
    expect(await board.lanes()).toEqual({ "in-progress": [TWO], uat: [ONE] });
    expect((await board.card(ONE)).locked_by_session).toBeNull();
    expect((await board.card(TWO)).locked_by_session).toMatch(AGENT_ID);
    await shows(session, [`${PLAN_BAR} · 2. ${TWO} · 🤖 auto-worker`]);
    expect(stateOf(session, TWO)).toMatchObject({ featureId: 2, workflow: { currentPhase: "plan" } });
  });

  it("waits for the person after a turn that failed, and works on with the next turn", async () => {
    const { host, board } = await withBoard(DEFAULTS);
    await carded(board, "ready", ONE);
    await started(host, "fy-auto-worker");
    for (const signal of [NO_INPUT, CLEAN_REVIEW]) await signalTurn(host, signal);

    // In the implementation: a turn the host ends on an error.
    let turn = await host.turn(MAIN_LOOP);
    await callOwn(turn, ADVANCE, { taskToActivate: TASK });
    await turn.end("", "error");
    await settle();

    expect(await board.card(ONE)).toMatchObject({ lane: "in-progress", overlay_status: "waiting-for-response" });
    expect((await board.card(ONE)).locked_by_session).toMatch(AGENT_ID);

    turn = await host.turn(MAIN_LOOP);
    await turn.step({ answer: "Going on.", toolUses: [] });
    expect((await board.card(ONE)).overlay_status).toBeNull();
    await turn.end("Done.", "answer");
  });
});

describe("the auto-agent", () => {
  it("designs card after card: the next design is entered in the same conversation", async () => {
    const { session, host, board } = await withBoard(NO_APPROVAL);
    await carded(board, "design", ONE);
    await carded(board, "design", TWO);
    await started(host, "fy-auto-agent");
    expect(told(host)).toEqual(["Auto-agent started"]);
    const runs = host.runs.length;

    await designed(host);

    expect(told(host).at(-1)).toBe(`✅ Auto-agent finished: "${ONE}". Activating next feature...`);
    expect(host.runs.slice(runs)).toEqual([
      { command: "featyard:fy-design-review", args: "Run design review iteration #1" },
      entered("fy-design", TWO),
    ]);
    expect(await board.lanes()).toEqual({ design: [TWO], ready: [ONE] });
    expect((await board.card(TWO)).locked_by_session).toMatch(AGENT_ID);
    await shows(session, [`${DESIGN_BAR} · 2. ${TWO} · 🤖 auto-agent`]);
  });
});

describe("the person and a running agent", () => {
  it("another role's command changes the agent's role, and the card stays its own", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    const holder = (await board.card(ONE)).locked_by_session;

    await commanded(host, "fy-auto-worker", 1);

    expect(told(host).at(-1)).toBe("Auto-worker started");
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · 🤖 auto-worker`]);
    expect((await board.card(ONE)).locked_by_session).toBe(holder);
    expect(host.runs.filter((run) => run.command === "clear")).toHaveLength(1);
  });

  it("is paused by the person, and goes on at the role's command", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    const holder = (await board.card(ONE)).locked_by_session;

    await commanded(host, "fy-auto-pause", 1);
    expect(told(host).at(-1)).toBe("Auto-loop paused (heartbeat stays, no auto-next-feature)");
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · ⏸️ auto-designer`]);
    expect((await board.card(ONE)).locked_by_session).toBe(holder);

    await commanded(host, "fy-auto-designer", 1);
    expect(told(host).at(-1)).toBe("Auto-designer resumed");
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · 🤖 auto-designer`]);
  });

  it("a pause ends the countdown to the next look at the board", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    await designed(host);
    const toasts = host.toasts.length;

    await commanded(host, "fy-auto-pause", 2);

    expect(host.toasts.slice(toasts)).toEqual([
      "Auto-agent paused. Grace period cancelled.",
      "Auto-loop paused (heartbeat stays, no auto-next-feature)",
    ]);
    await shows(session, [`${PLAN_BAR} · 1. ${ONE} · ⏸️ auto-designer`]);
  });

  it("is paused when the person clears the conversation, and told how to go on", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    picking(host, [`Continue: ${ONE}`, "Continue fresh"]);
    const toasts = host.toasts.length;

    await host.replace("clear", null);
    const paused = [`${DESIGN_BAR} · 1. ${ONE} · ⏸️ auto-designer`];
    expect(await bandWhen(session, paused)).toEqual(paused);

    expect(host.toasts.slice(toasts)).toContain(
      "Warning: Auto-designer paused after manual session change. Re-run /fy-auto-designer to resume.",
    );
    expect((await board.card(ONE)).locked_by_session).toMatch(AGENT_ID);

    await commanded(host, "fy-auto-designer", 1);
    expect(told(host).at(-1)).toBe("Auto-designer resumed");
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · 🤖 auto-designer`]);
  });

  it("is stopped by the person: the card becomes the session's, and an agent started again takes it back", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");

    await commanded(host, "fy-auto-stop", 1);

    expect(told(host).at(-1)).toBe("Auto-agent stopped. Interactive control resumed (design phase).");
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE}`]);
    expect(await board.card(ONE)).toMatchObject({ lane: "design", locked_by_session: `session:${ONE}` });

    const runs = host.runs.length;
    await commanded(host, "fy-auto-designer", 2);

    expect(told(host).slice(-2)).toEqual([
      "Auto-designer started",
      `Auto-designer locked existing feature: "${titleOf(ONE)}"`,
    ]);
    expect((await board.card(ONE)).locked_by_session).toMatch(AGENT_ID);
    // The feature goes on where it is: no new conversation, no skill entered again.
    expect(host.runs.slice(runs)).toEqual([]);
    await shows(session, [`${DESIGN_BAR} · 1. ${ONE} · 🤖 auto-designer`]);
  });

  it("is told that nothing runs, when nothing does", async () => {
    const { host } = await withBoard(DEFAULTS);

    await commanded(host, "fy-auto-pause", 1);
    await commanded(host, "fy-auto-stop", 1);

    expect(told(host)).toEqual(["Warning: No auto-agent running", "No active feature. Auto-agent stopped."]);
  });
});

describe("a card that has a conversation", () => {
  it("is taken up again in that conversation", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "design", ONE);
    await started(host, "fy-auto-designer");
    const designedIn = host.session().sessionId;
    keepTranscript(session);
    await designed(host);

    // The person clears the conversation and lets the feature go; then approves the design.
    picking(host, ["Reset workflow"]);
    await host.replace("clear", null);
    await settle();
    expect(host.session().sessionId).not.toBe(designedIn);
    await board.drag(ONE, "ready");
    const runs = host.runs.length;

    await host.command("fy-auto-worker", "");
    await host.nextSubmitted();

    expect(host.runs.slice(runs)).toEqual([{ command: "resume", args: designedIn }, entered("fy-plan", ONE)]);
    expect(host.session().sessionId).toBe(designedIn);
    expect(await board.lanes()).toEqual({ "in-progress": [ONE] });
    await shows(session, [`${PLAN_BAR} · 1. ${ONE} · 🤖 auto-worker`]);
  });
});

describe("two sessions of a project", () => {
  it("each agent takes a card of its own", async () => {
    const first = openSession({});
    boardAt(first, await freePort());
    writeSettings(first, "avtc-pi-featyard", { autoPollMs: POLL_MS });
    commitRepo(first);
    await first.host.start("startup");
    const board = await openBoard(first);
    await carded(board, "ready", ONE);
    await carded(board, "ready", TWO);
    const second = openBeside(first, {});
    await second.host.start("startup");

    await started(first.host, "fy-auto-worker");
    await started(second.host, "fy-auto-worker");

    expect(first.host.runs).toEqual([CLEARED, entered("fy-plan", ONE)]);
    expect(second.host.runs).toEqual([CLEARED, entered("fy-plan", TWO)]);
    expect(await board.lanes()).toEqual({ "in-progress": [ONE, TWO] });
    const holders = [(await board.card(ONE)).locked_by_session, (await board.card(TWO)).locked_by_session];
    expect(holders[0]).toMatch(AGENT_ID);
    expect(holders[1]).toMatch(AGENT_ID);
    expect(holders[0]).not.toBe(holders[1]);
  });
});

describe("an engine that dies", () => {
  it("takes the agent with it: the card stays the dead agent's until the person releases it", async () => {
    const { session, host, board } = await withBoard(DEFAULTS);
    await carded(board, "ready", ONE);
    await started(host, "fy-auto-worker");
    const holder = (await board.card(ONE)).locked_by_session;

    await restartEngine(host);
    const again = await openBoard(session);

    // No agent, and nothing that holds the card works on it.
    await shows(session, []);
    expect((await again.card(ONE)).locked_by_session).toBe(holder);
    await commanded(host, "fy-auto-worker", 1);
    await shows(session, ["💤 auto-worker"]);

    // Released, the card is taken at the agent's next look, and the feature goes on.
    const runs = host.runs.length;
    await host.command("fy-kanban-release", "1");
    await host.nextSubmitted();

    expect(host.runs.slice(runs)).toEqual([CLEARED]);
    expect(host.submits.at(-1)).toBe(`Continuing work on feature: ${titleOf(ONE)}. Pick up where you left off.`);
    expect((await again.card(ONE)).locked_by_session).toMatch(AGENT_ID);
    expect((await again.card(ONE)).locked_by_session).not.toBe(holder);
    await shows(session, [`${PLAN_BAR} · 1. ${ONE} · 🤖 auto-worker`]);
  });
});
