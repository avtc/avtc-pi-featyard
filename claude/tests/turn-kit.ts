// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A turn of the main loop as a suite plays it: the model's calls of the
 * plugin's two workflow tools, and the wait for what the plugin enters after
 * a turn.
 */

import type { FakeTurn, HostToolAnswer } from "avtc-claude-pi-bridge/testing";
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

/** The state the engine wrote of the feature `slug`. */
export function featureOf(session: PlayedSession, slug: string): FeatureState {
  const state = stateOf(session, slug);
  if (state === null) throw new Error(`the engine wrote no state of ${slug}`);
  return state;
}
