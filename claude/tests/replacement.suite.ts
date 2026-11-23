// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Another session takes the running one's place: the person clears the
 * conversation, resumes an earlier one, or forks this one.
 *
 * The host's process goes on, and the engine with it. The plugin's extensions
 * are made anew for the session that takes over, as pi makes them, and read
 * that session's journal: empty for a cleared conversation, its own for a
 * resumed one, a copy of the parent's for a fork.
 */

import fs from "node:fs";
import path from "node:path";
import { shellRan } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { ensureFeatyardJunction } from "../../src/state/artifact-junction.js";
import { trackSessionFileInState } from "../../src/state/feature-management.js";
import type { FeatureState } from "../../src/state/feature-state.js";
import { lastHostSessionFile } from "../../src/state/host-session-files.js";
import {
  asPi,
  bandWhen,
  closeSessions,
  journalOf,
  keepTranscript,
  openUnrooted,
  type PlayedSession,
  picking,
  restartEngine,
  startSession,
  stateOf,
} from "./session-kit.js";
import { advance, CLEAN_REVIEW, featureOf, MAIN_LOOP, NO_INPUT, ready, settle, signalTurn } from "./turn-kit.js";

const SLUG = "2026-01-05-replacement-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;

const FIRST = "the-first-conversation";
/** The host names the session that takes over. */
const NEW_ID = null;

/** The feature's band while its design is reviewed, and once its plan started. */
const IN_REVIEW = [`🅵 ◧□□□□□□ design #1 · 1. ${SLUG}`];
const IN_PLAN = [`🅵 ■◧□□□□□ plan · 1. ${SLUG}`];
const NO_FEATURE: string[] = [];

const GOES_ON = `Continue: ${SLUG}`;
const RESET = "Reset workflow";
const CONTINUE_OR_RESET = {
  question: `You have an active workflow (${SLUG}). Continue or reset?`,
  options: [GOES_ON, RESET],
};
const PUBLISH_REFUSAL =
  "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.";

/** A session whose feature has its design in review. */
async function inReview(session: PlayedSession): Promise<PlayedSession> {
  await session.host.skill("fy-design", DESIGN_DOC);
  await signalTurn(session.host, NO_INPUT);
  expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
  return session;
}

/** The journal names no feature. */
const NO_PHASE = null;

/** The phase the last entry of a session's journal has the feature in. */
function phaseKept(session: PlayedSession, sessionId: string): string | null {
  const last = journalOf(session, sessionId).findLast((entry) => entry.customType === "featyard_state");
  const kept = last?.data as { featureState: FeatureState } | undefined;
  return kept?.featureState.workflow.currentPhase ?? NO_PHASE;
}

/** Whether the engine's process `engine` still runs. */
function isRunning(engine: ReturnType<PlayedSession["host"]["engine"]>): boolean {
  return engine !== null && engine.exitCode === null && engine.signalCode === null;
}

describe("a conversation the person clears", () => {
  afterEach(closeSessions);

  it("is asked about at once, and goes on with the feature in the same engine, and in one started again", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    const engine = host.engine();
    const kept = journalOf(session, FIRST);

    const cleared = await host.replace("clear", NEW_ID);
    await host.until("the question", () => host.asks.length === 1);
    expect(host.asks).toEqual([CONTINUE_OR_RESET]);
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
    expect(host.engine()).toBe(engine);
    expect(host.children).toHaveLength(1);
    expect(host.availability().kind).toBe("ready");
    // The new conversation's journal names the feature from the start: an engine started again finds it there.
    await host.until("the journal's entry", () => phaseKept(session, cleared) !== NO_PHASE);
    expect(phaseKept(session, cleared)).toBe("design");
    await restartEngine(host);
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);

    // The guardrails guard the new conversation, and the workflow's signals are honored in it.
    const turn = await host.turn(MAIN_LOOP);
    expect((await turn.call("Bash", { command: "git push origin main" }, shellRan(0, "pushed"))).answer).toEqual({
      deny: PUBLISH_REFUSAL,
    });
    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ result: "" });
    await turn.end("Done.", "answer");
    expect(await bandWhen(session, IN_PLAN)).toEqual(IN_PLAN);
    expect(host.children).toHaveLength(2);

    // What the plugin keeps from here on is the new conversation's; the cleared one's journal is as it was.
    expect(phaseKept(session, cleared)).toBe("plan");
    expect(journalOf(session, FIRST)).toEqual(kept);
    expect(phaseKept(session, FIRST)).toBe("design");
  }, 60_000);

  it("starts without the feature when the person resets: the feature stays in its file", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    const before = featureOf(session, SLUG);
    picking(host, [RESET]);

    await host.replace("clear", NEW_ID);
    await host.until("the question", () => host.asks.length === 1);
    expect(await bandWhen(session, NO_FEATURE)).toEqual(NO_FEATURE);
    const turn = await host.turn(MAIN_LOOP);
    expect(await advance(turn, { taskToActivate: "1 The reader" })).toEqual({
      result: "Not available outside featyard implement phase.",
    });
    await turn.end("Done.", "answer");
    expect(stateOf(session, SLUG)).toEqual(before);

    // The next clearing has nothing to ask about.
    await host.replace("clear", NEW_ID);
    await settle();
    expect(host.asks).toHaveLength(1);
  }, 60_000);
});

describe("a conversation the person resumes in the running session", () => {
  afterEach(closeSessions);

  it("has the feature its journal names, and none when it has no journal", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    picking(host, [RESET]);
    await host.replace("clear", NEW_ID);
    expect(await bandWhen(session, NO_FEATURE)).toEqual(NO_FEATURE);

    await host.replace("resume", FIRST);
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
    // The feature is the conversation's own: nothing is asked.
    expect(host.asks).toEqual([CONTINUE_OR_RESET]);
    const turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ result: "" });
    await turn.end("Done.", "answer");
    expect(await bandWhen(session, IN_PLAN)).toEqual(IN_PLAN);

    await host.replace("resume", "a-conversation-of-another-day");
    expect(await bandWhen(session, NO_FEATURE)).toEqual(NO_FEATURE);
    await host.replace("resume", FIRST);
    expect(await bandWhen(session, IN_PLAN)).toEqual(IN_PLAN);
    expect(host.children).toHaveLength(1);
  }, 60_000);
});

describe("a conversation the person forks", () => {
  afterEach(closeSessions);

  it("starts with its parent's journal, and writes its own from there", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    const parents = journalOf(session, FIRST);
    expect(parents.length).toBeGreaterThan(0);

    const fork = await host.replace("fork", NEW_ID);
    await host.until("the copy", () => journalOf(session, fork).length === parents.length);
    expect(journalOf(session, fork)).toEqual(parents);
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
    expect(host.asks).toEqual([]);

    const turn = await host.turn(MAIN_LOOP);
    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ result: "" });
    await turn.end("Done.", "answer");
    expect(await bandWhen(session, IN_PLAN)).toEqual(IN_PLAN);
    const forks = journalOf(session, fork);
    expect(forks.length).toBeGreaterThan(parents.length);
    expect(forks.slice(0, parents.length)).toEqual(parents);
    expect(phaseKept(session, fork)).toBe("plan");
    expect(journalOf(session, FIRST)).toEqual(parents);
  }, 60_000);

  it("while the engine is away has the feature when the engine is back", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    const parents = journalOf(session, FIRST);

    await host.killEngine();
    const fork = await host.replace("fork", NEW_ID);
    await host.until("another engine", () => host.children.length === 2 && host.availability().kind === "ready");
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
    expect(journalOf(session, fork)).toEqual(parents);
  }, 60_000);
});

describe("the engine", () => {
  afterEach(closeSessions);

  it("stays when a session ends for another one, and stops when the host's process ends", async () => {
    const session = await inReview(await startSession({ sessionId: FIRST }));
    const { host } = session;
    const engine = host.engine();

    for (const reason of ["clear", "resume"]) {
      await host.end(reason);
      await settle();
      expect(isRunning(engine), reason).toBe(true);
      expect(host.availability().kind, reason).toBe("ready");
    }
    // An engine started again serves a replaced session as the first one did.
    await restartEngine(host);
    await host.replace("resume", FIRST);
    expect(await bandWhen(session, IN_REVIEW)).toEqual(IN_REVIEW);
    expect(host.children).toHaveLength(2);

    const last = host.engine();
    await host.end("prompt_input_exit");
    await host.until("the engine gone", () => !isRunning(last));
    expect(host.availability().kind).toBe("none");
    expect(host.children).toHaveLength(2);
  }, 60_000);
});

describe("a feature pi works on as well, in one store", () => {
  afterEach(closeSessions);

  const HERE = "the-claude-conversation";
  const IN_DESIGN = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];

  it("is resumed by each host into a session of its own", async () => {
    // pi linked the project into its store before the plugin came.
    const session = openUnrooted({ sessionId: HERE });
    const { host } = session;
    asPi(session, () => ensureFeatyardJunction(session.repo, "current-branch", session.home, "rename"));
    const transcript = keepTranscript(session);
    await host.start("startup");
    await host.skill("fy-design", DESIGN_DOC);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(featureOf(session, SLUG).sessionFiles).toEqual([transcript]);

    // Then pi worked on the feature, in a session of its own.
    const piSessions = path.join(session.home, ".pi", "agent", "sessions", "--the-project--");
    const piSession = path.join(piSessions, "2026-01-06T10-00-00-000Z_one.jsonl");
    fs.mkdirSync(piSessions, { recursive: true });
    fs.writeFileSync(piSession, "{}\n");
    const piContext = { sessionManager: { getSessionFile: () => piSession } };
    asPi(session, () => trackSessionFileInState(piContext as Parameters<typeof trackSessionFileInState>[0], SLUG));
    expect(featureOf(session, SLUG).sessionFiles).toEqual([transcript, piSession]);

    // Here, a cleared conversation is offered the last session of this host, not pi's later one.
    picking(host, [GOES_ON, "Resume from last session"]);
    const cleared = await host.replace("clear", NEW_ID);
    const resumed = `Resumed session for: ${SLUG}`;
    await host.until("the session resumed", () => host.toasts.includes(resumed));
    expect(host.asks).toEqual([
      CONTINUE_OR_RESET,
      {
        question: `Resume from last session? (${path.basename(transcript)})`,
        options: ["Resume from last session", "Continue fresh"],
      },
    ]);
    expect(host.runs).toEqual([{ command: "resume", args: HERE }]);
    expect(host.session().sessionId).toBe(HERE);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    // The switch left no extension of the session it replaced in the middle of its start.
    expect(host.logs.filter((line) => line.startsWith("error"))).toEqual([]);

    // In pi, the feature is resumed into pi's session, though a conversation of this host came after it.
    const tracked = featureOf(session, SLUG).sessionFiles;
    expect(tracked.at(-1)).toBe(transcript.replace(HERE, cleared));
    expect(lastHostSessionFile(tracked, path.join(piSessions, "2026-01-07T09-00-00-000Z_two.jsonl"))).toBe(piSession);
  }, 60_000);
});
