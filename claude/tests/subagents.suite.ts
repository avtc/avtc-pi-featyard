// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The plugin's agents: the types the host gets, what a dispatch of one goes
 * on with, and what the plugin does in an agent's own conversation.
 *
 * The host runs the agents. Each of the plugin's agents is two agent types
 * there: the role type the model names, and a hidden twin for a dispatch
 * whose role instructions are not the registered ones. The instructions an
 * agent reads are compared with the extension's own render of its file for
 * the state the engine wrote.
 */

import path from "node:path";
import { type FakeHost, type PromptSource, shellRan, spawnOf, TYPED } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { expectedAgent, NO_FEATURE, NO_TASK } from "./render-kit.js";
import {
  bandOf,
  bandWhen,
  closeSessions,
  commitRepo,
  type PlayedSession,
  startSession,
  startWith,
  stateOf,
  writeSettings,
} from "./session-kit.js";
import {
  ADVANCE,
  advance,
  callOwn,
  featureOf,
  flyToImplement,
  MAIN_LOOP,
  NO_INPUT,
  PHASE_READY,
  ready,
  settle,
  signalTurn,
} from "./turn-kit.js";

const SLUG = "2026-01-05-agents-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;
const OTHER_SLUG = "2026-01-06-another-feature";

const FEATYARD = "avtc-pi-featyard";
const TODO = "avtc-pi-todo";
const INTERACTIVE = {};

/** The plugin's agents, as the host lists them. */
const AGENTS = [
  "fy-design-reviewer",
  "fy-feature-verifier",
  "fy-general-reviewer",
  "fy-guidelines-reviewer",
  "fy-implementer",
  "fy-performance-reviewer",
  "fy-plan-reviewer",
  "fy-plan-verifier",
  "fy-quality-reviewer",
  "fy-requirements-reviewer",
  "fy-researcher",
  "fy-security-reviewer",
  "fy-task-verifier",
  "fy-testing-reviewer",
];
/** The ones that dispatch agents of their own. */
const DISPATCHERS = ["fy-design-reviewer", "fy-implementer", "fy-plan-reviewer", "fy-researcher"];
/** The one that preloads a skill. */
const RESEARCHER = "fy-researcher";

const TWIN = "--dispatch";
const TWIN_DESCRIPTION = "Internal featyard dispatch type — do not select directly.";
const TWIN_PROMPT =
  "Your role instructions are the <agent-instructions> block at the start of your task. Follow them exactly.";

/** The host's shell tools: PowerShell beside Bash on Windows. */
const SHELLS = process.platform === "win32" ? ["Bash", "PowerShell"] : ["Bash"];
const OWN_TOOLS = ["Read", ...SHELLS, "Glob", "Grep", "Write", "Edit"];
/** The todo extension's tools: every agent gets them after its own. */
const TODO_TOOLS = ["todo_init", "todo_add", "todo_move", "todo_list", "todo_complete"].map(
  (tool) => `mcp__featyard__${tool}`,
);

const FIRST_TASK = "1 The reader";
const LAST_TASK = "2 The writer";
const CLEAN = { verifierIssuesFixed: 0, reviewerIssuesFixed: 0 };

/** The host's word for a background agent's report: it is not typed by the person. */
const HAND_BACK: PromptSource = { kind: "task-notification", name: null };
/** A spawn the host makes for no agent it listed. */
const NOT_SPAWNED = "agent-of-nobody";

const POLICY_REFUSAL: Record<string, string> = {
  [PHASE_READY]: `Tool '${PHASE_READY}' is restricted by the subagent tool policy.`,
  [ADVANCE]: `Tool '${ADVANCE}' is restricted by the subagent tool policy.`,
};
const OWN_REFUSAL: Record<string, string> = {
  [PHASE_READY]: "phase_ready is not available in subagent sessions.",
  [ADVANCE]: "task_ready_advance is not available in subagent sessions.",
};

/** The prompt the host has the role type `name` registered with. */
function promptOf(host: FakeHost, name: string): string {
  return host.agentType(name)?.prompt ?? "";
}

function toolsOf(host: FakeHost, name: string): string[] {
  return host.agentType(name)?.tools ?? [];
}

/** The todo extension names its tools at the session's start: the agents get them a moment after. */
async function staffed(session: PlayedSession): Promise<PlayedSession> {
  await session.host.until("the agents' todo tools", () =>
    toolsOf(session.host, RESEARCHER).includes(TODO_TOOLS[0] ?? ""),
  );
  return session;
}

/** A task with the role instructions before it, as a dispatch to a twin or a fork carries them. */
function instructed(agent: string, instructions: string, task: string): string {
  return `<agent-instructions name="${agent}">\n${instructions}\n</agent-instructions>\n\n${task}`;
}

/** What a spawn that the plugin left alone goes on with. */
function untouched(subagentType: string, prompt: string): Record<string, unknown> {
  return { agentId: expect.any(String), subagentType, prompt, model: null, isBackground: false };
}

/** A feature in implement, in a turn of the main loop that started its first task. */
async function firstTaskStarted(session: PlayedSession): Promise<Awaited<ReturnType<FakeHost["turn"]>>> {
  await session.host.skill("fy-implement", PLAN_DOC);
  const turn = await session.host.turn(MAIN_LOOP);
  expect(await advance(turn, { taskToActivate: FIRST_TASK })).toEqual({ result: `Current task: "${FIRST_TASK}".` });
  return turn;
}

describe("the agents the plugin gives the host", () => {
  afterEach(closeSessions);

  it("are fourteen role types and their hidden twins, with the host's names of their tools", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    expect([...new Set(host.agents.map((agent) => agent.name))].sort()).toEqual(
      [...AGENTS, ...AGENTS.map((name) => `${name}${TWIN}`)].sort(),
    );

    for (const name of AGENTS) {
      const tools = [...OWN_TOOLS, ...(DISPATCHERS.includes(name) ? ["Agent"] : []), ...TODO_TOOLS];
      expect(toolsOf(host, name), name).toEqual(tools);
      expect(host.agentType(`${name}${TWIN}`), name).toEqual({
        name: `${name}${TWIN}`,
        description: TWIN_DESCRIPTION,
        prompt: TWIN_PROMPT,
        tools,
      });
      // The model is offered the role type, never the twin.
      expect(await host.offer(`featyard:${name}`, MAIN_LOOP), name).toBe(true);
      expect(await host.offer(`featyard:${name}${TWIN}`, MAIN_LOOP), name).toBe(false);

      // The role's prompt is the extension's render of the agent's file for a session without a feature.
      const body = await expectedAgent(session, NO_FEATURE, name, NO_TASK, false);
      if (name === RESEARCHER) {
        expect(promptOf(host, name).startsWith(`${body}\n\n<skill name="fy-research">\n# Research\n`), name).toBe(true);
        expect(promptOf(host, name).endsWith("\n</skill>"), name).toBe(true);
      } else expect(promptOf(host, name), name).toBe(body);
      expect(promptOf(host, name), name).not.toContain("{{PI_FY_");
    }
    expect(host.agentType("fy-implementer")?.description).toBe(
      "Implement planned tasks test-first and commit tested state.",
    );
    // The host's own agents are none of the plugin's to hide.
    expect(await host.offer("general-purpose", MAIN_LOOP)).toBe(true);
    expect(host.toasts).toEqual([]);
  }, 60_000);

  it("follow the feature's state: the host hears of the prompts that changed, and of no twin", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const before = host.agents.length;
    await host.skill("fy-design", DESIGN_DOC);
    await signalTurn(host, NO_INPUT);

    const reviewer = await expectedAgent(session, SLUG, "fy-design-reviewer", NO_TASK, false);
    expect(reviewer).toContain(`**Design doc:** \`${DESIGN_DOC}\``);
    await host.until("the reviewer's prompt for the feature", () => promptOf(host, "fy-design-reviewer") === reviewer);

    const told = host.agents.slice(before);
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((agent) => agent.name.endsWith(TWIN))).toEqual([]);
    expect(toolsOf(host, "fy-design-reviewer")).toEqual([...OWN_TOOLS, "Agent", ...TODO_TOOLS]);
  }, 60_000);
});

describe("a dispatch of one of the plugin's agents", () => {
  afterEach(closeSessions);

  it("goes on as it came while the role's prompt is the registered one", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);

    const task = "Research how the reader parses headers.";
    expect(await host.spawn(spawnOf("featyard:fy-researcher", task))).toEqual(
      untouched("featyard:fy-researcher", task),
    );
    await turn.end("Done.", "answer");
  }, 60_000);

  it("whose instructions the turn changed goes to the twin, with the one body before its task", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const turn = await firstTaskStarted(session);
    const verify = "Verify task 1.";
    const review = "Review task 1.";

    // The gate's first round: the reports are numbered by it.
    expect((await advance(turn, { taskToActivate: LAST_TASK })).result).toBe("End your turn, wait for instructions.");
    const verifierBody = await expectedAgent(session, SLUG, "fy-task-verifier", verify, false);
    expect(verifierBody).toContain(`- **Task:** ${FIRST_TASK}`);
    expect(verifierBody).toContain(`${SLUG}-task-1-the-reader-fy-task-verifier-1.md`);
    const verifier = await host.spawn(spawnOf("featyard:fy-task-verifier", verify));
    expect(verifier).toEqual(
      untouched(`featyard:fy-task-verifier${TWIN}`, instructed("fy-task-verifier", verifierBody, verify)),
    );
    expect(verifier.prompt.match(/<agent-instructions /g)).toHaveLength(1);
    expect(verifier.prompt).not.toContain("{{PI_FY_");

    const firstRound = await expectedAgent(session, SLUG, "fy-general-reviewer", review, false);
    expect(firstRound).toContain(`${SLUG}-task-1-the-reader-fy-general-reviewer-1.md`);
    expect(await host.spawn(spawnOf("featyard:fy-general-reviewer", review))).toEqual(
      untouched(`featyard:fy-general-reviewer${TWIN}`, instructed("fy-general-reviewer", firstRound, review)),
    );

    // The second round, in the same turn: the reviewer's report is the round's.
    await advance(turn, { verifierIssuesFixed: 0, reviewerIssuesFixed: 2, taskToActivate: LAST_TASK });
    const secondRound = await expectedAgent(session, SLUG, "fy-general-reviewer", review, false);
    expect(secondRound).toContain(`${SLUG}-task-1-the-reader-fy-general-reviewer-2.md`);
    expect(await host.spawn(spawnOf("featyard:fy-general-reviewer", review))).toEqual(
      untouched(`featyard:fy-general-reviewer${TWIN}`, instructed("fy-general-reviewer", secondRound, review)),
    );

    // After the turn the role types have the state's prompts, and the same dispatch goes on as it came.
    await turn.end("Waiting for the reviewer.", "answer");
    await host.until(
      "the reviewer's prompt for the round",
      () => promptOf(host, "fy-general-reviewer") === secondRound,
    );
    const next = await host.turn(MAIN_LOOP);
    expect(await host.spawn(spawnOf("featyard:fy-general-reviewer", review))).toEqual(
      untouched("featyard:fy-general-reviewer", review),
    );
    // A dispatch that names the twin itself gets the instructions all the same.
    expect(await host.spawn(spawnOf(`featyard:fy-general-reviewer${TWIN}`, review))).toEqual(
      untouched(`featyard:fy-general-reviewer${TWIN}`, instructed("fy-general-reviewer", secondRound, review)),
    );
    await next.end("Done.", "answer");
  }, 60_000);

  it("as a fork is told by the review skill, and carries the role's instructions for a fork", async () => {
    const session = await startWith(INTERACTIVE, (opened) =>
      writeSettings(opened, FEATYARD, { planReviewMode: "parallel-subagents", planReviewSubagentsMode: "fork" }),
    );
    const { host } = await staffed(session);
    await host.skill("fy-design", DESIGN_DOC);
    let turn = await host.turn(MAIN_LOOP);
    await ready(turn, NO_INPUT);
    await turn.end("Done.", "answer");

    // The review skill spells the fork: the host's fork type, and the role at the head of the prompt.
    const skill = await host.nextSubmitted();
    const told =
      /Agent\(\{ subagent_type: 'fork', description: '[^']*', prompt: '(\[featyard:fy-design-reviewer\] ([^']*))' \}\)/.exec(
        skill,
      );
    const prompt = told?.[1] ?? "";
    const task = told?.[2] ?? "";
    expect(task).not.toBe("");
    expect(skill).not.toContain("subagent_type: 'featyard:fy-design-reviewer'");

    turn = await host.turn(MAIN_LOOP);
    const body = await expectedAgent(session, SLUG, "fy-design-reviewer", task, true);
    expect(body).toContain("- Decisions discussed but not captured in the final document");
    expect(await host.spawn({ ...spawnOf("fork", prompt), isFork: true })).toEqual(
      untouched("fork", instructed("fy-design-reviewer", body, task)),
    );
    // A fork that names none of the plugin's agents is the host's own business.
    expect(await host.spawn({ ...spawnOf("fork", "Look at the diff."), isFork: true })).toEqual(
      untouched("fork", "Look at the diff."),
    );
    await turn.end("Done.", "answer");
  }, 60_000);

  it("without a feature has a topic of its task in its report's name", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const task = "Check the security of the token reader.";

    const body = await expectedAgent(session, NO_FEATURE, "fy-general-reviewer", task, false);
    expect(body).toMatch(/\.featyard\/reviews\/[\d-]+\/[\d-]+-security-fy-general-reviewer-1\.md/);
    expect(await host.spawn(spawnOf("featyard:fy-general-reviewer", task))).toEqual(
      untouched(`featyard:fy-general-reviewer${TWIN}`, instructed("fy-general-reviewer", body, task)),
    );
    // The host's model was asked for the topic; it named none, so the task's own word is the topic.
    expect(host.completions).toHaveLength(1);
  }, 60_000);

  it("by the bare name gets the plugin's name; an agent of the host keeps its own", async () => {
    const { host } = await staffed(await startSession(INTERACTIVE));
    const turn = await host.turn(MAIN_LOOP);
    const dispatch = { prompt: "Research the reader.", description: "The reader" };
    const started = { result: "started" };

    expect((await turn.call("Agent", { ...dispatch, subagent_type: "fy-researcher" }, started)).ran).toEqual({
      ...dispatch,
      subagent_type: "featyard:fy-researcher",
    });
    for (const named of ["featyard:fy-researcher", "general-purpose", "fy-nobody"]) {
      const call = { ...dispatch, subagent_type: named };
      expect((await turn.call("Agent", call, started)).ran, named).toEqual(call);
    }
    await turn.end("Done.", "answer");
  }, 60_000);
});

describe("agents that run while the turn ends", () => {
  afterEach(closeSessions);

  it("the plugin's agents are waited for, the host's own are left as they were dispatched", async () => {
    const { host } = await staffed(await startSession(INTERACTIVE));
    const turn = await host.turn(MAIN_LOOP);

    const own = await host.spawn({ ...spawnOf("featyard:fy-researcher", "Research."), isBackground: true });
    expect(own.isBackground).toBe(false);
    const hosts = await host.spawn({ ...spawnOf("general-purpose", "Look around."), isBackground: true });
    expect(hosts).toEqual({ ...untouched("general-purpose", "Look around."), isBackground: true });
    await turn.end("Done.", "answer");
  }, 60_000);

  it("each report starts a turn and is no word of the person's, and the work goes on from it", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const turn = await firstTaskStarted(session);
    await advance(turn, { taskToActivate: LAST_TASK });
    const verifier = await host.spawn(spawnOf("featyard:fy-task-verifier", "Verify task 1."));
    const reviewer = await host.spawn(spawnOf("featyard:fy-general-reviewer", "Review task 1."));

    // The host ran the agents in the background all the same: the turn ends while they run.
    await turn.end("Waiting for the agents.", "answer");
    await settle();
    expect(host.submits).toEqual([]);
    const band = await bandOf(session);

    // A report is not typed by the person: what would start a feature when typed is left as it is.
    const report = `/skill:fy-design .featyard/designs/${OTHER_SLUG}-design.md`;
    host.agentEnded(verifier.agentId);
    expect(await host.prompt(report, HAND_BACK)).toEqual({ drop: null, text: report, context: [] });
    let back = await host.turn(MAIN_LOOP);
    expect(await back.step({ answer: "One more to wait for.", toolUses: [] })).toMatchObject({ isSent: true });
    await back.end("One more to wait for.", "answer");
    await settle();
    expect(stateOf(session, OTHER_SLUG)).toBeNull();
    expect(await bandWhen(session, band)).toEqual(band);
    expect(host.submits).toEqual([]);

    // The last report: the model signals the task clean, and the next task is the current one.
    host.agentEnded(reviewer.agentId);
    expect((await host.prompt("The reviewer found nothing.", HAND_BACK)).drop).toBeNull();
    back = await host.turn(MAIN_LOOP);
    expect(await advance(back, { ...CLEAN, taskToActivate: LAST_TASK })).toEqual({
      result: `Current task: "${LAST_TASK}", do not end your turn, work on it.`,
    });
    await back.end("Working.", "answer");
    expect(featureOf(session, SLUG).implement.currentTask).toBe(LAST_TASK);

    // The same words typed by the person are the skill.
    const typing = await startSession(INTERACTIVE);
    const typed = await typing.host.prompt(report, TYPED);
    expect(typed.text.startsWith('<skill name="fy-design" ')).toBe(true);
    expect(stateOf(typing, OTHER_SLUG)?.workflow.currentPhase).toBe("design");
  }, 90_000);
});

describe("an agent's own conversation", () => {
  afterEach(closeSessions);

  it("is its agent's, also when two agents start at once and act before the plugin knows them", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const turn = await firstTaskStarted(session);
    await advance(turn, { taskToActivate: LAST_TASK });

    const refused: Record<string, unknown> = {};
    const acting = async (agentId: string): Promise<void> => {
      refused[agentId] = await callOwn(await host.turn(agentId), PHASE_READY, NO_INPUT);
    };
    const [verifier, reviewer] = await Promise.all([
      host.spawn({ ...spawnOf("featyard:fy-task-verifier", "Verify task 1."), first: acting }),
      host.spawn({ ...spawnOf("featyard:fy-general-reviewer", "Review task 1."), first: acting }),
    ]);
    expect(verifier.subagentType).toBe(`featyard:fy-task-verifier${TWIN}`);
    expect(reviewer.subagentType).toBe(`featyard:fy-general-reviewer${TWIN}`);
    expect(refused).toEqual({
      [verifier.agentId]: { deny: POLICY_REFUSAL[PHASE_READY] },
      [reviewer.agentId]: { deny: POLICY_REFUSAL[PHASE_READY] },
    });

    // What the plugin tells an agent after its context was compacted names the agent of that conversation.
    await host.compacted({
      trigger: "auto",
      summary: "The verifier's work.",
      agentId: verifier.agentId,
      signals: "both",
    });
    await host.compacted({
      trigger: "auto",
      summary: "The reviewer's work.",
      agentId: reviewer.agentId,
      signals: "both",
    });
    await host.until("a word to each agent", () => host.rows.length === 2);
    expect([...host.rows].sort((a, b) => (a.agentId ?? "").localeCompare(b.agentId ?? ""))).toEqual(
      [
        {
          agentId: verifier.agentId,
          text: 'Context was compacted. You are subagent "fy-task-verifier". Continue your task.',
        },
        {
          agentId: reviewer.agentId,
          text: 'Context was compacted. You are subagent "fy-general-reviewer". Continue your task.',
        },
      ].sort((a, b) => a.agentId.localeCompare(b.agentId)),
    );
    await turn.end("Waiting.", "answer");
    await settle();
    expect(host.submits).toEqual([]);
  }, 60_000);

  it("refuses the workflow's signals, whoever the agent is", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    const turn = await firstTaskStarted(session);
    const signals: [string, Record<string, unknown>][] = [
      [PHASE_READY, NO_INPUT],
      [ADVANCE, { taskToActivate: null }],
    ];

    // One of the plugin's agents: the signals are none of its tools.
    const implementer = await host.spawn(spawnOf("featyard:fy-implementer", "Implement task 1."));
    const own = await host.turn(implementer.agentId);
    for (const [tool, input] of signals) {
      expect(await callOwn(own, tool, input), tool).toEqual({ deny: POLICY_REFUSAL[tool] });
    }
    // Its own tools are there: the todo list is the conversation's.
    expect(await callOwn(own, "mcp__featyard__todo_list", NO_INPUT)).toEqual({
      result: "No todos active. Use todo_init to create a list.",
    });

    // An agent of the host, a fork, and an agent the plugin saw no spawn of: the extension refuses.
    const general = await host.spawn(spawnOf("general-purpose", "Look around."));
    const fork = await host.spawn({ ...spawnOf("fork", "Look at the diff."), isFork: true });
    for (const agentId of [general.agentId, fork.agentId, NOT_SPAWNED]) {
      const theirs = await host.turn(agentId);
      for (const [tool, input] of signals) {
        expect(await callOwn(theirs, tool, input), `${agentId} ${tool}`).toEqual({ deny: OWN_REFUSAL[tool] });
      }
    }

    await turn.end("Done.", "answer");
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("implement");
    expect(featureOf(session, SLUG).implement.currentTask).toBe(FIRST_TASK);
  }, 60_000);

  it("has the guardrails as pi's subagents have them", async () => {
    const session = await startWith(INTERACTIVE, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, { testingDiscipline: "tdd-strict" });
    });
    const { host } = await staffed(session);
    const turn = await firstTaskStarted(session);
    const source = { file_path: path.join(session.repo, "src", "reader.ts"), content: "export const a = 1;\n" };
    const written = { result: "written" };
    const implementer = await host.spawn(spawnOf("featyard:fy-implementer", "Implement task 1."));
    const own = await host.turn(implementer.agentId);

    // Publishing waits for the finish phase, there as in the main loop.
    const push = await own.call("Bash", { command: "git push origin main" }, shellRan(0, "pushed"));
    expect(push).toEqual({
      answer: {
        deny: "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.",
      },
      ran: null,
    });

    // Source before its test: the main loop is stopped, a subagent is warned and goes on.
    expect((await turn.call("Write", source, written)).answer).toEqual({
      deny: "TDD write-order violation: write tests before source code (tdd-strict mode).",
    });
    const warned = await own.call("Write", source, written);
    expect(warned.ran).toEqual(source);
    expect(warned.answer.result).toBe("written");
    expect(warned.answer.context).toHaveLength(1);
    expect(warned.answer.context?.[0]).toMatch(
      /^⚠️ TDD: editing source "src[\\/]reader\.ts" with no corresponding test change\./,
    );
    // Nobody was asked on the subagent's account.
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 60_000);

  it("works in the feature's worktree: its file and shell tools are taken there", async () => {
    const session = await startWith(INTERACTIVE, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, { branchPolicy: "worktree" });
    });
    const { host } = await staffed(session);
    await flyToImplement(host, DESIGN_DOC);
    const worktree = path.join(".worktrees", SLUG);
    expect(featureOf(session, SLUG).git.worktreePath).toBe(`.worktrees/${SLUG}`);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: FIRST_TASK });

    const inMain = path.join(session.repo, "src", "reader.test.ts");
    const inWorktree = path.join(session.repo, worktree, "src", "reader.test.ts");
    const content = "test('reads', () => {});\n";
    const wrapped = { command: `(\ncd '.worktrees/${SLUG}' && npm test\n)` };
    const implementer = await host.spawn(spawnOf("featyard:fy-implementer", "Implement task 1."));
    const general = await host.spawn(spawnOf("general-purpose", "Look around."));
    for (const agentId of [implementer.agentId, general.agentId]) {
      const theirs = await host.turn(agentId);
      const write = await theirs.call("Write", { file_path: inMain, content }, { result: "written" });
      expect(write.ran, agentId).toEqual({ file_path: inWorktree, content });
      const read = await theirs.call("Read", { file_path: "src/reader.ts" }, { result: "text" });
      expect(read.ran, agentId).toEqual({ file_path: path.join(session.repo, worktree, "src", "reader.ts") });
      const shell = await theirs.call("Bash", { command: "npm test" }, shellRan(0, "Tests  1 passed (1)"));
      expect(shell.ran, agentId).toEqual(wrapped);
    }
    // The role's registered prompt says so, and the dispatch needs nothing more.
    expect(promptOf(host, "fy-implementer")).toContain(
      "Subagents are redirected into the worktree the same way. The Agent tool takes no working directory.",
    );
    expect(implementer.subagentType).toBe("featyard:fy-implementer");
    await turn.end("Done.", "answer");
  }, 120_000);

  it("is resumed there after a todo boundary: the main loop gets no turn of it", async () => {
    const session = await startWith(INTERACTIVE, (opened) =>
      writeSettings(opened, TODO, { todoItemCompleteContextCompact: "compact" }),
    );
    const { host } = await staffed(session);
    const turn = await firstTaskStarted(session);
    const implementer = await host.spawn(spawnOf("featyard:fy-implementer", "Implement task 1."));
    const own = await host.turn(implementer.agentId);
    const items = [
      { name: "Read the file", details: "Open it and parse the header." },
      { name: "Write the file", details: "Serialize and flush." },
    ];
    await callOwn(own, "mcp__featyard__todo_init", { items });
    expect(await callOwn(own, "mcp__featyard__todo_complete", { id: "1" })).toEqual({ result: "✅ 1" });

    // The host compacts no agent's context for a plugin: the agent's turn goes on, and it is told to.
    expect(await own.step({ answer: "Going on.", toolUses: [] })).toMatchObject({ isSent: true, answer: "Going on." });
    await host.until("the word to the agent", () => host.rows.length === 1);
    expect(host.rows).toEqual([{ agentId: implementer.agentId, text: "Continue from where you left off." }]);
    expect(host.compactions).toEqual([]);

    // The list is the agent's: the main loop has none.
    expect(await callOwn(turn, "mcp__featyard__todo_list", NO_INPUT)).toEqual({
      result: "No todos active. Use todo_init to create a list.",
    });
    await own.end("Done.", "answer");
    await turn.end("Done.", "answer");
    await settle();
    expect(host.submits).toEqual([]);
  }, 60_000);

  it("is told who it is after the host compacted it, with the skill the agent preloads", async () => {
    const session = await staffed(await startSession(INTERACTIVE));
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    const reviewer = await host.spawn(spawnOf("featyard:fy-design-reviewer", "Review the design."));
    const researcher = await host.spawn(spawnOf("featyard:fy-researcher", "Research the reader."));

    // Whichever of its signals the host gives, a compaction is told once; the agent need not have acted yet.
    await host.compacted({ trigger: "auto", summary: "A review.", agentId: reviewer.agentId, signals: "hook" });
    await host.until("the word to the reviewer", () => host.rows.length === 1);
    expect(host.rows).toEqual([
      {
        agentId: reviewer.agentId,
        text: 'Context was compacted. You are subagent "fy-design-reviewer". Continue your task.',
      },
    ]);

    await host.compacted({ trigger: "manual", summary: "A research.", agentId: researcher.agentId, signals: "both" });
    await host.until("the word to the researcher", () => host.rows.length === 2);
    const row = host.rows[1];
    expect(row?.agentId).toBe(researcher.agentId);
    expect(row?.text.startsWith('<skill name="fy-research" ')).toBe(true);
    expect(
      row?.text.endsWith('</skill>\nContext was compacted. You are subagent "fy-researcher". Continue your task.'),
    ).toBe(true);
    expect(row?.text).not.toContain("{{PI_FY_");

    await turn.end("Done.", "answer");
    await settle();
    expect(host.rows).toHaveLength(2);
    expect(host.submits).toEqual([]);
    expect(host.toasts).toEqual([]);
  }, 60_000);
});
