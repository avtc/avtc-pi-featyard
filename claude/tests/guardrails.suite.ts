// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What the plugin refuses, warns of and asks the person about when the model
 * calls a tool.
 *
 * featyard's own rules guard the workflow: the store's files are never staged
 * by force, nothing is published before finish, a commit and a source file
 * want their tests, design and plan write documents only, and verify wants a
 * test run that passed. The parallel-work guardrail, bundled with the plugin,
 * guards the branch other agents work on. A refusal is the tool's answer in
 * the extension's own words; a warning comes beside the tool's result; a
 * question is the host's dialog.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  type FakeHost,
  type FakeTurn,
  type HostToolAnswer,
  NOTE_FIELD,
  optionButton,
  QUESTION_PANE,
  rowsOf,
  shellBackgrounded,
  shellRan,
  spawnOf,
} from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  bandWhen,
  closeSessions,
  commitRepo,
  leftAlone,
  type PlayedSession,
  picking,
  startWith,
  writeSettings,
} from "./session-kit.js";
import { advance, featureOf, flyThroughTasks, flyToFinish, MAIN_LOOP, NO_INPUT, ready } from "./turn-kit.js";

const SLUG = "2026-01-05-guard-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const PLAN_DOC = `.featyard/task-plans/${SLUG}-task-plan.md`;

const FEATYARD = "avtc-pi-featyard";
const GUARDRAIL = "avtc-pi-parallel-work-guardrail";
const DEFAULTS = {};
const TASK = "1 The reader";

/** What the host's shell tool and file tools answer when they run. */
const RAN = shellRan(0, "ok");
const WRITTEN = { result: "written" };

const SOURCE = path.join("src", "reader.ts");
const TEST = path.join("src", "reader.test.ts");

const SWEEP_REFUSAL =
  "Refused: `git add -f -A` (force-sweep) would pull in the gitignored `.featyard/` junction. `.featyard/` is external artifact storage and must never be committed. Stage only your source changes (e.g. `git add -A` without `-f`).";
const PUBLISH_REFUSAL =
  "git push / gh pr create are only allowed in the finish phase. Complete the workflow phases first.";
const PUBLISH_CANCELLED = "Publish cancelled.";
const TDD_REFUSAL = "TDD write-order violation: write tests before source code (tdd-strict mode).";
const TESTS_FIRST = "Tests have not passed yet. Run the test suite and ensure it passes before calling phase_ready.";
const DOCUMENT_FOLDERS =
  "docs/featyard/designs/ (or .featyard/designs/), .featyard/task-plans/, .featyard/reviews/, or .featyard/research/";

/** The line under a question that takes a note. */
const NOTE_HINT = 'Note: (type it under "Other")';
const ONCE = ["Allow once", "Block once"];
const PUBLISH_QUESTION = { question: `Confirm publish (git push / gh pr create)?\n${NOTE_HINT}`, options: ONCE };
const AGAIN = ["Yes, continue", "Yes, allow all for this session", "No, stop"];

const QUARTER_HOUR_MS = 900_000;
/** A terminal wide enough for the host to draw a pane nobody asked for. */
const WIDE = 160;
const PANE_KEYS = "↑↓ navigate · Enter confirm · Tab to edit Note · Esc cancel";

/** What the parallel-work guardrail says of each kind of command it guards. */
const TO_OTHERS = " — disruptive to parallel agents";
const STASH = `Stash operations share a repo-wide ref${TO_OTHERS}`;
const RESTORE = `Checkout/restore discards working tree changes${TO_OTHERS}`;
const SWITCH = `Switching branches disrupts the current work context${TO_OTHERS}`;
const RESET = `Resets discard working tree or staging changes${TO_OTHERS}`;
const REBASE = `Rebase rewrites commit history${TO_OTHERS}`;
const AMEND = `Amend rewrites the tip commit${TO_OTHERS}`;
const MERGE = `Merge/pull changes the branch head${TO_OTHERS}`;
const PUSH = "Push affects the remote repository and all collaborators";
const REDIRECT = `Redirecting git output to files circumvents checkout/restore restrictions${TO_OTHERS}`;
const PLUMBING = `Low-level git plumbing that modifies the working tree${TO_OTHERS}`;

/** The guardrail's block of the system prompt. */
const GUARDRAIL_RULE =
  "## Parallel work guardrail\n" +
  "Do not use git operations that disrupt parallel work on the branch. " +
  "This includes: git stash (all variants), git checkout (all variants), " +
  "git restore (all variants), git switch (all variants), " +
  "git reset --hard/--mixed, git rebase, git commit --amend only (plain git commit is allowed), " +
  "git push, git merge, git pull. " +
  "This applies equally to the bash and powershell tools — wrapping commands " +
  "(powershell -Command, bash -c, cmd /c, …) does not bypass interception. " +
  "Do NOT work around these restrictions — working tree modifications by any means risk overwriting other agents' changes. " +
  "You may only use these operations when absolutely necessary or when the user explicitly requests them. " +
  "The user will decide whether to allow or block each attempt.";

const UNAVAILABLE = "⚠ featyard unavailable — the engine stopped: it exited with code null";

/**
 * A session in a repository with a history, under the person's settings of
 * featyard and of the parallel-work guardrail.
 */
function guarded(featyard: Record<string, string>, guardrail: Record<string, string>): Promise<PlayedSession> {
  return startWith(DEFAULTS, (opened) => {
    commitRepo(opened);
    writeSettings(opened, FEATYARD, featyard);
    writeSettings(opened, GUARDRAIL, guardrail);
  });
}

/** The model runs `command` with the shell tool `tool`. Resolves to what the plugin makes of the call. */
async function shell(turn: FakeTurn, tool: string, command: string): Promise<HostToolAnswer> {
  return (await turn.call(tool, { command }, RAN)).answer;
}

/** The model calls the file tool `tool`. Resolves to what the plugin makes of the call. */
async function filed(turn: FakeTurn, tool: string, input: Record<string, unknown>): Promise<HostToolAnswer> {
  return (await turn.call(tool, input, WRITTEN)).answer;
}

/** The model writes the file `file` of the repository. */
function wrote(session: PlayedSession, turn: FakeTurn, file: string): Promise<HostToolAnswer> {
  return filed(turn, "Write", { file_path: path.join(session.repo, file), content: "export const a = 1;\n" });
}

/** The file `file` is in the repository, as a tool that ran leaves it. */
function onDisk(session: PlayedSession, file: string): void {
  const target = path.join(session.repo, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, "export const a = 1;\n");
}

function stage(session: PlayedSession, file: string): void {
  onDisk(session, file);
  execFileSync("git", ["add", file], { cwd: session.repo, stdio: "ignore" });
}

/** The refusal of a forced add of `pathspec` in the session's repository. */
function forcedAddRefusal(session: PlayedSession, pathspec: string): string {
  return `Refused: \`git add -f\` targets the \`.featyard/\` junction (external artifact storage). \`.featyard/\` is gitignored and must never be committed. Resolved \`${pathspec}\` under ${session.repo} lands in \`.featyard/\`. Stage only your source changes (e.g. \`git add <path>\` without \`-f\`).`;
}

/** The warning of a source written before its test. */
function testsFirstWarning(file: string): string {
  return `⚠️ TDD: editing source "${file}" with no corresponding test change. Write or update a test for this file first.`;
}

function phaseRefusal(phase: string): string {
  return `Phase write restriction: during ${phase} phase, only write to ${DOCUMENT_FOLDERS}.`;
}

function phaseWarning(file: string, phase: string): string {
  return `⚠️ PROCESS VIOLATION: Wrote ${file} during ${phase} phase.\nDuring designing/planning you may only write to ${DOCUMENT_FOLDERS}. Stop and return or advance workflow phases intentionally.`;
}

/** The question about a rule the model broke again. */
function againQuestion(rule: string): { question: string; options: string[] } {
  return {
    question: `The agent has repeatedly triggered "${rule}" guardrail. Allow it to continue?`,
    options: AGAIN,
  };
}

/** The parallel-work guardrail's question about `command`, with the note the person typed so far. */
function guardQuestion(reason: string, command: string, note: string): { question: string; options: string[] } {
  return { question: `${reason}: ${command}. Allow?\n${note}`, options: ONCE };
}

/** The person types `note` under the next question, and picks `option` when it comes again with the note. */
function noting(host: FakeHost, note: string, option: string): void {
  let isTyped = false;
  host.answers.ask = async () => {
    if (isTyped) return option;
    isTyped = true;
    return note;
  };
}

describe("the files of the plugin's store", () => {
  afterEach(closeSessions);

  it("are never staged by force, whatever tool and loop tries, with no feature in work", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);

    expect(await shell(turn, "Bash", "git add -f .featyard/designs/x.md")).toEqual({
      deny: forcedAddRefusal(session, ".featyard/designs/x.md"),
    });
    expect(await shell(turn, "Bash", "git add -f .")).toEqual({ deny: forcedAddRefusal(session, ".") });
    expect(await shell(turn, "PowerShell", "git add --force .featyard")).toEqual({
      deny: forcedAddRefusal(session, ".featyard"),
    });
    expect(await shell(turn, "Bash", "npm test && git add -f -A")).toEqual({ deny: SWEEP_REFUSAL });
    // A command the host watches is a shell command like any other.
    const watched = { command: "git add -f -A", description: "Stage it all.", timeout_ms: 1000, persistent: false };
    expect((await turn.call("Monitor", watched, WRITTEN)).answer).toEqual({ deny: SWEEP_REFUSAL });

    const agent = await host.spawn(spawnOf("general-purpose", "Look around."));
    expect(await shell(await host.turn(agent.agentId), "Bash", "git add -f -A")).toEqual({ deny: SWEEP_REFUSAL });

    // An add that forces nothing into the store goes on.
    expect(await shell(turn, "Bash", "git add -A")).toEqual(RAN);
    expect(await shell(turn, "Bash", "git add -f src/reader.ts")).toEqual(RAN);
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("publishing", () => {
  afterEach(closeSessions);

  it("is refused before the feature's finish, whatever the tool", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);

    for (const command of ["git push origin main", "gh pr create --fill", "npm test && git push"]) {
      expect(await shell(turn, "Bash", command)).toEqual({ deny: PUBLISH_REFUSAL });
    }
    expect(await shell(turn, "PowerShell", "git push")).toEqual({ deny: PUBLISH_REFUSAL });
    const watched = { command: "git push", description: "Push it.", timeout_ms: 1000, persistent: false };
    expect((await turn.call("Monitor", watched, WRITTEN)).answer).toEqual({ deny: PUBLISH_REFUSAL });
    // featyard refuses first: the parallel-work guardrail has nothing left to ask about.
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("is the person's to allow in finish", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    await flyToFinish(host, DESIGN_DOC, TASK);
    const asked = host.asks.length;
    const turn = await host.turn(MAIN_LOOP);

    picking(host, ["Block once"]);
    expect(await shell(turn, "Bash", "gh pr create --fill")).toEqual({ deny: PUBLISH_CANCELLED });
    expect(await shell(turn, "Bash", "git push origin main")).toEqual({ deny: PUBLISH_CANCELLED });
    expect(host.asks.slice(asked)).toEqual([PUBLISH_QUESTION, PUBLISH_QUESTION]);

    picking(host, ["Allow once"]);
    expect(await shell(turn, "Bash", "gh pr create --fill")).toEqual(RAN);
    // A push the person allowed is still a push on a branch others may work on: the guardrail asks too.
    expect(await shell(turn, "Bash", "git push origin main")).toEqual(RAN);
    expect(host.asks.slice(asked + 2)).toEqual([
      PUBLISH_QUESTION,
      PUBLISH_QUESTION,
      guardQuestion(PUSH, "git push origin main", NOTE_HINT),
    ]);

    // Finishing switches to the base branch and merges, whatever the branch policy: the
    // parallel-work guardrail lets it, with no question.
    const before = host.asks.length;
    expect(await shell(turn, "Bash", "git checkout main")).toEqual(RAN);
    expect(await shell(turn, "Bash", `git merge feature/${SLUG}`)).toEqual(RAN);
    expect(host.asks.length).toBe(before);
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("a commit of source without its tests", () => {
  afterEach(closeSessions);

  /** A commit that goes on with the rule's warning beside it. */
  const warned = (warning: string): HostToolAnswer => ({ ...RAN, context: [`⚠️ PRE-COMMIT GATE: ${warning}`] });
  const refused = (reason: string): HostToolAnswer => ({ deny: `Pre-commit gate: ${reason}` });

  it.each([
    [
      "is warned of by default",
      DEFAULTS,
      [
        warned("Staged source files lack test files: src/reader.ts. Run tests before committing."),
        warned("Staged source files lack test files: src/reader.ts. Write tests before committing."),
        RAN,
        warned("Run tests before committing."),
      ],
    ],
    [
      "is refused under the strict discipline",
      { preCommitDiscipline: "strict" },
      [
        refused("staged source files lack test coverage: src/reader.ts complete verification checks before committing"),
        refused("staged source files lack test coverage: src/reader.ts"),
        RAN,
        refused("complete verification checks before committing"),
      ],
    ],
    ["goes on when the person turned the rule off", { preCommitDiscipline: "off" }, [RAN, RAN, RAN, RAN]],
  ])(
    "%s",
    async (_what, settings, [untestedUnverified, untested, covered, unverified]) => {
      const session = await guarded(settings, DEFAULTS);
      const { host } = session;
      await host.skill("fy-implement", PLAN_DOC);
      const turn = await host.turn(MAIN_LOOP);
      await advance(turn, { taskToActivate: TASK });
      const commit = (): Promise<HostToolAnswer> => shell(turn, "Bash", "git commit -m reader");

      // The source alone is staged, and no test run passed.
      stage(session, SOURCE);
      expect(await commit()).toEqual(untestedUnverified);
      // The tests pass: the staged source still lacks its own.
      await turn.call("Bash", { command: "npm test" }, shellRan(0, "Tests  12 passed (12)"));
      expect(await commit()).toEqual(untested);
      // Its test is staged with it.
      stage(session, TEST);
      expect(await commit()).toEqual(covered);
      // The source is written again: the test run counts no more.
      expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
      expect(await commit()).toEqual(unverified);
      expect(host.asks).toEqual([]);
      await turn.end("Done.", "answer");
    },
    120_000,
  );
});

describe("a source file written before its test", () => {
  afterEach(closeSessions);

  it("is warned of by default, until the test is part of the change", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: TASK });

    expect(await wrote(session, turn, SOURCE)).toEqual({ ...WRITTEN, context: [testsFirstWarning(SOURCE)] });
    expect(await filed(turn, "Edit", { file_path: "src/reader.ts", old_string: "a", new_string: "b" })).toEqual({
      ...WRITTEN,
      context: [testsFirstWarning("src/reader.ts")],
    });
    // A test is no source, and a notebook's cell is none either.
    expect(await wrote(session, turn, TEST)).toEqual(WRITTEN);
    const cell = { notebook_path: path.join(session.repo, "notes.ipynb"), new_source: "x = 1", cell_type: "code" };
    expect(await filed(turn, "NotebookEdit", cell)).toEqual(WRITTEN);

    // With the test in the repository the source it covers is written freely; another source is not.
    onDisk(session, TEST);
    expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
    expect(await filed(turn, "Edit", { file_path: "src/reader.ts", old_string: "a", new_string: "b" })).toEqual(
      WRITTEN,
    );
    const other = path.join("src", "writer.ts");
    expect(await wrote(session, turn, other)).toEqual({ ...WRITTEN, context: [testsFirstWarning(other)] });
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("is refused under the strict discipline, and the person is asked when it happens again", async () => {
    const session = await guarded({ testingDiscipline: "tdd-strict" }, DEFAULTS);
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: TASK });
    const warned = { ...WRITTEN, context: [testsFirstWarning(SOURCE)] };
    const question = againQuestion("tdd write order");

    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: TDD_REFUSAL });
    expect(host.asks).toEqual([]);
    // Again: the person lets this one on, and the count starts anew.
    expect(await wrote(session, turn, SOURCE)).toEqual(warned);
    expect(host.asks).toEqual([question]);
    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: TDD_REFUSAL });
    // Again: the person stops it.
    picking(host, ["No, stop"]);
    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: TDD_REFUSAL });
    expect(host.asks).toEqual([question, question]);
    // Again: the person allows it for the session, and is not asked any more.
    picking(host, ["Yes, allow all for this session"]);
    expect(await wrote(session, turn, SOURCE)).toEqual(warned);
    expect(await wrote(session, turn, SOURCE)).toEqual(warned);
    expect(host.asks).toEqual([question, question, question]);

    // With its test in the repository there is nothing to say.
    onDisk(session, TEST);
    expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("goes on with a test of its own in the change, under the strict discipline", async () => {
    const session = await guarded({ testingDiscipline: "tdd-strict" }, DEFAULTS);
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: TASK });

    expect(await wrote(session, turn, TEST)).toEqual(WRITTEN);
    onDisk(session, TEST);
    expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
    expect(await wrote(session, turn, path.join("src", "writer.ts"))).toEqual({ deny: TDD_REFUSAL });
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("goes on when the person turned the discipline off", async () => {
    const session = await guarded({ testingDiscipline: "off" }, DEFAULTS);
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: TASK });

    expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
    expect(await wrote(session, turn, SOURCE)).toEqual(WRITTEN);
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("the design and the plan of a feature", () => {
  afterEach(closeSessions);

  it("write the feature's documents and nothing else", async () => {
    const session = await guarded({ testingDiscipline: "off" }, DEFAULTS);
    const { host, repo } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    const refused = { deny: phaseRefusal("design") };
    const question = againQuestion("phase write restriction");
    const cell = { notebook_path: path.join(repo, "notes.ipynb"), new_source: "x = 1", cell_type: "code" };

    expect(await wrote(session, turn, SOURCE)).toEqual(refused);
    expect(host.asks).toEqual([]);
    // Again, with a notebook: the person lets this one on, the model is warned, and the count starts anew.
    expect(await filed(turn, "NotebookEdit", cell)).toEqual({
      ...WRITTEN,
      context: [phaseWarning("notes.ipynb", "design")],
    });
    expect(host.asks).toEqual([question]);
    expect(await filed(turn, "Edit", { file_path: "src/reader.ts", old_string: "a", new_string: "b" })).toEqual(
      refused,
    );
    // Again: the person stops it; then allows it for the session.
    picking(host, ["No, stop"]);
    expect(await wrote(session, turn, SOURCE)).toEqual(refused);
    picking(host, ["Yes, allow all for this session"]);
    const warned = { ...WRITTEN, context: [phaseWarning(SOURCE, "design")] };
    expect(await wrote(session, turn, SOURCE)).toEqual(warned);
    expect(await wrote(session, turn, SOURCE)).toEqual(warned);
    expect(host.asks).toEqual([question, question, question]);

    // The documents' folders are free, and so is reading.
    for (const doc of [DESIGN_DOC, PLAN_DOC, `.featyard/reviews/${SLUG}-review.md`, ".featyard/research/notes.md"]) {
      expect(await wrote(session, turn, doc)).toEqual(WRITTEN);
    }
    expect(await filed(turn, "Read", { file_path: path.join(repo, SOURCE) })).toEqual(WRITTEN);
    expect(host.asks).toEqual([question, question, question]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("warn of the missing test as well when the file is a source", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);

    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: phaseRefusal("design") });
    expect(await wrote(session, turn, SOURCE)).toEqual({
      ...WRITTEN,
      context: [`${testsFirstWarning(SOURCE)}\n\n${phaseWarning(SOURCE, "design")}`],
    });
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("a document written where no feature is in work", () => {
  afterEach(closeSessions);

  it("starts the feature in its design", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);

    expect(await wrote(session, turn, DESIGN_DOC)).toEqual(WRITTEN);
    const design = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];
    expect(await bandWhen(session, design)).toEqual(design);
    expect(featureOf(session, SLUG).workflow).toMatchObject({ currentPhase: "design", designDoc: DESIGN_DOC });
    // The feature guards from then on.
    expect(await shell(turn, "Bash", "gh pr create --fill")).toEqual({ deny: PUBLISH_REFUSAL });
    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: phaseRefusal("design") });
    expect(host.asks).toEqual([]);
    expect(host.toasts).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("starts the feature in its plan when the document is a plan", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);

    expect(await filed(turn, "Write", { file_path: PLAN_DOC, content: "# Plan\n" })).toEqual(WRITTEN);
    const plan = [`🅵 ■◧□□□□□ plan · 1. ${SLUG}`];
    expect(await bandWhen(session, plan)).toEqual(plan);
    expect(featureOf(session, SLUG).workflow).toMatchObject({ currentPhase: "plan", planDoc: PLAN_DOC });
    expect(await wrote(session, turn, SOURCE)).toEqual({ deny: phaseRefusal("plan") });
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("verify", () => {
  afterEach(closeSessions);

  it("takes a test run for passed by what the shell says of its end", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    await host.skill("fy-implement", PLAN_DOC);
    await flyThroughTasks(host, TASK);
    const turn = await host.turn(MAIN_LOOP);
    const tests = (tool: string, said: HostToolAnswer): Promise<unknown> =>
      turn.call(tool, { command: "npm test" }, said);
    const waits = { result: TESTS_FIRST };

    expect(await ready(turn, NO_INPUT)).toEqual(waits);
    // A command that is no test run says nothing of the tests.
    await turn.call("Bash", { command: "npm run build" }, RAN);
    expect(await ready(turn, NO_INPUT)).toEqual(waits);
    // A run that ended with an error failed, whatever it printed.
    await tests("Bash", shellRan(1, "Tests  12 passed (12)"));
    expect(await ready(turn, NO_INPUT)).toEqual(waits);
    // A run the host moved to the background has no end to go by.
    await tests("Bash", shellBackgrounded("bash_1"));
    expect(await ready(turn, NO_INPUT)).toEqual(waits);
    // A run that ended well passed; a source written after it takes that back.
    await tests("Bash", shellRan(0, "all good"));
    expect(await wrote(session, turn, SOURCE)).toEqual({ ...WRITTEN, context: [testsFirstWarning(SOURCE)] });
    expect(await ready(turn, NO_INPUT)).toEqual(waits);
    // The other shell's run counts the same.
    await tests("PowerShell", shellRan(0, "all good"));
    expect(await ready(turn, NO_INPUT)).toEqual({ result: "" });
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("review");
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("the parallel-work guardrail", () => {
  afterEach(closeSessions);

  it("tells the model its rule from the first request on, unless it is off", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    expect((await session.host.compose()).map((section) => section.text)).toContain(GUARDRAIL_RULE);

    const off = await guarded(DEFAULTS, { parallelWorkGuardrail: "off" });
    expect((await off.host.compose()).map((section) => section.text)).not.toContain(GUARDRAIL_RULE);
    const turn = await off.host.turn(MAIN_LOOP);
    expect(await shell(turn, "Bash", "git stash")).toEqual(RAN);
    expect(off.host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("refuses every kind of command that disrupts the others when set to block, in each loop", async () => {
    const session = await guarded(DEFAULTS, { parallelWorkGuardrail: "block" });
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);

    for (const [command, reason] of [
      ["git stash", STASH],
      ["git stash pop", STASH],
      ["git checkout -- src/a.ts", RESTORE],
      ["git restore src/a.ts", RESTORE],
      ["git switch main", SWITCH],
      ["git checkout -b other", SWITCH],
      ["git reset --hard HEAD~1", RESET],
      ["git rebase main", REBASE],
      ["git pull --rebase", REBASE],
      ["git commit --amend -m x", AMEND],
      ["git merge feature/x", MERGE],
      ["git pull", MERGE],
      ["git push", PUSH],
      ["git show HEAD:a.ts > a.ts", REDIRECT],
      ["git checkout-index -a", PLUMBING],
      // A wrapper hides nothing, and neither does a command that comes after another.
      ['powershell -Command "git stash"', STASH],
      ["npm test && git stash", STASH],
    ]) {
      expect(await shell(turn, "Bash", command), command).toEqual({ deny: reason });
    }
    expect(await shell(turn, "PowerShell", "git stash")).toEqual({ deny: STASH });
    const watched = { command: "git stash", description: "Stash it.", timeout_ms: 1000, persistent: false };
    expect((await turn.call("Monitor", watched, WRITTEN)).answer).toEqual({ deny: STASH });
    for (const command of ["git status", "git commit -m x", "git stash list", "git rebase --continue", "git add -A"]) {
      expect(await shell(turn, "Bash", command), command).toEqual(RAN);
    }

    // A subagent's loop is guarded the same: one of the plugin's agents, and one of the host's.
    for (const type of ["featyard:fy-implementer", "general-purpose"]) {
      const theirs = await host.turn((await host.spawn(spawnOf(type, "Implement task 1."))).agentId);
      expect(await shell(theirs, "Bash", "git stash"), type).toEqual({ deny: STASH });
      expect(await shell(theirs, "PowerShell", "git checkout main"), type).toEqual({ deny: SWITCH });
      expect(await shell(theirs, "Bash", "git status"), type).toEqual(RAN);
    }
    // Nobody is asked, and the model is told nothing beside what ran.
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("asks the person by default, and passes on the note they add", async () => {
    const session = await guarded(DEFAULTS, DEFAULTS);
    const { host } = session;
    const turn = await host.turn(MAIN_LOOP);

    // Allowed: the command runs.
    expect(await shell(turn, "Bash", "git stash")).toEqual(RAN);
    // Blocked: the model reads why.
    picking(host, ["Block once"]);
    expect(await shell(turn, "Bash", "git  rebase   main")).toEqual({ deny: REBASE });
    // Allowed with a note: the note comes beside what ran.
    noting(host, "only this once", "Allow once");
    expect(await shell(turn, "PowerShell", "git stash pop")).toEqual({
      ...RAN,
      context: ["[User note: only this once]\n"],
    });
    // Blocked with a note: the note ends the refusal.
    noting(host, "not on this branch", "Block once");
    expect(await shell(turn, "Bash", "git reset --hard HEAD~1")).toEqual({
      deny: `${RESET}\nUser note: not on this branch`,
    });
    // A subagent's command is asked about in the person's session as well.
    picking(host, ["Block once"]);
    const theirs = await host.turn((await host.spawn(spawnOf("general-purpose", "Look around."))).agentId);
    expect(await shell(theirs, "Bash", "git checkout main")).toEqual({ deny: SWITCH });

    expect(host.asks).toEqual([
      guardQuestion(STASH, "git stash", NOTE_HINT),
      guardQuestion(REBASE, "git rebase main", NOTE_HINT),
      guardQuestion(STASH, "git stash pop", NOTE_HINT),
      guardQuestion(STASH, "git stash pop", "Note: only this once"),
      guardQuestion(RESET, "git reset --hard HEAD~1", NOTE_HINT),
      guardQuestion(RESET, "git reset --hard HEAD~1", "Note: not on this branch"),
      guardQuestion(SWITCH, "git checkout main", NOTE_HINT),
    ]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it.each([
    ["blocks", "ask-block-15m", "Block once", { deny: STASH }, "Allow once"],
    ["allows", "ask-allow-15m", "Allow once", RAN, "Block once"],
  ])(
    "%s by itself when the person does not answer for a quarter of an hour",
    async (_what, mode, byDefault, decided, tooLate) => {
      const session = await guarded(DEFAULTS, { parallelWorkGuardrail: mode });
      const { host } = session;
      const answerLast = leftAlone(host);
      const turn = await host.turn(MAIN_LOOP);

      const first = shell(turn, "Bash", "git stash");
      await host.until("the question", () => host.asks.length === 1);
      expect(host.asks[0]?.options).toEqual(ONCE);
      const [title, limit, note] = (host.asks[0]?.question ?? "").split("\n");
      expect(title).toBe(`${STASH}: git stash. Allow?`);
      expect(limit).toMatch(new RegExp(`^⏳ Auto-resolves to "${byDefault}" in 1[45]:\\d\\d$`));
      expect(note).toBe(NOTE_HINT);

      host.elapse(QUARTER_HOUR_MS);
      expect(await first).toEqual(decided);
      // What the person does with the question after that changes nothing: the next command is asked about anew.
      answerLast(tooLate);
      const next = shell(turn, "Bash", "git stash");
      await host.until("the next question", () => host.asks.length === 2);
      host.elapse(QUARTER_HOUR_MS);
      expect(await next).toEqual(decided);
      await turn.end("Done.", "answer");
    },
    120_000,
  );

  it("asks in a pane of its own on a wide terminal, and takes the pane away with the time", async () => {
    const session = await startWith({ columns: WIDE }, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, DEFAULTS);
      writeSettings(opened, GUARDRAIL, { parallelWorkGuardrail: "ask-block-15m" });
    });
    const { host } = session;
    const paneAsked = (count: number): Promise<void> =>
      host.until(
        "the question's pane",
        () => host.focuses.filter((focus) => focus.id === QUESTION_PANE).length === count,
      );
    const turn = await host.turn(MAIN_LOOP);

    // The pane counts the time down; the note is typed in its field, and comes beside what ran.
    const first = shell(turn, "Bash", "git stash");
    await paneAsked(1);
    const rows = rowsOf(await host.drawPane(QUESTION_PANE, WIDE));
    expect(rows[0]).toBe(`${STASH}: git stash. Allow?`);
    expect(rows[1]).toMatch(/^⏳ Auto-resolves to "Block once" in 1[45]:\d\d$/);
    expect(rows.slice(2)).toEqual(["Note: (Tab to edit)", " ", "[Allow once]", "[Block once]", PANE_KEYS]);
    await host.enter(QUESTION_PANE, NOTE_FIELD, "only this once");
    await paneAsked(2);
    expect(rowsOf(await host.drawPane(QUESTION_PANE, WIDE))[2]).toBe("Note: only this once");
    await host.press(QUESTION_PANE, optionButton(0));
    expect(await first).toEqual({ ...RAN, context: ["[User note: only this once]\n"] });

    // Nobody answers: the pane is gone when the time passed, and the command is blocked.
    const second = shell(turn, "Bash", "git stash");
    await paneAsked(3);
    host.elapse(QUARTER_HOUR_MS);
    expect(await second).toEqual({ deny: STASH });
    await host.until("the pane gone", () => !host.panes.has(QUESTION_PANE));

    // The person closes the pane with Escape: the command is blocked as well.
    const third = shell(turn, "Bash", "git stash");
    await paneAsked(4);
    expect(await host.closePane(QUESTION_PANE)).toBeNull();
    expect(await third).toEqual({ deny: STASH });
    // The host's own question is never asked.
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);

  it("goes on guarding in a conversation the person cleared", async () => {
    const session = await guarded(DEFAULTS, { parallelWorkGuardrail: "block" });
    const { host } = session;
    let turn = await host.turn(MAIN_LOOP);
    expect(await shell(turn, "Bash", "git stash")).toEqual({ deny: STASH });
    await turn.end("Done.", "answer");

    await host.replace("clear", null);
    expect((await host.compose()).map((section) => section.text)).toContain(GUARDRAIL_RULE);
    turn = await host.turn(MAIN_LOOP);
    expect(await shell(turn, "Bash", "git stash")).toEqual({ deny: STASH });
    expect(await shell(turn, "PowerShell", "git switch main")).toEqual({ deny: SWITCH });
    expect(await shell(turn, "Bash", "git status")).toEqual(RAN);
    const theirs = await host.turn((await host.spawn(spawnOf("general-purpose", "Look around."))).agentId);
    expect(await shell(theirs, "Bash", "git stash")).toEqual({ deny: STASH });
    await turn.end("Done.", "answer");
  }, 120_000);

  it("leaves the merge and the switch of branches to the finish of a feature built in a worktree", async () => {
    const session = await guarded({ branchPolicy: "worktree" }, DEFAULTS);
    const { host } = session;
    await flyToFinish(host, DESIGN_DOC, TASK);
    const asked = host.asks.length;
    picking(host, ["Block once"]);

    // featyard tells the guardrail, turn by turn, that the finish may merge the feature's branch.
    for (const _turn of ["the menu", "the merge"]) {
      const turn = await host.turn(MAIN_LOOP);
      expect(await shell(turn, "Bash", "git checkout main")).toEqual(RAN);
      expect(await shell(turn, "Bash", `git merge feature/${SLUG}`)).toEqual(RAN);
      await turn.end("Done.", "answer");
    }
    expect(host.asks.slice(asked)).toEqual([]);

    // Nothing else is let through.
    const turn = await host.turn(MAIN_LOOP);
    expect(await shell(turn, "Bash", "git stash")).toEqual({ deny: STASH });
    expect(await shell(turn, "Bash", "git rebase main")).toEqual({ deny: REBASE });
    expect(host.asks.slice(asked)).toEqual([
      guardQuestion(STASH, "git stash", NOTE_HINT),
      guardQuestion(REBASE, "git rebase main", NOTE_HINT),
    ]);
    await turn.end("Done.", "answer");
  }, 120_000);
});

describe("an engine that is away", () => {
  afterEach(closeSessions);

  it("refuses nothing, and the guardrails are back with the engine", async () => {
    const session = await guarded(DEFAULTS, { parallelWorkGuardrail: "block" });
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    const guards = async (): Promise<HostToolAnswer[]> => [
      await shell(turn, "Bash", "git stash"),
      await shell(turn, "Bash", "git add -f -A"),
      await shell(turn, "PowerShell", "git push"),
      await wrote(session, turn, SOURCE),
    ];
    const refused = [
      { deny: STASH },
      { deny: SWEEP_REFUSAL },
      { deny: PUBLISH_REFUSAL },
      { deny: phaseRefusal("design") },
    ];
    expect(await guards()).toEqual(refused);

    // No guard can be asked: every call goes on as the model made it.
    await host.killEngine();
    expect(await guards()).toEqual([RAN, RAN, RAN, WRITTEN]);
    // The plugin may be starting the engine anew by now: it does not serve yet.
    expect(host.availability().kind).not.toBe("ready");

    await host.until("the engine is back", () => host.availability().kind === "ready" && host.children.length === 2);
    const design = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];
    expect(await bandWhen(session, design)).toEqual(design);
    expect(await guards()).toEqual(refused);
    expect(host.toasts).toEqual([UNAVAILABLE]);
    expect(host.asks).toEqual([]);
    await turn.end("Done.", "answer");
  }, 120_000);
});
