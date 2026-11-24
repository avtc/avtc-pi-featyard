// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A session of the plugin for a spec. `claude plugin test` loads the plugin's
 * real hooks module into Claude Code's own loader, where no Node runs: the
 * engine is played, so a spec says what it registers and answers.
 */

import type { On } from "claude-code";
import { type Engine, type MockClock, mock } from "claude-code/testing";
import { type PlayedEngine, playEngine } from "../node_modules/avtc-claude-pi-bridge/dist/plugin-test/index.js";
import { REGISTERED } from "./registered.js";

export const PLUGIN = "featyard";
export const SURFACES = ["terminal", "desktop", "vscode", "mobile"] as const;
export const WITH_NODE = true;
export const NO_NODE = false;
/** What the person reads on a machine without a Node that runs the engine. */
export const NO_NODE_NOTICE = "⚠ featyard unavailable — Node ≥ 22.19 not found";
/** The engine's answer to a call it has nothing to say to. */
export const NOTHING_SAID = { done: { result: null, effects: [] } };

export interface Session {
  engine: PlayedEngine;
  clock: MockClock;
}

/** A session whose process started; `hasNode` false is a machine without Node. */
export async function started($: Engine, on: On, hasNode: boolean): Promise<Session> {
  const clock = mock.clock(on);
  const engine = playEngine(on, { plugin: PLUGIN, registered: REGISTERED, hasNode });
  await $.session.start({ cwd: "/work", surface: "terminal", isInteractive: true });
  await $.classic.SessionStart({ source: "startup" });
  await clock.settle();
  return { engine, clock };
}

/** What the plugin asked of the host under the event `event`, in order. */
export function asked(engine: PlayedEngine, event: string): unknown[] {
  return engine.host.done.filter((one) => one.event === event).map((one) => one.e);
}
