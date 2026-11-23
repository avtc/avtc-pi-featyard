// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A turn of the main loop as a suite plays it: the model's calls of the
 * plugin's two workflow tools, and the wait for what the plugin enters after
 * a turn.
 */

import { type FakeHost, type FakeTurn, type HostToolAnswer, shellRan } from "avtc-claude-pi-bridge/testing";
import type { FeatureState } from "../../src/state/feature-state.js";
import { DRAIN_DELAY_MS } from "../../src/state/post-turn-dispatch.js";
import { type PlayedSession, stateOf } from "./session-kit.js";

/** The loop a turn runs in when no subagent's does. */
export const MAIN_LOOP = null;

export const PHASE_READY = "mcp__featyard__phase_ready";
export const ADVANCE = "mcp__featyard__task_ready_advance";

/** The host runs none of the plugin's tools: the plugin answers each call itself. */
const NOT_RUN = { deny: "the host does not run the plugin's tools" };

/** A call that passes nothing. */
export const NO_INPUT = {};

/** Longer than the plugin waits before it enters a follow-up, after a turn or after a compaction. */
const SETTLE_MS = DRAIN_DELAY_MS + 400;

/** Wait out the time a follow-up takes to come. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** The model calls `tool`, one of the plugin's. Resolves to what the plugin answers. */
export async function callOwn(turn: FakeTurn, tool: string, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return (await turn.call(tool, input, NOT_RUN)).answer;
}

/** The model signals the phase ready. */
export function ready(turn: FakeTurn, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return callOwn(turn, PHASE_READY, input);
}

/** The model signals a task ready, or names the task to start. */
export function advance(turn: FakeTurn, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return callOwn(turn, ADVANCE, input);
}

/** A review that found nothing. */
export const CLEAN_REVIEW = { issuesFound: 0 };

/**
 * A turn of the main loop that signals the phase ready with `input`, ends, and
 * is followed by the prompt the plugin enters. Resolves to the model the
 * turn's request named.
 */
export async function signalTurn(host: FakeHost, input: Record<string, unknown>): Promise<string | null> {
  const turn = await host.turn(MAIN_LOOP);
  const { model } = await turn.step({ answer: "Working.", toolUses: [] });
  await ready(turn, input);
  await turn.end("Done.", "answer");
  await host.nextSubmitted();
  return model;
}

/**
 * The feature of `designDoc` goes from its design to implement: the reviews
 * of the design and of the plan find nothing, and the person lets it on.
 */
export async function flyToImplement(host: FakeHost, designDoc: string): Promise<void> {
  await host.skill("fy-design", designDoc);
  for (const signal of [NO_INPUT, CLEAN_REVIEW, NO_INPUT, CLEAN_REVIEW]) await signalTurn(host, signal);
}

/** A task's gate that found nothing to fix. */
const CLEAN_GATE = { verifierIssuesFixed: 0, reviewerIssuesFixed: 0 };

/** A test run that passed, as the shell tells it. */
const TESTS_PASSED = shellRan(0, "Tests  12 passed (12)");

/**
 * The implementation's only task, `task`, is started, gated once and done: the
 * feature goes on to verify. Resolves once the plugin entered the verify skill.
 */
export async function flyThroughTasks(host: FakeHost, task: string): Promise<void> {
  const turn = await host.turn(MAIN_LOOP);
  await advance(turn, { taskToActivate: task });
  await advance(turn, { taskToActivate: null });
  await advance(turn, { ...CLEAN_GATE, taskToActivate: null });
  await turn.end("Done.", "answer");
  await host.nextSubmitted();
}

/**
 * The feature goes from verify to its review: a test run that passes, and the
 * phase's signal. Resolves once the plugin entered the review skill.
 */
export async function flyThroughVerify(host: FakeHost): Promise<void> {
  const turn = await host.turn(MAIN_LOOP);
  await turn.call("Bash", { command: "npm test" }, TESTS_PASSED);
  await ready(turn, NO_INPUT);
  await turn.end("Done.", "answer");
  await host.nextSubmitted();
}

/**
 * The feature goes from its plan to its review: the plan's review finds
 * nothing, one task, a test run that passes. Resolves once the plugin entered
 * the review skill.
 */
export async function flyPlanToReview(host: FakeHost, task: string): Promise<void> {
  for (const signal of [NO_INPUT, CLEAN_REVIEW]) await signalTurn(host, signal);
  await flyThroughTasks(host, task);
  await flyThroughVerify(host);
}

/**
 * The feature of `designDoc` goes from its design to finish: one task, a test
 * run that passes, a review that finds nothing, and the person's `/fy-next`
 * after the hand-over. Resolves once the plugin entered the finish skill.
 */
export async function flyToFinish(host: FakeHost, designDoc: string, task: string): Promise<void> {
  await flyToImplement(host, designDoc);
  await flyThroughTasks(host, task);
  await flyThroughVerify(host);
  const turn = await host.turn(MAIN_LOOP);
  await ready(turn, CLEAN_REVIEW);
  await turn.end("Done.", "answer");
  await settle();
  await host.command("fy-next", "");
  await host.nextSubmitted();
}

/** The state the engine wrote of the feature `slug`. */
export function featureOf(session: PlayedSession, slug: string): FeatureState {
  const state = stateOf(session, slug);
  if (state === null) throw new Error(`the engine wrote no state of ${slug}`);
  return state;
}
