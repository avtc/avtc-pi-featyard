// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import * as fs from "node:fs";
import * as path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionEvent,
  ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFERRED_COMPACT_FOLLOWUP_MS } from "../../src/compaction/compact-handler.js";
import {
  _resetContinueFollowUp,
  consumeContinueFollowUp,
  hasContinueFollowUp,
} from "../../src/compaction/continue-followup.js";
import workflowMonitorExtension, { _getExpectedSkill, _resetFeatureState } from "../../src/index.js";
import {
  clearPostTurnFollowUp,
  hasPostTurnFollowUp,
  schedulePostTurnFollowUp,
} from "../../src/state/post-turn-dispatch.js";
import { setSetting, setTestSettings } from "../helpers/settings-test-helpers.js";
import {
  createFakePi,
  enableSubagentMode,
  fireAllHandlers,
  getSingleHandler,
  setupPiCtx,
  TUI_MODE,
  withTempCwd,
  writeFeatureStateFile,
} from "../helpers/workflow-monitor-test-helpers.js";

describe("session_compact skill injection", () => {
  beforeEach(() => {
    setTestSettings(null);
    delete globalThis.__piCtx;
    vi.useFakeTimers();
    withTempCwd();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
    enableSubagentMode();
  });

  afterEach(() => {
    delete globalThis.__piCtx;
    vi.useRealTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  test("injects skill message after compaction when execute phase is active", async () => {
    const slug = "test-checkpoint";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "implement",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: {
          doc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
          verifyLoopCount: 0,
          reviewActive: false,
          reviewLoopCount: 0,
        },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const sendMessageArgs: unknown[][] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, options: unknown) {
        ownMessageCalls.push(message.content);
        sendMessageArgs.push([message, options]);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    // Trigger session_start to load state
    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Trigger session_compact
    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
    expect(ownMessageCalls[0]).toContain("compacted");
    expect(sendMessageArgs[0]).toEqual([
      { customType: "featyard", content: ownMessageCalls[0], display: true },
      { deliverAs: "followUp", triggerTurn: true },
    ]);
  });

  test("does not inject when no workflow state", async () => {
    const fake = createFakePi();
    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
  });

  test("does not inject when phase is complete (not active)", async () => {
    const fake = createFakePi();
    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // No phases advanced — getExpectedSkill should return null
    expect(_getExpectedSkill()).toBeNull();

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
  });

  test("injects subagent role reminder when PI_SUBAGENT_CHILD_AGENT is set", async () => {
    process.env.PI_SUBAGENT_CHILD_AGENT = "test-subagent";

    const fake = createFakePi();
    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    // Subagent with no discoverable skills gets a role reminder
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toContain("test-subagent");
    expect(ownMessageCalls[0]).toContain("Context was compacted");
  });

  test("stored-message pattern: stored message replaces skill injection", async () => {
    const fake = createFakePi();
    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Advance to execute phase
    const onInput = getSingleHandler(fake.handlers, "input");
    onInput(
      { type: "input", text: "/skill:fy-implement" } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    // Set stored message instead of suppress flag
    globalThis.__piCompactFollowUp = {
      message: "Custom followUp from task-tracker",
    };

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    // Should inject skill + stored message
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
    expect(ownMessageCalls[0]).toContain("Custom followUp from task-tracker");

    // Stored message should be deleted
    expect(globalThis.__piCompactFollowUp).toBeUndefined();

    // Next compact without stored message should inject skill normally
    await onCompact(
      {
        compactionEntry: { id: "c2", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);
    expect(ownMessageCalls.length).toBe(2);
    expect(ownMessageCalls[1]).toMatch(/^<skill name="fy-implement"/);
    expect(ownMessageCalls[1]).not.toContain("Custom followUp");
  });

  test("skips injection when agent just finished (human's turn)", async () => {
    const slug = "test-checkpoint";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "implement",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: {
          doc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
          verifyLoopCount: 0,
          reviewActive: false,
          reviewLoopCount: 0,
        },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    // Load state
    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Fire agent_end — simulates LLM finishing its turn
    const onAgentEnd = getSingleHandler(fake.handlers, "agent_end");
    await onAgentEnd({} as unknown as ExtensionEvent, { hasUI: false } as unknown as ExtensionContext);

    // Now compact — should NOT inject because it's the human's turn; instead it stages for /fy:continue
    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
    // Staged for /fy:continue (not injected, not editor-pasted).
    expect(hasContinueFollowUp()).toBe(true);
  });

  test("injects after compaction when agent_start reset the flag (LLM's turn)", async () => {
    const slug = "test-checkpoint";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "implement",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: {
          doc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
          verifyLoopCount: 0,
          reviewActive: false,
          reviewLoopCount: 0,
        },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    // Load state
    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Fire agent_end then agent_start — simulates: LLM finished, then new LLM loop started
    const onAgentEnd = getSingleHandler(fake.handlers, "agent_end");
    await onAgentEnd({} as unknown as ExtensionEvent, { hasUI: false } as unknown as ExtensionContext);

    const onAgentStart = getSingleHandler(fake.handlers, "agent_start");
    await onAgentStart({} as unknown as ExtensionEvent, {} as unknown as ExtensionContext);

    // Now compact — should inject because agent_start reset the flag
    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
  });
});

describe("session_compact review skill injection", () => {
  function createReviewPhaseState(slug: string) {
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "review",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: true, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: {
          doc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
          verifyLoopCount: 0,
          reviewActive: false,
          reviewLoopCount: 0,
        },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );
  }

  beforeEach(() => {
    setTestSettings(null);
    delete globalThis.__piCtx;
    vi.useFakeTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  afterEach(() => {
    delete globalThis.__piCtx;
    vi.useRealTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  test("injects fy-review when featureReviewMode is comprehensive and maxFeatureReviewRounds is on", async () => {
    const slug = "test-review-compact";
    process.env.PI_FY_FEATURE = slug;

    const ownMessageCalls: string[] = [];
    const fake = createFakePi();
    createReviewPhaseState(slug);

    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);
    setSetting("featureReviewMode", "comprehensive");
    setSetting("maxFeatureReviewRounds", 3);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-review"/);
    expect(ownMessageCalls[0]).toContain("review");
  });

  test("injects fy-review when featureReviewMode is general and maxFeatureReviewRounds is on", async () => {
    const slug = "test-review-compact";
    process.env.PI_FY_FEATURE = slug;

    const ownMessageCalls: string[] = [];
    const fake = createFakePi();
    createReviewPhaseState(slug);

    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);
    setSetting("featureReviewMode", "general");
    setSetting("maxFeatureReviewRounds", 3);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-review"/);
  });

  test("injects no skill when maxFeatureReviewRounds is off (review skipped)", async () => {
    const slug = "test-review-compact";
    process.env.PI_FY_FEATURE = slug;

    const ownMessageCalls: string[] = [];
    const fake = createFakePi();
    createReviewPhaseState(slug);

    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);
    setSetting("featureReviewMode", "comprehensive");
    setSetting("maxFeatureReviewRounds", 0);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    // maxFeatureReviewRounds=off means review is skipped — no skill injected
    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
  });
});

describe("session_compact iteration skill injection", () => {
  beforeEach(() => {
    setTestSettings(null);
    delete globalThis.__piCtx;
    vi.useFakeTimers();
    withTempCwd();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  afterEach(() => {
    delete globalThis.__piCtx;
    vi.useRealTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  test("injects design-review with context during design review", async () => {
    const slug = "test-design-compact-iter";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: { currentPhase: "design", designDoc: null, planDoc: null },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: null, reviewActive: true, reviewLoopCount: 1 }, // design-review started
        plan: { doc: null, verifyLoopCount: 0, reviewActive: false, reviewLoopCount: 0 },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    const message = ownMessageCalls[0];
    expect(message).toMatch(/^<skill name="fy-design-review"/);
    expect(message).toContain(`**Feature:** \`${slug}\``);
    expect(message).toContain("**Review loop:** `0`");
    expect(message).toContain(
      ".featyard/reviews/test-design-compact-iter/test-design-compact-iter-design-known-issues.md",
    );
    expect(message).toContain("compacted");
    expect(message).not.toContain("{{PI_FY_");
  });

  test("injects plan-review with context during plan review", async () => {
    const slug = "test-plan-compact-iter";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "plan",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: null,
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: { doc: null, verifyLoopCount: 0, reviewActive: true, reviewLoopCount: 2 }, // plan-review in progress (1 iteration completed)
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    const message = ownMessageCalls[0];
    expect(message).toMatch(/^<skill name="fy-plan-review"/);
    expect(message).toContain(`**Feature:** \`${slug}\``);
    expect(message).toContain("**Review loop:** `1`");
    expect(message).toContain(".featyard/reviews/test-plan-compact-iter/test-plan-compact-iter-plan-known-issues.md");
    expect(message).toContain("compacted");
    expect(message).not.toContain("{{PI_FY_");
  });

  test("injects base skill when review loop count is 0 (no review active)", async () => {
    const slug = "test-design-no-review-compact";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: { currentPhase: "design", designDoc: null, planDoc: null },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: null, reviewActive: false, reviewLoopCount: 0 }, // no review active
        plan: { doc: null, verifyLoopCount: 0, reviewActive: false, reviewLoopCount: 0 },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(1);
    const message = ownMessageCalls[0];
    // Should inject designing (base skill), not design-review
    expect(message).toMatch(/^<skill name="fy-design"/);
    expect(message).toContain("compacted");
  });
});

describe("session_compact routing by reason (regression: manual user-initiated)", () => {
  function writeExecuteState(slug: string): void {
    fs.mkdirSync(path.join(".featyard", "feature-state"), { recursive: true });
    const statePath = path.join(".featyard", "feature-state", `${slug}.json`);
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        featureSlug: slug,
        executionMode: "checkpoint",
        git: { branch: null, baseCommitSha: null, worktreePath: null, baseBranch: null },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        workflow: {
          currentPhase: "implement",
          designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
          planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
        },
        tdd: { stage: "none", testFiles: [], sourceFiles: [], redAwaitingConfirmation: false },
        verification: { passed: false, waived: false },
        design: { doc: "docs/featyard/designs/2026-05-10-test-design.md", reviewActive: false, reviewLoopCount: 0 },
        plan: {
          doc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
          verifyLoopCount: 0,
          reviewActive: false,
          reviewLoopCount: 0,
        },
        implement: { tasks: [] },
        verify: { verifyLoopCount: 0 },
        review: { reviewLoopCount: 0, reviewHistory: [] },
        sessionFiles: [],
        featureId: null,
      }),
    );
  }

  beforeEach(() => {
    setTestSettings(null);
    delete globalThis.__piCtx;
    vi.useFakeTimers();
    withTempCwd();
    _resetFeatureState();
    _resetContinueFollowUp();
    clearPostTurnFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
    enableSubagentMode();
  });

  afterEach(() => {
    delete globalThis.__piCtx;
    vi.useRealTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    clearPostTurnFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  test("user-initiated manual compact (reason=manual, no triggers) stages for /fy:continue, NOT an own message", async () => {
    const slug = "test-manual-compact";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    writeExecuteState(slug);

    const ownMessageCalls: string[] = [];
    const editorText: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    // User-initiated manual compact: reason="manual", no storedFollowUp, no completedItemId.
    // agentJustFinished is false here (default), so without the reason guard this would inject.
    const compactCtx = {
      hasUI: true,
      ui: {
        setWidget: () => {},
        setEditorText: (t: string) => editorText.push(t),
        getEditorText: () => "",
        notify: () => {},
      } as unknown as ExtensionUIContext,
    } as unknown as ExtensionContext;
    setupPiCtx(compactCtx.ui as Parameters<typeof setupPiCtx>[0], TUI_MODE);
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "manual",
        willRetry: false,
      } as unknown as ExtensionEvent,
      compactCtx,
    );

    // Must NOT auto-inject (would start a blocking turn that hangs the user's steer)
    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
    // Stages for /fy:continue instead of routing to the editor (user is in control)
    expect(editorText.length).toBe(0);
    expect(hasContinueFollowUp()).toBe(true);
    expect(consumeContinueFollowUp()).toMatch(/^<skill name="fy-implement"/);
  });

  test("extension-triggered compact (reason=manual + storedFollowUp) still injects as an own message", async () => {
    const slug = "test-extension-compact";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    writeExecuteState(slug);

    const ownMessageCalls: string[] = [];
    const editorText: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Extension sets __piCompactFollowUp before calling ctx.compact() (review loop / inter-task compact)
    globalThis.__piCompactFollowUp = {
      skillName: "fy-implement",
      message: 'Context was reset between tasks — next task: "X".',
    };

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "manual",
        willRetry: false,
      } as unknown as ExtensionEvent,
      {
        hasUI: true,
        ui: {
          setWidget: () => {},
          setEditorText: (t: string) => editorText.push(t),
          getEditorText: () => "",
          notify: () => {},
        } as unknown as ExtensionUIContext,
      } as unknown as ExtensionContext,
    );

    // Extension-triggered compaction still auto-resumes via an own message
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
    expect(ownMessageCalls[0]).toContain('next task: "X"');
    expect(editorText.length).toBe(0);
    expect(globalThis.__piCompactFollowUp).toBeUndefined();
  });

  test("auto compact (reason=threshold) mid-turn injects as an own message", async () => {
    const slug = "test-auto-compact";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    writeExecuteState(slug);

    const ownMessageCalls: string[] = [];
    const editorText: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    // Auto compaction: reason=threshold. agentJustFinished is false (default) → injects.
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "threshold",
        willRetry: false,
      } as unknown as ExtensionEvent,
      {
        hasUI: true,
        ui: {
          setWidget: () => {},
          setEditorText: (t: string) => editorText.push(t),
          getEditorText: () => "",
          notify: () => {},
        } as unknown as ExtensionUIContext,
      } as unknown as ExtensionContext,
    );

    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
    expect(editorText.length).toBe(0);
  });

  test("follow-up inject is DEFERRED (not synchronous) so a concurrent user steer is delivered first", async () => {
    // Regression guard for the user-steer-during-compaction hang: the inject must NOT fire inline
    // in the session_compact handler (that would race flushCompactionQueue's steer prompt and hang
    // it). It must fire only after the defer window, by which point a steer prompt would already be
    // streaming and an own message enqueues as a followUp instead of starting a competing turn.
    const slug = "test-deferred-inject";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    writeExecuteState(slug);

    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "threshold",
        willRetry: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );

    // Immediately after the handler resolves: inject MUST NOT have fired yet (deferred).
    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);

    // After the defer window: inject fires.
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
  });

  test("pi auto-compaction with a staged post-turn followUp supersedes it: injects (not editor) + clears the slot", async () => {
    // Regression guard for the redundant-editor-paste bug: when pi's own auto-compaction fires
    // in _handlePostAgentRun (after agent_end → agentJustFinished=TRUE) while a phase-transition
    // followUp is staged, the compaction must (a) clear the staged followUp so the agent_settled
    // drain does not deliver a SECOND copy, and (b) inject its own skill+framing (not route to
    // editor) so the workflow continues. Without the fix, agentJustFinished=TRUE routed to editor
    // AND the drain sent the followUp → same transition in both editor and a running turn.
    const slug = "test-auto-compact-supersedes-staged";
    process.env.PI_FY_FEATURE = slug;

    const fake = createFakePi();
    writeExecuteState(slug);

    const ownMessageCalls: string[] = [];
    const editorText: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };

    workflowMonitorExtension(piApi as unknown as ExtensionAPI);

    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );

    // Fire agent_end — simulates the agent ending its turn (sets agentJustFinished=TRUE).
    const onAgentEnd = getSingleHandler(fake.handlers, "agent_end");
    await onAgentEnd({} as unknown as ExtensionEvent, { hasUI: false } as unknown as ExtensionContext);

    // A phase-transition followUp is staged (as phase_ready would do at agent_settled boundary).
    schedulePostTurnFollowUp('<skill name="fy-implement"/> staged transition');
    expect(hasPostTurnFollowUp()).toBe(true);

    // pi's own auto-compaction fires now (reason=threshold), with agentJustFinished=TRUE.
    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "threshold",
        willRetry: false,
      } as unknown as ExtensionEvent,
      {
        hasUI: true,
        ui: {
          setWidget: () => {},
          setEditorText: (t: string) => editorText.push(t),
          getEditorText: () => "",
          notify: () => {},
        } as unknown as ExtensionUIContext,
      } as unknown as ExtensionContext,
    );

    // The staged followUp must be cleared — the agent_settled drain would otherwise duplicate.
    expect(hasPostTurnFollowUp()).toBe(false);
    // Must NOT route to editor (that was the redundant paste).
    expect(editorText.length).toBe(0);

    // After the defer window: the compaction's own skill+framing is injected (workflow continues).
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toMatch(/^<skill name="fy-implement"/);
  });
});

describe("session_compact skill-less phase (uat)", () => {
  beforeEach(() => {
    setTestSettings(null);
    delete globalThis.__piCtx;
    vi.useFakeTimers();
    withTempCwd();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
    enableSubagentMode();
  });

  afterEach(() => {
    delete globalThis.__piCtx;
    vi.useRealTimers();
    _resetFeatureState();
    _resetContinueFollowUp();
    delete process.env.PI_SUBAGENT_CHILD_AGENT;
    delete process.env.PI_FY_FEATURE;
  });

  function createUatPhaseState(slug: string) {
    writeFeatureStateFile(slug, {
      workflow: {
        currentPhase: "uat",
        designDoc: "docs/featyard/designs/2026-05-10-test-design.md",
        planDoc: ".featyard/task-plans/2026-05-10-test-task-plan.md",
      },
    });
  }

  /** UAT feature + captured own-message calls. createFakePi first: it switches the temp cwd. */
  function setupUatSession(slug: string) {
    const fake = createFakePi();
    createUatPhaseState(slug);
    const ownMessageCalls: string[] = [];
    const piApi = {
      ...fake.api,
      sendMessage(message: { content: string }, _options: unknown) {
        ownMessageCalls.push(message.content);
      },
    };
    workflowMonitorExtension(piApi as unknown as ExtensionAPI);
    return { fake, ownMessageCalls };
  }

  async function startSession(fake: Awaited<ReturnType<typeof createFakePi>>) {
    await fireAllHandlers(
      fake.handlers,
      "session_start",
      { source: "user", hasUI: false },
      { hasUI: false, sessionManager: { getBranch: () => [] }, ui: { setWidget: () => {} } },
    );
  }

  test("auto compaction resumes with framing only — no skill block", async () => {
    const { fake, ownMessageCalls } = setupUatSession("test-uat-auto-compact");
    await startSession(fake);

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "threshold",
        willRetry: false,
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    // UAT has no phase skill: the resume steer is the framing line alone.
    expect(ownMessageCalls.length).toBe(1);
    expect(ownMessageCalls[0]).toContain("Context was compacted. Reminder of planned work: you are in uat phase");
    expect(ownMessageCalls[0]).not.toContain("<skill");
  });

  test("user-initiated manual compaction stays silent (nothing staged, nothing injected)", async () => {
    const { fake, ownMessageCalls } = setupUatSession("test-uat-manual-compact");
    await startSession(fake);

    const onCompact = getSingleHandler(fake.handlers, "session_compact");
    await onCompact(
      {
        compactionEntry: { id: "c1", type: "compaction" } as unknown as unknown,
        fromExtension: false,
        reason: "manual",
      } as unknown as ExtensionEvent,
      { hasUI: false } as unknown as ExtensionContext,
    );
    vi.advanceTimersByTime(DEFERRED_COMPACT_FOLLOWUP_MS);

    expect(ownMessageCalls.length).toBe(0);
    expect(fake.sentMessages.length).toBe(0);
    expect(hasContinueFollowUp()).toBe(false);
  });
});
