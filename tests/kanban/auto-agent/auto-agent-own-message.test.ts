// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type ActivateFeatureDeps, activateFeature } from "../../../src/kanban/auto-agent/auto-agent-lifecycle.js";
import type { AutoAgentStateMachine } from "../../../src/kanban/auto-agent/auto-agent-state-machine.js";
import type { Feature } from "../../../src/kanban/data/kanban-types.js";
import { setTestSettings } from "../../helpers/settings-test-helpers.js";
import { cleanupAfterTest, withTempCwd, writeFeatureStateFile } from "../../helpers/workflow-monitor-test-helpers.js";

const SLUG = "own-message-feature";

function makeFeature(lane: Feature["lane"]): Feature {
  return {
    id: 1,
    slug: SLUG,
    project_id: 1,
    lane,
    priority: 0,
    title: "Own message feature",
    description: null,
    design_doc: null,
    plan_doc: null,
    state_file: "state.json",
    assigned_session: null,
    overlay_status: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function makeDeps(lane: Feature["lane"]): ActivateFeatureDeps {
  const sm = {
    startHeartbeat: vi.fn(),
    startWaitTimeoutForFeature: vi.fn(),
    getCurrentFeatureLane: () => lane,
    sessionId: "s1",
  } as unknown as AutoAgentStateMachine;
  const database = {
    cleanupExpiredLocks: () => 0,
    getFeature: () => ({ state_file: "state.json" }),
    updateFeature: vi.fn(),
  };
  return {
    database,
    sm,
    getTools: vi.fn(),
    activateWorkflowForFeature: vi.fn().mockResolvedValue(undefined),
    resumeWorkflowForFeature: vi.fn().mockResolvedValue(null),
    setWorkflowInitiatedNewSession: vi.fn(),
  } as unknown as ActivateFeatureDeps;
}

function makeSender() {
  return { sendMessage: vi.fn(), sendUserMessage: vi.fn() };
}

describe("auto-agent own messages", () => {
  beforeEach(() => {
    setTestSettings(null);
    withTempCwd();
    delete process.env.PI_FY_FEATURE;
    globalThis.__piCtx = undefined;
  });

  afterEach(() => {
    globalThis.__piCtx = undefined;
    cleanupAfterTest();
  });

  test("without a session, the skill of an entry-lane feature is sent as an own followUp message", async () => {
    const sender = makeSender();
    await activateFeature(
      { feature: makeFeature("design"), skill: "fy-design", kanbanFeatureId: 1 },
      sender,
      makeDeps("design"),
    );

    expect(sender.sendMessage).toHaveBeenCalledTimes(1);
    expect(sender.sendMessage).toHaveBeenCalledWith(
      { customType: "featyard", content: expect.stringContaining('<skill name="fy-design"'), display: true },
      { deliverAs: "followUp", triggerTurn: true },
    );
    expect(sender.sendUserMessage).not.toHaveBeenCalled();
  });

  test("without a session, a mid-workflow feature gets the continuation as an own followUp message", async () => {
    const sender = makeSender();
    await activateFeature(
      { feature: makeFeature("in-progress"), skill: "fy-implement", kanbanFeatureId: 1 },
      sender,
      makeDeps("in-progress"),
    );

    expect(sender.sendMessage).toHaveBeenCalledTimes(1);
    expect(sender.sendMessage).toHaveBeenCalledWith(
      {
        customType: "featyard",
        content: "Continuing work on feature: Own message feature. Pick up where you left off.",
        display: true,
      },
      { deliverAs: "followUp", triggerTurn: true },
    );
    expect(sender.sendUserMessage).not.toHaveBeenCalled();
  });

  test("in a resumed session the message goes through the context of the new session", async () => {
    const sessionFile = path.join(process.cwd(), "session-1.jsonl");
    fs.writeFileSync(sessionFile, "");
    writeFeatureStateFile(SLUG, { sessionFiles: [sessionFile] });

    const newCtx = { sendMessage: vi.fn(), sendUserMessage: vi.fn(), sessionManager: { getSessionFile: () => null } };
    const switchSession = vi.fn(async (_file: string, opts: { withSession: (ctx: unknown) => Promise<void> }) => {
      await opts.withSession(newCtx);
      return { cancelled: false };
    });
    globalThis.__piCtx = {
      switchSession,
      newSession: undefined,
      sessionManager: { getSessionFile: () => null },
      refresh: vi.fn(),
    } as unknown as typeof globalThis.__piCtx;

    const stale = makeSender();
    await activateFeature(
      { feature: makeFeature("design"), skill: "fy-design", kanbanFeatureId: 1 },
      stale,
      makeDeps("design"),
    );

    expect(switchSession).toHaveBeenCalledTimes(1);
    expect(newCtx.sendMessage).toHaveBeenCalledTimes(1);
    expect(newCtx.sendMessage).toHaveBeenCalledWith(
      { customType: "featyard", content: expect.stringContaining('<skill name="fy-design"'), display: true },
      { deliverAs: "followUp", triggerTurn: true },
    );
    expect(newCtx.sendUserMessage).not.toHaveBeenCalled();
    expect(stale.sendMessage).not.toHaveBeenCalled();
    expect(stale.sendUserMessage).not.toHaveBeenCalled();
  });
});
