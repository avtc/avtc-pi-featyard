// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The models the person's settings name: for a dispatched agent, and for the
 * main loop in each phase of a feature.
 *
 * The settings are the bridge's own file, which holds a section for each
 * hosted extension: the person's under the host's config folder, a project's
 * under its `.claude`. A model is written `provider/id` there; the host gets
 * the `id`.
 */

import { type FakeHost, spawnOf } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  bandWhen,
  closeSessions,
  type PlayedSession,
  startSession,
  startWith,
  useBridgeSettings,
} from "./session-kit.js";
import { advance, CLEAN_REVIEW, featureOf, MAIN_LOOP, NO_INPUT, signalTurn } from "./turn-kit.js";

const SLUG = "2026-01-05-models-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;

const INTERACTIVE = {};
/** The model the session runs on when nobody names another. */
const HOSTS_MODEL = "claude-test";
/** A dispatch that asks for no model. */
const NOT_ASKED = null;
/** The host decides a spawn's model. */
const HOSTS_CHOICE = null;

/** A session whose person has the fixture `fixture` for settings. */
function configured(fixture: string): Promise<PlayedSession> {
  return startWith(INTERACTIVE, (session) => useBridgeSettings(session, "global", fixture));
}

/** The model a dispatch of the agent type `type` goes on with. */
async function modelOf(host: FakeHost, type: string, asked: string | null): Promise<string | null> {
  return (await host.spawn({ ...spawnOf(type, "Do the work."), model: asked })).model;
}

/** The model the main loop's next request names. */
async function mainModel(host: FakeHost): Promise<string | null> {
  const turn = await host.turn(MAIN_LOOP);
  const { model } = await turn.step({ answer: "Working.", toolUses: [] });
  await turn.end("Working.", "answer");
  return model;
}

/** A feature whose design was reviewed clean and let on: the plan's first turn is next. */
async function planStarted(host: FakeHost): Promise<void> {
  await host.skill("fy-design", DESIGN_DOC);
  await signalTurn(host, NO_INPUT);
  await signalTurn(host, CLEAN_REVIEW);
}

/** A feature in implement with a task in work, in a turn of the main loop. */
async function inImplement(host: FakeHost): Promise<Awaited<ReturnType<FakeHost["turn"]>>> {
  await host.skill("fy-implement", PLAN_DOC);
  const turn = await host.turn(MAIN_LOOP);
  await advance(turn, { taskToActivate: "1 The reader" });
  return turn;
}

describe("the model of a dispatch", () => {
  afterEach(closeSessions);

  it("is the host's to decide when the settings name none", async () => {
    const { host } = await startSession(INTERACTIVE);
    const turn = await inImplement(host);
    expect(await modelOf(host, "featyard:fy-task-verifier", NOT_ASKED)).toBe(HOSTS_CHOICE);
    expect(await modelOf(host, "general-purpose", NOT_ASKED)).toBe(HOSTS_CHOICE);
    expect(await modelOf(host, "featyard:fy-task-verifier", "sonnet")).toBe("sonnet");
    await turn.end("Done.", "answer");
  }, 60_000);

  it("is the first that names one: the dispatch, the agent's key, the stage, the default", async () => {
    const { host } = await configured("routing");

    // No feature, so no stage: the key of the agent, else the default.
    expect(await modelOf(host, "featyard:fy-researcher", NOT_ASKED)).toBe("haiku");
    expect(await modelOf(host, "featyard:fy-implementer", NOT_ASKED)).toBe("default-m");
    expect(await modelOf(host, "Explore", NOT_ASKED)).toBe("default-m");

    // In implement the stage has a model: it comes before the default, and after the agent's key.
    const turn = await inImplement(host);
    expect(await modelOf(host, "featyard:fy-task-verifier", NOT_ASKED)).toBe("impl-m");
    expect(await modelOf(host, "featyard:fy-implementer", NOT_ASKED)).toBe("impl-m");
    expect(await modelOf(host, "featyard:fy-researcher", NOT_ASKED)).toBe("haiku");
    expect(await modelOf(host, "featyard:fy-task-verifier", "sonnet")).toBe("sonnet");
    expect(await modelOf(host, "featyard:fy-researcher", "sonnet")).toBe("sonnet");

    // The host's own agent types are routed by their names too: a pattern, else the stage.
    expect(await modelOf(host, "general-purpose", NOT_ASKED)).toBe("glm-x");
    expect(await modelOf(host, "Explore", NOT_ASKED)).toBe("impl-m");

    // A fork runs on its parent's model, whatever the settings name.
    const fork = { ...spawnOf("fork", "[featyard:fy-researcher] Research."), isFork: true };
    expect((await host.spawn(fork)).model).toBe(HOSTS_CHOICE);
    await turn.end("Done.", "answer");
  }, 60_000);

  it("is taken in turn from a key that lists several, by every agent the key matches", async () => {
    const { host } = await configured("routing");
    const turn = await inImplement(host);
    expect(await modelOf(host, "featyard:fy-general-reviewer", NOT_ASKED)).toBe("opus-a");
    expect(await modelOf(host, "featyard:fy-design-reviewer", NOT_ASKED)).toBe("opus-b");
    expect(await modelOf(host, "featyard:fy-security-reviewer", NOT_ASKED)).toBe("opus-a");
    // A dispatch that asks for its model takes no turn of the list.
    expect(await modelOf(host, "featyard:fy-general-reviewer", "sonnet")).toBe("sonnet");
    expect(await modelOf(host, "featyard:fy-general-reviewer", NOT_ASKED)).toBe("opus-b");
    await turn.end("Done.", "answer");
  }, 60_000);

  it("is the review iteration's from a stage that lists several", async () => {
    const { host } = await configured("routing");
    await host.skill("fy-design", DESIGN_DOC);
    const verifier = "featyard:fy-plan-verifier";

    // Before any review, and in each iteration: the stage's list by the iteration, not by the dispatch.
    let turn = await host.turn(MAIN_LOOP);
    expect(await modelOf(host, verifier, NOT_ASKED)).toBe("d-1");
    await turn.end("Done.", "answer");
    await signalTurn(host, NO_INPUT);
    turn = await host.turn(MAIN_LOOP);
    expect(await modelOf(host, verifier, NOT_ASKED)).toBe("d-2");
    expect(await modelOf(host, verifier, NOT_ASKED)).toBe("d-2");
    await turn.end("Done.", "answer");
    await signalTurn(host, { issuesFound: 2 });
    turn = await host.turn(MAIN_LOOP);
    expect(await modelOf(host, verifier, NOT_ASKED)).toBe("d-1");
    // The agent's key still comes first.
    expect(await modelOf(host, "featyard:fy-researcher", NOT_ASKED)).toBe("haiku");
    await turn.end("Done.", "answer");
  }, 60_000);

  it("is the project's where its settings name one, and the person's for the rest", async () => {
    const { host } = await startWith(INTERACTIVE, (session) => {
      useBridgeSettings(session, "global", "routing");
      useBridgeSettings(session, "project", "routing-project");
    });
    expect(await modelOf(host, "featyard:fy-researcher", NOT_ASKED)).toBe("opus-p");
    expect(await modelOf(host, "featyard:fy-implementer", NOT_ASKED)).toBe("project-m");
    expect(await modelOf(host, "general-purpose", NOT_ASKED)).toBe("glm-x");
    expect(await modelOf(host, "featyard:fy-general-reviewer", NOT_ASKED)).toBe("opus-a");
  }, 60_000);
});

describe("the model of the main loop", () => {
  afterEach(closeSessions);

  /** The band of a feature of this suite in `phase`, and the line of the model the plugin set under it. */
  function bandIn(squares: string, phase: string, model: string[]): string[] {
    return [`🅵 ${squares} ${phase} · 1. ${SLUG}`, ...model];
  }

  it("is the stage's from the turn that starts the phase, and the host's in a stage that names none", async () => {
    const session = await configured("main-model");
    const { host } = session;
    expect(await mainModel(host)).toBe(HOSTS_MODEL);

    // design has no model in the settings: the session's own goes on, through the design's review.
    await host.skill("fy-design", DESIGN_DOC);
    expect(await signalTurn(host, NO_INPUT)).toBe(HOSTS_MODEL);
    expect(await signalTurn(host, CLEAN_REVIEW)).toBe(HOSTS_MODEL);

    // The follow-up that starts the plan is the first request on the plan's model.
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("plan");
    expect(await bandWhen(session, bandIn("■◧□□□□□", "plan", ["plan-m"]))).toEqual(
      bandIn("■◧□□□□□", "plan", ["plan-m"]),
    );
    expect(await signalTurn(host, NO_INPUT)).toBe("plan-m");
    expect(await signalTurn(host, CLEAN_REVIEW)).toBe("plan-m");

    // And so for implement.
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("implement");
    expect(await mainModel(host)).toBe("impl-m");
    expect(await bandWhen(session, bandIn("■■◧□□□□", "implement", ["impl-m"]))).toEqual(
      bandIn("■■◧□□□□", "implement", ["impl-m"]),
    );
  }, 60_000);

  it("is the stage's when a skill with a document's path starts the feature at that stage", async () => {
    const session = await configured("main-model");
    const { host } = session;

    await host.skill("fy-plan", DESIGN_DOC);

    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("plan");
    expect(await mainModel(host)).toBe("plan-m");
    expect(await bandWhen(session, bandIn("■◧□□□□□", "plan", ["plan-m"]))).toEqual(
      bandIn("■◧□□□□□", "plan", ["plan-m"]),
    );
  }, 60_000);

  it.each([
    "command",
    "picker",
    "sdk",
  ])("is the person's after a switch by %s, until the next phase", async (source) => {
    const session = await configured("main-model");
    const { host } = session;
    await planStarted(host);
    expect(await mainModel(host)).toBe("plan-m");

    await host.modelSwitch(source, "sonnet");
    expect(await mainModel(host)).toBe("sonnet");
    expect(await bandWhen(session, bandIn("■◧□□□□□", "plan", []))).toEqual(bandIn("■◧□□□□□", "plan", []));

    // The plan's review is the same phase: the person's model stays. Implement is the next one.
    expect(await signalTurn(host, NO_INPUT)).toBe("sonnet");
    expect(await signalTurn(host, CLEAN_REVIEW)).toBe("sonnet");
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("implement");
    expect(await mainModel(host)).toBe("impl-m");
  }, 60_000);

  it("is the stage's again when the feature is resumed in another session", async () => {
    const session = await configured("main-model");
    const { host } = session;
    await planStarted(host);
    await host.modelSwitch("picker", "sonnet");
    expect(await mainModel(host)).toBe("sonnet");

    // The person clears the session and takes the feature up again where the plugin offers it.
    const asked = host.asks.length;
    await host.replace("clear", null);
    await host.until("the offer of the feature", () => host.asks.length === asked + 1);
    expect(host.asks.at(-1)).toEqual({
      question: `You have an active workflow (${SLUG}). Continue or reset?`,
      options: [`Continue: ${SLUG}`, "Reset workflow"],
    });
    await host.until("the plan's model", () => host.modelSegments.at(-1) === "plan-m");
    expect(await mainModel(host)).toBe("plan-m");
    expect(await bandWhen(session, bandIn("■◧□□□□□", "plan", ["plan-m"]))).toEqual(
      bandIn("■◧□□□□□", "plan", ["plan-m"]),
    );
  }, 60_000);
});
