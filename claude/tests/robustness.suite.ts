// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A session the plugin cannot serve, or can serve only after a while.
 *
 * The plugin never stands in the session's way. While its engine is not
 * there it says so, once, and in the band; it refuses no call of the model's;
 * and a skill the person runs tells the model why it is not served.
 *
 * - **No Node**, or one that is too old: no engine is started.
 * - **An engine of another version** than the hooks module's: it is ended,
 *   and none is started in its place.
 * - **An engine that stops answering**: the call that waited is let through,
 *   and another engine takes over with the feature as it was.
 * - **Escape** while a call waits for the person: the call returns at once.
 * - **A question a session's start raises**: the session does not wait for
 *   the answer.
 *
 * An engine that dies is in the guardrails' suite: no guard refuses while it
 * is away.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type FakeHost, type RunOutcome, shellRan, TEST_TIMING } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  bandWhen,
  closeSessions,
  leftAlone,
  openSession,
  PLUGIN,
  type PlayedSession,
  startSession,
} from "./session-kit.js";
import { CLEAN_REVIEW, MAIN_LOOP, ready } from "./turn-kit.js";

const SLUG = "2026-01-05-robust-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const INTERACTIVE = {};
const IN_DESIGN = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];

const ENGINES = fileURLToPath(new URL("./fixtures/engines/", import.meta.url));
const OWN_ENGINE = path.join(PLUGIN, "node_modules", "avtc-claude-pi-bridge", "dist", "engine", "main.mjs");

const PUSH = "git push origin main";
const PUBLISH_REFUSAL =
  "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.";
const STASH = "Stash operations share a repo-wide ref — disruptive to parallel agents";
const PUSHED = shellRan(0, "pushed");
const STASHED = shellRan(0, "Saved.");

/** The band's line, and the toast, of a plugin that does not serve the session for `reason`. */
const unavailable = (reason: string): string => `⚠ featyard unavailable — ${reason}`;
/** What the model reads in the place of a skill of a plugin that does not serve the session. */
const skillRefusal = (reason: string): string => `featyard is unavailable: ${reason}. Fix it and run the skill again.`;

/** What the host runs of the shell command `command` in a new turn of the main loop, and what the model reads of it. */
async function shell(host: FakeHost, command: string, ran: ReturnType<typeof shellRan>): Promise<unknown> {
  const turn = await host.turn(MAIN_LOOP);
  const played = await turn.call("Bash", { command }, ran);
  await turn.end("Done.", "answer");
  return played.answer;
}

/**
 * The plugin steps aside for `reason`: the band says so, the person was told once, the skills
 * tell the model, and the commands a guard would refuse or ask about run.
 */
async function expectAside(session: PlayedSession, reason: string): Promise<void> {
  const { host } = session;
  expect(host.toasts).toEqual([unavailable(reason)]);
  expect(await bandWhen(session, [unavailable(reason)])).toEqual([unavailable(reason)]);
  expect(await host.skill("fy-design", DESIGN_DOC)).toBe(skillRefusal(reason));
  expect(await shell(host, PUSH, PUSHED)).toEqual(PUSHED);
  expect(await shell(host, "git stash", STASHED)).toEqual(STASHED);
  expect(host.asks).toEqual([]);
  // Whatever happens, the person is told once.
  expect(host.toasts).toEqual([unavailable(reason)]);
}

afterEach(closeSessions);

describe("a host without a Node the engine runs on", () => {
  const NO_NODE = "Node ≥ 22.19 not found";
  const missing = async (): Promise<RunOutcome> => ({ exitCode: 1, stdout: "", stderr: "not found" });
  const tooOld = async (): Promise<RunOutcome> => ({
    exitCode: 0,
    stdout: "/opt/node/bin/node\n20.11.0\n",
    stderr: "",
  });

  it.each([
    ["no Node", missing],
    ["a Node that is too old", tooOld],
  ])("with %s starts no engine, says so, and refuses nothing", async (_what, node) => {
    const session = openSession({ node });
    const { host } = session;
    await host.start("startup");

    expect(host.availability()).toMatchObject({ kind: "unavailable", reason: { code: "node" } });
    expect(host.children).toHaveLength(0);
    await expectAside(session, NO_NODE);
    // The commands are the engine's to name: without one the host knows none of the plugin's.
    expect(host.commands).toEqual([]);
    expect(host.tools).toEqual([]);
    expect(await host.command("fy-resume", "")).toEqual({ isHosts: true, text: null });
  });
});

describe("an install whose engine is another version than its hooks module", () => {
  it("is not served: the engine is ended, none is started in its place, and nothing is refused", async () => {
    const session = openSession({ engineEntry: path.join(ENGINES, "other-version.mjs") });
    const { host } = session;
    await host.start("startup");

    expect(host.availability()).toMatchObject({ kind: "unavailable", reason: { code: "version" } });
    const [toast] = host.toasts;
    expect(toast).toMatch(
      /^⚠ featyard unavailable — the engine is version 0\.0\.0-other \(protocol 1\), the hooks module is version \S+ \(protocol 1\)$/,
    );
    await expectAside(session, (toast ?? "").replace(unavailable(""), ""));

    const [engine] = host.children;
    await host.until("the engine's end", () => engine?.exitCode !== null || engine?.signalCode !== null);
    // The watchdog's rounds pass: an install that is wrong stays wrong.
    await new Promise((resolve) => setTimeout(resolve, 4 * TEST_TIMING.respawnThrottleMs));
    expect(host.children).toHaveLength(1);
    expect(host.availability().kind).toBe("unavailable");
  });
});

describe("an engine that stops answering", () => {
  const HANG_FILE = "engine-hangs";
  const HUNG = "the engine stopped answering";
  /** How long a call waits for the engine before the plugin gives the engine up. */
  const REQUEST_TIMEOUT_MS = 1_500;

  it("lets the call that waited through, says so, and another engine takes over with the feature", async () => {
    const session = openSession({
      engineEntry: path.join(ENGINES, "hanging.mjs"),
      env: { FY_SUITE_ENGINE: OWN_ENGINE, FY_SUITE_HANG_FILE: HANG_FILE },
      timing: { ...TEST_TIMING, requestTimeoutMs: REQUEST_TIMEOUT_MS },
    });
    const { host } = session;
    await host.start("startup");
    await host.skill("fy-design", DESIGN_DOC);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(await shell(host, PUSH, PUSHED)).toEqual({ deny: PUBLISH_REFUSAL });

    // The engine hangs. The call waits its time out and is let through.
    const hangFile = path.join(session.repo, HANG_FILE);
    fs.writeFileSync(hangFile, "");
    const before = Date.now();
    expect(await shell(host, PUSH, PUSHED)).toEqual(PUSHED);
    expect(Date.now() - before).toBeLessThan(2 * REQUEST_TIMEOUT_MS);
    expect(host.availability()).toMatchObject({ kind: "unavailable", reason: { code: "engine-hung" } });
    expect(host.toasts).toEqual([unavailable(HUNG)]);
    expect(await bandWhen(session, [unavailable(HUNG)])).toEqual([unavailable(HUNG)]);
    // A command of the plugin's answers why it is not served; a skill tells the model.
    expect(await host.command("fy-resume", "")).toEqual({ isHosts: false, text: unavailable(HUNG) });
    expect(await host.skill("fy-design-review", "")).toBe(skillRefusal(HUNG));

    // The watchdog ends the engine and starts another one, which finds the feature where it was.
    fs.rmSync(hangFile);
    await host.until("another engine", () => host.children.length === 2 && host.availability().kind === "ready");
    const [hung] = host.children;
    await host.until("the hung engine's end", () => hung?.exitCode !== null || hung?.signalCode !== null);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(await shell(host, PUSH, PUSHED)).toEqual({ deny: PUBLISH_REFUSAL });
    expect(host.toasts).toEqual([unavailable(HUNG)]);
  });
});

describe("Escape", () => {
  it("ends a call that waits for the person within a second, and the plugin goes on serving", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    leftAlone(host);
    const turn = await host.turn(MAIN_LOOP);
    const waiting = turn.call("Bash", { command: "git stash" }, STASHED);
    await host.until("the guardrail's question", () => host.asks.length === 1);

    const before = Date.now();
    host.esc();
    // The hook steps out of the call: what the host does with the command is the host's, which ends the turn.
    expect((await waiting).answer).toEqual(STASHED);
    expect(Date.now() - before).toBeLessThan(1_000);
    await turn.end("", "aborted");
    expect(host.availability().kind).toBe("ready");

    // The call was called off in the engine too: its question, still unanswered, holds up no later one.
    const answerLast = leftAlone(host);
    const next = await host.turn(MAIN_LOOP);
    const asked = next.call("Bash", { command: "git stash" }, STASHED);
    await host.until("the next question", () => host.asks.length === 2);
    answerLast("Block once");
    expect((await asked).answer).toEqual({ deny: STASH });
    await next.end("Done.", "answer");
  });
});

describe("a question a session's start raises", () => {
  const GOES_ON = `Continue: ${SLUG}`;
  const CONTINUE_OR_RESET = {
    question: `You have an active workflow (${SLUG}). Continue or reset?`,
    options: [GOES_ON, "Reset workflow"],
  };

  it("is asked at once, and the session is served while the person leaves it unanswered", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const answerLast = leftAlone(host);

    // The person clears the conversation: the new one starts without waiting for the answer.
    await host.replace("clear", null);
    await host.until("the question", () => host.asks.length === 1);
    expect(host.asks).toEqual([CONTINUE_OR_RESET]);

    // Meanwhile the model's calls are answered, and nothing else is asked.
    const turn = await host.turn(MAIN_LOOP);
    expect((await turn.call("Bash", { command: "git status" }, shellRan(0, "clean"))).answer).toEqual(
      shellRan(0, "clean"),
    );
    expect(host.asks).toHaveLength(1);

    // The answer takes the feature up, in the turn that runs.
    answerLast(GOES_ON);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(await ready(turn, CLEAN_REVIEW)).toMatchObject({ result: expect.any(String) });
    await turn.end("Done.", "answer");
  });
});
