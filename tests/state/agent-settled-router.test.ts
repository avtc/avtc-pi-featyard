// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Router-level tests for the agent_settled → onAgentSettled delegation.
 *
 * pi 1.1.0 added `aborted` to AgentSettledEvent (1.0.0 events carry no such
 * field). The router must skip the post-turn drain for aborted runs — a user Esc
 * must not resurrect the turn via a staged followUp, and ctx.compact()'s
 * operational abort must not race the compaction handler's own re-injection.
 * The staged slot itself is kept (drained on the next non-aborted settle).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, test, vi } from "vitest";
import { registerAgentSettled } from "../../src/events/agent/agent-settled.js";
import type { IAgentLifecycle } from "../../src/shared/workflow-types.js";

type SettledHandler = (event: { aborted?: boolean }) => Promise<void>;

/** Fake pi capturing the agent_settled handler. */
function makeFakePi(): { pi: ExtensionAPI; fire: (event: { aborted?: boolean }) => Promise<void> } {
  let handler: SettledHandler | undefined;
  const pi = {
    on(event: string, h: SettledHandler) {
      if (event === "agent_settled") handler = h;
    },
  } as unknown as ExtensionAPI;
  return { pi, fire: (event) => (handler ?? (async () => {}))(event) };
}

function makeLifecycle(): { lifecycle: IAgentLifecycle; onAgentSettled: ReturnType<typeof vi.fn> } {
  const onAgentSettled = vi.fn().mockResolvedValue(undefined);
  return { lifecycle: { onAgentSettled } as unknown as IAgentLifecycle, onAgentSettled };
}

describe("registerAgentSettled — aborted guard (pi >= 1.1.0)", () => {
  test("aborted=true (user Esc / ctx.compact abort) → onAgentSettled NOT called", async () => {
    const { pi, fire } = makeFakePi();
    const { lifecycle, onAgentSettled } = makeLifecycle();
    registerAgentSettled(pi, lifecycle);
    await fire({ aborted: true });
    expect(onAgentSettled).not.toHaveBeenCalled();
  });

  test("aborted=false (normal settle) → onAgentSettled called", async () => {
    const { pi, fire } = makeFakePi();
    const { lifecycle, onAgentSettled } = makeLifecycle();
    registerAgentSettled(pi, lifecycle);
    await fire({ aborted: false });
    expect(onAgentSettled).toHaveBeenCalledTimes(1);
  });

  test("missing aborted field (pi 1.0.0 event shape) → onAgentSettled called (back-compat)", async () => {
    const { pi, fire } = makeFakePi();
    const { lifecycle, onAgentSettled } = makeLifecycle();
    registerAgentSettled(pi, lifecycle);
    await fire({});
    expect(onAgentSettled).toHaveBeenCalledTimes(1);
  });
});
