// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A feature that is implemented in a git worktree of its own
 * (`branchPolicy: worktree`).
 *
 * The plugin makes the worktree when the implementation starts and removes it
 * when the feature completes. Between the two it keeps the session where it
 * is and takes the model's tools into the worktree: a path under the
 * repository is read and written there, a shell command starts there. The
 * model is told the working directory it works in.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type FakeHost, type FakeTurn, shellRan, TYPED } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { expectedAgent, expectedSkill, FRESH, NO_ARGS, NO_TASK } from "./render-kit.js";
import {
  bandWhen,
  closeSessions,
  commitRepo,
  type PlayedSession,
  startWith,
  storeOf,
  writeSettings,
} from "./session-kit.js";
import { advance, CLEAN_REVIEW, featureOf, MAIN_LOOP, NO_INPUT, ready, settle, signalTurn } from "./turn-kit.js";

const SLUG = "2026-01-05-worktree-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;

const FEATYARD = "avtc-pi-featyard";
const INTERACTIVE = {};
const BRANCH = `feature/${SLUG}`;
/** The worktree as the plugin names it: from the repository's root. */
const WORKTREE = `.worktrees/${SLUG}`;
const FIRST_TASK = "1 The reader";
const CLEAN = { verifierIssuesFixed: 0, reviewerIssuesFixed: 0 };

/** What the model is told of the folder it works in, while the worktree is the place and after. */
const IN_WORKTREE = `Current working directory: ${WORKTREE}`;
/** The band's line of the worktree. */
const WORKTREE_LINE = `📂 ${WORKTREE}`;

const ENTER_REFUSAL =
  "A pi extension redirects this session's working directory; EnterWorktree is unavailable while it is active.";

/** The lines of the worktree section that are the host's: how tools and agents get there. */
const HOST_LINES = [
  "The plugin redirects file and shell tools into the worktree automatically: a path under the main repo resolves inside the worktree, and shell commands start there.",
  "Subagents are redirected into the worktree the same way. The Agent tool takes no working directory.",
];

/** A session in a repository with a history, whose features are implemented in worktrees. */
function withWorktrees(): Promise<PlayedSession> {
  return startWith(INTERACTIVE, (opened) => {
    commitRepo(opened);
    writeSettings(opened, FEATYARD, { branchPolicy: "worktree" });
  });
}

function git(session: PlayedSession, args: string[]): string {
  return execFileSync("git", args, { cwd: session.repo, encoding: "utf8" }).trim();
}

/** The folders git has checked out for the repository, by their paths from its root; the root itself is `.`. */
function checkouts(session: PlayedSession): string[] {
  const root = fs.realpathSync(session.repo);
  return git(session, ["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.relative(root, fs.realpathSync(line.slice("worktree ".length))).replaceAll("\\", "/") || ".");
}

/**
 * The feature goes from its design to the turn whose signal starts the
 * implementation. Resolves to that turn, before the signal.
 */
async function beforeImplement(host: FakeHost): Promise<FakeTurn> {
  await host.skill("fy-design", DESIGN_DOC);
  for (const signal of [NO_INPUT, CLEAN_REVIEW, NO_INPUT]) await signalTurn(host, signal);
  return host.turn(MAIN_LOOP);
}

/** The feature in its implementation, in the worktree, with the first task in work. Resolves to the running turn. */
async function implementing(host: FakeHost): Promise<FakeTurn> {
  const starting = await beforeImplement(host);
  await ready(starting, CLEAN_REVIEW);
  await starting.end("Done.", "answer");
  await host.nextSubmitted();
  const turn = await host.turn(MAIN_LOOP);
  await advance(turn, { taskToActivate: FIRST_TASK });
  return turn;
}

/** What the host runs of a call of `tool` with `input`. */
async function ranOf(turn: FakeTurn, tool: string, input: Record<string, unknown>): Promise<unknown> {
  return (await turn.call(tool, input, { result: "done" })).ran;
}

/** What the host runs of the shell command `command`. */
async function shellOf(turn: FakeTurn, tool: string, command: string): Promise<unknown> {
  return (await turn.call(tool, { command }, shellRan(0, "done"))).ran;
}

describe("a feature's worktree", () => {
  afterEach(closeSessions);

  it("is made when the implementation starts, on a branch of the feature, from the base the person names", async () => {
    const session = await withWorktrees();
    const { host, repo } = session;
    const turn = await beforeImplement(host);
    // Until then the feature works in the repository itself.
    expect(checkouts(session)).toEqual(["."]);
    const inRepo = { file_path: path.join(repo, "src", "reader.ts") };
    expect(await ranOf(turn, "Read", inRepo)).toEqual(inRepo);
    expect(await bandWhen(session, [`🅵 ■◧□□□□□ plan #1 · 1. ${SLUG}`])).toEqual([`🅵 ■◧□□□□□ plan #1 · 1. ${SLUG}`]);

    // The signal that starts the implementation makes the worktree, and tells the model where it works now.
    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ result: "", context: [IN_WORKTREE] });
    expect(host.asks.slice(1)).toEqual([
      { question: "Select the base branch for this project:", options: ["main (detected)", "Type your own..."] },
      {
        question: "Save base branch setting where?",
        options: ["Project settings (persists for all sessions)", "This session only"],
      },
    ]);
    expect(checkouts(session)).toEqual([".", WORKTREE]);
    expect(git(session, ["-C", WORKTREE, "branch", "--show-current"])).toBe(BRANCH);
    expect(featureOf(session, SLUG).git).toEqual({
      branch: BRANCH,
      baseBranch: "main",
      baseCommitSha: git(session, ["rev-parse", "main"]),
      worktreePath: WORKTREE,
    });
    expect(await bandWhen(session, [`🅵 ■■◧□□□□ implement · 1. ${SLUG}`, WORKTREE_LINE])).toEqual([
      `🅵 ■■◧□□□□ implement · 1. ${SLUG}`,
      WORKTREE_LINE,
    ]);
    // The worktree reaches the project's store by a link of its own, and the base is the project's setting.
    expect(storeOf(path.join(repo, WORKTREE))).toBe(storeOf(repo));
    const settings = path.join(repo, ".claude", `${FEATYARD}-settings.json`);
    expect(JSON.parse(fs.readFileSync(settings, "utf8"))).toEqual({ baseBranch: "main" });

    // The skill that starts the implementation says where the work is, in this host's words.
    await turn.end("Done.", "answer");
    const implement = await host.nextSubmitted();
    expect(implement).toBe(expectedSkill(session, SLUG, "fy-implement", NO_ARGS, FRESH));
    expect(implement).toContain(
      `## Worktree Context\n\nYou are working in a git worktree created by the extension.\n- Worktree path: ${WORKTREE}\n`,
    );
    for (const line of HOST_LINES) expect(implement).toContain(line);
    expect(implement).not.toContain("cwd");

    // An agent of the plugin's reads the same, with no dispatch the wiser: its type is registered with it.
    await host.until("the agent's prompt", () => host.agentType("fy-implementer")?.prompt.includes(WORKTREE) === true);
    const prompt = host.agentType("fy-implementer")?.prompt ?? "";
    expect(prompt).toBe(await expectedAgent(session, SLUG, "fy-implementer", NO_TASK, false));
    for (const line of HOST_LINES) expect(prompt).toContain(line);
    expect(prompt).not.toMatch(/\bcwd\b/);
  }, 120_000);

  it("is where the main loop's file tools land: a path there already, or outside the repository, stays", async () => {
    const session = await withWorktrees();
    const { host, repo } = session;
    const turn = await implementing(host);
    const worktree = path.join(repo, ".worktrees", SLUG);

    const edit = { old_string: "a", new_string: "b" };
    expect(await ranOf(turn, "Edit", { file_path: path.join(repo, "src", "x.test.ts"), ...edit })).toEqual({
      file_path: path.join(worktree, "src", "x.test.ts"),
      ...edit,
    });
    expect(await ranOf(turn, "Write", { file_path: path.join(repo, "docs", "a.md"), content: "A." })).toEqual({
      file_path: path.join(worktree, "docs", "a.md"),
      content: "A.",
    });
    expect(await ranOf(turn, "Read", { file_path: "src/x.ts" })).toEqual({
      file_path: path.join(worktree, "src", "x.ts"),
    });
    expect(await ranOf(turn, "NotebookEdit", { notebook_path: path.join(repo, "n.ipynb"), new_source: "1" })).toEqual({
      notebook_path: path.join(worktree, "n.ipynb"),
      new_source: "1",
    });
    // A search of the repository, or of nowhere in particular, is one of the worktree.
    expect(await ranOf(turn, "Glob", { pattern: "**/*.ts", path: path.join(repo, "src") })).toEqual({
      pattern: "**/*.ts",
      path: path.join(worktree, "src"),
    });
    expect(await ranOf(turn, "Glob", { pattern: "**/*.ts" })).toEqual({ pattern: "**/*.ts", path: worktree });
    expect(await ranOf(turn, "Grep", { pattern: "reader", path: repo })).toEqual({ pattern: "reader", path: worktree });
    // The feature's documents are read through the worktree's own link to the store.
    const design = path.join(".featyard", "designs", `${SLUG}-design.md`);
    expect(await ranOf(turn, "Read", { file_path: path.join(repo, design) })).toEqual({
      file_path: path.join(worktree, design),
    });

    // A path in the worktree is one already; a path outside the repository is none of the plugin's.
    const there = { file_path: path.join(worktree, "src", "y.test.ts"), content: "Y." };
    expect(await ranOf(turn, "Write", there)).toEqual(there);
    const outside = { file_path: path.join(repo, "..", "elsewhere.txt") };
    expect(await ranOf(turn, "Read", outside)).toEqual({ file_path: path.resolve(outside.file_path) });
    await turn.end("Done.", "answer");
  }, 120_000);

  it("is where a shell command starts, each in a shell of its own: the session's shell stays where it was", async () => {
    const session = await withWorktrees();
    const turn = await implementing(session.host);

    // Every command is taken there anew: none relies on the one before it having gone there.
    for (const command of ["npm test", "git status"]) {
      expect(await shellOf(turn, "Bash", command)).toEqual({ command: `(\ncd '${WORKTREE}' && ${command}\n)` });
    }
    expect(await shellOf(turn, "PowerShell", "Get-ChildItem")).toEqual({
      command: `Push-Location .; try {\nSet-Location '${WORKTREE}'; Get-ChildItem\n} finally { Pop-Location }`,
    });
    await turn.end("Done.", "answer");
  }, 120_000);

  it("is named to the model once, and again after a compaction: beside the person's prompt, or before the plugin's own", async () => {
    const session = await withWorktrees();
    const { host } = session;
    const turn = await implementing(host);
    // The signal that made the worktree told the model. Nothing more is said while that holds.
    expect(host.rows).toEqual([]);
    expect((await host.prompt("How far are we?", TYPED)).context).toEqual([]);
    await turn.end("Done.", "answer");

    // A compaction takes what was told with it: the person's next prompt carries it, once.
    await host.compacted({ trigger: "auto", summary: "Earlier work.", agentId: MAIN_LOOP, signals: "both" });
    expect((await host.prompt("Go on.", TYPED)).context).toEqual([IN_WORKTREE]);
    expect((await host.prompt("And then?", TYPED)).context).toEqual([]);
    expect(host.rows).toEqual([]);

    // When the plugin enters the next prompt itself, the model reads it in a row before that prompt.
    await host.compacted({ trigger: "auto", summary: "More work.", agentId: MAIN_LOOP, signals: "both" });
    expect(await host.command("fy-continue", NO_ARGS)).toEqual({ isHosts: false, text: null });
    await host.nextSubmitted();
    expect(host.rows).toEqual([{ text: IN_WORKTREE, agentId: null }]);
    expect((await host.prompt("Go on.", TYPED)).context).toEqual([]);
  }, 120_000);

  it("is the plugin's to manage: the host's own way into a worktree is closed while the plugin redirects", async () => {
    const session = await withWorktrees();
    const { host } = session;
    const starting = await beforeImplement(host);
    const enter = { name: "another" };
    expect(await ranOf(starting, "EnterWorktree", enter)).toEqual(enter);
    await ready(starting, CLEAN_REVIEW);
    expect(await starting.call("EnterWorktree", enter, { result: "done" })).toEqual({
      answer: { deny: ENTER_REFUSAL },
      ran: null,
    });
    await starting.end("Done.", "answer");
  }, 120_000);

  it("is left when the feature is handed to the person, and removed when the feature completes", async () => {
    const session = await withWorktrees();
    const { host, repo } = session;
    const main = `Current working directory: ${repo}`;
    const edit = { file_path: path.join(repo, "src", "x.test.ts"), old_string: "a", new_string: "b" };

    // Implement, verify and review work in the worktree.
    let turn = await implementing(host);
    await advance(turn, { taskToActivate: null });
    await advance(turn, { ...CLEAN, taskToActivate: null });
    await turn.end("Done.", "answer");
    await host.nextSubmitted();
    turn = await host.turn(MAIN_LOOP);
    expect(await shellOf(turn, "Bash", "npm test")).toEqual({ command: `(\ncd '${WORKTREE}' && npm test\n)` });
    await turn.call("Bash", { command: "npm test" }, shellRan(0, "Tests  12 passed (12)"));
    expect(await ready(turn, NO_INPUT)).toEqual({ result: "" });
    await turn.end("Done.", "answer");
    await host.nextSubmitted();

    // The review's end hands the feature to the person: the model is told it is back in the repository.
    turn = await host.turn(MAIN_LOOP);
    expect(await ranOf(turn, "Edit", edit)).toEqual({
      ...edit,
      file_path: path.join(repo, ".worktrees", SLUG, "src", "x.test.ts"),
    });
    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ result: "", context: [main] });
    expect(await ranOf(turn, "Edit", edit)).toEqual(edit);
    expect(await shellOf(turn, "Bash", "git log")).toEqual({ command: "git log" });
    expect(await ranOf(turn, "EnterWorktree", { name: "another" })).toEqual({ name: "another" });
    await turn.end("Done.", "answer");
    // The worktree is still there, for the person to try the feature in and for the merge.
    expect(await bandWhen(session, [`🅵 ■■■■■◧□ uat · 1. ${SLUG}`, WORKTREE_LINE])).toEqual([
      `🅵 ■■■■■◧□ uat · 1. ${SLUG}`,
      WORKTREE_LINE,
    ]);
    expect(checkouts(session)).toEqual([".", WORKTREE]);

    // finish: the skill names the worktree; the feature's completion removes it, and its merged branch.
    await settle();
    await host.command("fy-next", NO_ARGS);
    const finish = await host.nextSubmitted();
    expect(finish).toBe(expectedSkill(session, SLUG, "fy-finish", NO_ARGS, FRESH));
    expect(finish).toContain(
      `branchPolicy: worktree\nbaseBranch: main\ncurrentBranch: main\nworktreePath: ${WORKTREE}\n`,
    );
    turn = await host.turn(MAIN_LOOP);
    expect(await shellOf(turn, "Bash", `git merge ${BRANCH}`)).toEqual({ command: `git merge ${BRANCH}` });
    expect(await ready(turn, NO_INPUT)).toEqual({ result: "" });
    await host.until("the word of the completion", () => host.toasts.at(-1) === `Feature "${SLUG}" completed.`);
    const done = [`🅵 ■■■■■■■ done · 1. ${SLUG}`];
    expect(await bandWhen(session, done)).toEqual(done);
    expect(checkouts(session)).toEqual(["."]);
    expect(fs.existsSync(path.join(repo, ".worktrees", SLUG))).toBe(false);
    expect(git(session, ["branch", "--format=%(refname:short)"])).toBe("main");

    // Nothing runs there any more.
    expect(await shellOf(turn, "Bash", "npm test")).toEqual({ command: "npm test" });
    expect(await ranOf(turn, "Edit", edit)).toEqual(edit);
    await turn.end("Done.", "answer");
    expect((await host.prompt("Thanks.", TYPED)).context).toEqual([]);
  }, 120_000);
});
