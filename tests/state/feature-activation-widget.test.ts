// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PiWorkflowMonitorBridge } from "../../src/shared/types.js";
import {
  activateWorkflowForFeature,
  NO_MODEL_OVERRIDE,
  resumeWorkflowForFeature,
} from "../../src/state/feature-management.js";
import { createFeatureState, saveFeatureState } from "../../src/state/feature-state.js";
import { withTempCwd } from "../helpers/workflow-monitor-test-helpers.js";

const SLUG = "2026-06-07-taken-over";
const NO_CTX = null;

/** A handler that keeps what it is given, and tells the order of its calls with the widget's. */
function sessionOf(calls: string[]) {
  let phase: string | null = null;
  return {
    setActiveFeatureState: vi.fn((state: { workflow: { currentPhase: string | null } }) => {
      phase = state.workflow.currentPhase;
      calls.push("state");
    }),
    setCurrentPhase: vi.fn((next: string) => {
      phase = next;
      calls.push(`phase ${next}`);
    }),
    getWorkflowState: vi.fn(() => ({ currentPhase: phase })),
    getActiveFeatureSlug: vi.fn(() => SLUG),
  };
}

describe("a feature the auto-agent takes up is drawn at once", () => {
  let calls: string[];

  beforeEach(() => {
    withTempCwd();
    calls = [];
    const state = createFeatureState(SLUG, `docs/featyard/designs/${SLUG}-design.md`);
    state.workflow.currentPhase = "plan";
    saveFeatureState(state, null);
    globalThis.__piWorkflowMonitor = {
      handler: sessionOf(calls),
      requestWidgetUpdate: () => calls.push("widget"),
    } as unknown as PiWorkflowMonitorBridge;
  });

  afterEach(() => {
    delete globalThis.__piWorkflowMonitor;
  });

  test("a feature activated in a phase: the widget is redrawn after the phase is set", async () => {
    await activateWorkflowForFeature(SLUG, "design", NO_CTX, NO_MODEL_OVERRIDE);

    expect(calls).toEqual(["state", "phase design", "widget"]);
  });

  test("a feature gone on with: the widget is redrawn after its state is taken", async () => {
    await resumeWorkflowForFeature(SLUG, NO_CTX, NO_MODEL_OVERRIDE);

    expect(calls).toEqual(["state", "widget"]);
  });
});
