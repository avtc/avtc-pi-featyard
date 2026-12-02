// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What the plugin shows a person, and what it asks them.
 *
 * - **The band** above the prompt: the feature's line and the todo list's, as
 *   wide as the host draws the band.
 * - **The settings panes** of featyard, the todo list and the guardrail: what
 *   a change does, and the files a save writes.
 * - **A question with more options than the host's question takes**: it is
 *   asked in pages. The features `/fy-resume` offers and the base branch of a
 *   repository with many branches are such questions.
 * - **The pane of the features' state files**, which `/fy-resume` opens.
 * - **The notification** of a question nobody answered for half a minute.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { elementsIn, type FakeHost, type FakeTurn, rowsOf, shellRan } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { DUAL, expectedSkill, FRESH, NO_ARGS } from "./render-kit.js";
import {
  bandAtWhen,
  bandWhen,
  COLUMNS,
  closeSessions,
  commitRepo,
  leftAlone,
  type PlayedSession,
  reopen,
  startSession,
  startWith,
  stateFileOf,
  stateOf,
  writeSettings,
} from "./session-kit.js";
import { advance, CLEAN_REVIEW, callOwn, featureOf, MAIN_LOOP, NO_INPUT, ready, signalTurn } from "./turn-kit.js";

const FEATYARD = "avtc-pi-featyard";
const TODO = "avtc-pi-todo";
const GUARDRAIL = "avtc-pi-parallel-work-guardrail";
const INTERACTIVE = {};

const SLUG = "2026-01-05-ui-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;

/** How long a change in a pane is waited for. */
const SOON = { timeout: 10_000 };
const HALF_A_MINUTE_MS = 30_000;

function git(session: PlayedSession, args: string[]): string {
  return execFileSync("git", args, { cwd: session.repo, encoding: "utf8" }).trim();
}

/** The settings file of `extension` that is the project's, and the one that is the person's for every project. */
function settingsFiles(session: PlayedSession, extension: string): { project: string; global: string } {
  const name = `${extension}-settings.json`;
  return { project: path.join(session.repo, ".claude", name), global: path.join(session.configDir, name) };
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

/** The settings pane the command `command` opens: it is open once the command is served. Resolves to its id. */
async function settingsOpened(host: FakeHost, command: string): Promise<string> {
  const before = host.opens.length;
  expect(await host.command(command, "")).toEqual({ isHosts: false, text: null });
  expect(host.opens).toHaveLength(before + 1);
  return host.opens.at(-1)?.id ?? "";
}

/** The value the settings pane `id` shows for the setting `key`. */
async function shown(host: FakeHost, id: string, key: string): Promise<string | undefined> {
  return elementsIn(await host.drawPane(id, COLUMNS)).find((element) => element.key === key)?.label;
}

/** The person opens the value picker of the setting `key` in the settings pane `id`, and presses `label` in it. */
async function picked(host: FakeHost, id: string, key: string, label: string): Promise<void> {
  await host.press(id, key);
  const options = elementsIn(await host.drawPane(id, COLUMNS)).filter((element) => element.key?.startsWith("pick:"));
  const labels = options.map((element) => (element.label ?? "").replace("→", "").trim());
  expect(labels, `the values of ${key}`).toContain(label);
  await host.press(id, options[labels.indexOf(label)]?.key ?? "");
}

/** The person answers the questions that come with `answers`, one after another, and dismisses any further one. */
function answering(host: FakeHost, answers: string[]): void {
  const left = [...answers];
  host.answers.ask = async () => {
    const next = left.shift();
    if (next === undefined) throw new Error("dismissed");
    return next;
  };
}

/** The person dismisses every question. */
function dismissing(host: FakeHost): void {
  answering(host, []);
}

afterEach(closeSessions);

describe("the band", () => {
  const LONG_SLUG = "2026-01-05-a-feature-with-quite-a-long-name-for-the-band";
  const PLAN_DOC = `.featyard/task-plans/${LONG_SLUG}-task-plan.md`;
  const TASK = "1 The reader of the incoming mail that sorts it by sender";
  const ITEMS = [
    { name: "Read the file that holds the mail of the day, sender by sender", details: "Open it." },
    { name: "Write the file", details: "Flush." },
  ];
  const TODO_LINE = "TODO: 0/2 ▶ 1: Read the file that holds the mail of the day, sender by sender";

  /** A feature in its implementation, with a task and a todo list in work. Resolves to the running turn. */
  async function atWork(host: FakeHost): Promise<FakeTurn> {
    await host.skill("fy-implement", PLAN_DOC);
    const turn = await host.turn(MAIN_LOOP);
    await advance(turn, { taskToActivate: TASK });
    await callOwn(turn, "mcp__featyard__todo_init", { items: ITEMS });
    return turn;
  }

  const NARROW = "🅵 ■■◧□□□□ implement · 1. 2026-01…he-band ▶ 1 The r… sender";
  /** The todo list's line is handed over whole: in a band too narrow for it, the host cuts it at the edge. */
  const TODO_ROWS = [TODO_LINE];
  const MIDDLE = "🅵 ■■◧□□□□ implement · 1. 2026-01-05-a-feat…name-for-the-band ▶ 1 The reader of t…orts it by sender";
  const WIDE = `🅵 ■■◧□□□□ implement · 1. ${LONG_SLUG} ▶ ${TASK}`;

  it.each([
    [60, NARROW, TODO_ROWS],
    [100, MIDDLE, [TODO_LINE]],
    [160, WIDE, [TODO_LINE]],
  ])("at %i columns has the feature's line, with its card's number, and the todo list's", async (columns, line, todo) => {
    const session = await startSession({ columns });
    await atWork(session.host);

    const band = await bandAtWhen(session, columns, [line, ...todo]);
    expect(band).toEqual([line, ...todo]);
    // The feature's line is no wider than the band: its names give way in their middle.
    expect(visibleWidth(line), line).toBeLessThanOrEqual(columns);
  });

  it("is drawn for the new width once the terminal is another width", async () => {
    const session = await startSession({ columns: 160 });
    const { host } = session;
    const turn = await atWork(host);
    expect(await bandAtWhen(session, 160, [WIDE, TODO_LINE])).toEqual([WIDE, TODO_LINE]);

    // The host draws the band narrower: the plugin learns of the width with the next thing it serves.
    await host.band(60);
    await turn.call("Read", { file_path: path.join(session.repo, "README.md") }, { result: "read" });
    expect(await bandAtWhen(session, 60, [NARROW, ...TODO_ROWS])).toEqual([NARROW, ...TODO_ROWS]);
    await turn.end("Done.", "answer");
  });
});

describe("featyard's settings pane", () => {
  const TABS = ["Workflow", "Review", "Kanban & Auto-Agent", "Limits & Concurrency", "Artifacts", "Guardrails"];
  const REVIEW_TAB = "settings-tab-1";
  const LIMITS_TAB = "settings-tab-3";

  it("opens with the command, clamps a change, and saves where the host keeps the person's settings", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    const id = await settingsOpened(host, "fy-settings");
    expect(host.opens[0]?.title).toBe("Featyard Settings · avtc-pi-featyard");
    const tree = await host.drawPane(id, COLUMNS);
    const tabs = elementsIn(tree).filter((element) => element.key?.startsWith("settings-tab-"));
    expect(tabs.map((tab) => (tab.label ?? "").replace("▸", "").trim())).toEqual(TABS);
    expect(await shown(host, id, "branchPolicy")).toBe("current-branch");

    // More researchers at the least than at the most: the least gives way.
    await host.press(id, LIMITS_TAB);
    expect([await shown(host, id, "researcherMinInstances"), await shown(host, id, "researcherMaxInstances")]).toEqual([
      "1",
      "3",
    ]);
    await picked(host, id, "researcherMinInstances", "5");
    await expect.poll(() => shown(host, id, "researcherMinInstances"), SOON).toBe("3");
    expect(await shown(host, id, "researcherMaxInstances")).toBe("3");

    // A save writes the project's file under the project's `.claude`, the person's under the host's config folder.
    const files = settingsFiles(session, FEATYARD);
    expect([fs.existsSync(files.project), fs.existsSync(files.global)]).toEqual([false, false]);
    await host.press(id, "settings-save-project");
    await host.until("the project's file", () => fs.existsSync(files.project));
    expect(readJson(files.project)).toMatchObject({ researcherMinInstances: 3, researcherMaxInstances: 3 });
    expect(fs.existsSync(files.global)).toBe(false);
    await host.press(id, "settings-save-global");
    await host.until("the person's file", () => fs.existsSync(files.global));
    expect(readJson(files.global)).toMatchObject({ researcherMinInstances: 3 });
    // The toast follows the write: under load it lands a moment after the file.
    await host.until("the save's toast", () => host.toasts.length >= 2);
    expect(host.toasts).toEqual(["Settings saved to project.", "Settings saved as global default."]);
    // Nothing of it is pi's: the home folder stays as it was.
    expect(fs.readdirSync(session.home)).toEqual([]);

    await host.press(id, "settings-close");
    await host.until("the pane closed", () => !host.panes.has(id));

    // The next process of the project starts with what was saved.
    const next = await reopen(session, INTERACTIVE);
    await next.host.start("startup");
    const again = await settingsOpened(next.host, "fy-settings");
    await next.host.press(again, LIMITS_TAB);
    expect(await shown(next.host, again, "researcherMinInstances")).toBe("3");
  });

  it("a change of the reviewers' dispatch mode reaches the review the model is told of next", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    await signalTurn(host, NO_INPUT);
    const review = (mode: string): string => expectedSkill(session, SLUG, "fy-design-review", NO_ARGS, mode);
    expect(review(DUAL)).not.toBe(review(FRESH));
    expect(await host.skill("fy-design-review", NO_ARGS)).toBe(review(DUAL));

    const id = await settingsOpened(host, "fy-settings");
    await host.press(id, REVIEW_TAB);
    await picked(host, id, "planReviewSubagentsMode", FRESH);
    await expect.poll(() => shown(host, id, "planReviewSubagentsMode"), SOON).toBe(FRESH);

    // The phase is the same one: the change alone made the reviewers fresh ones.
    expect(await host.skill("fy-design-review", NO_ARGS)).toBe(review(FRESH));
    // The change is the session's until it is saved.
    const files = settingsFiles(session, FEATYARD);
    expect([fs.existsSync(files.project), fs.existsSync(files.global)]).toEqual([false, false]);
  });
});

describe("the settings panes of the todo list and of the guardrail", () => {
  it("the todo list's changes when a completed item compacts, and saves it to the project", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    const id = await settingsOpened(host, "todo-settings");
    expect(host.opens[0]?.title).toBe("Todo Settings · avtc-pi-todo");
    expect(await shown(host, id, "todoItemCompleteContextCompact")).toBe("none");

    await picked(host, id, "todoItemCompleteContextCompact", "compact");
    await expect.poll(() => shown(host, id, "todoItemCompleteContextCompact"), SOON).toBe("compact");
    await host.press(id, "settings-save-project");
    const files = settingsFiles(session, TODO);
    await host.until("the project's file", () => fs.existsSync(files.project));
    expect(readJson(files.project)).toEqual({ todoItemCompleteContextCompact: "compact" });
    expect(fs.existsSync(files.global)).toBe(false);
  });

  it("the guardrail's changes how the guardrail answers at once, and saves it for every project", async () => {
    const session = await startSession(INTERACTIVE);
    const { host } = session;
    dismissing(host);
    const stash = "Stash operations share a repo-wide ref — disruptive to parallel agents";
    const turn = await host.turn(MAIN_LOOP);
    const stashed = async (): Promise<unknown> =>
      (await turn.call("Bash", { command: "git stash" }, shellRan(0, "Saved."))).answer;
    // The guardrail asks; a dismissed question blocks.
    expect(await stashed()).toEqual({ deny: stash });
    expect(host.asks).toHaveLength(1);

    const id = await settingsOpened(host, "parallel-work-guardrail-settings");
    expect(host.opens[0]?.title).toBe("Parallel Work Guardrail Settings · avtc-pi-parallel-work-guardrail");
    expect(await shown(host, id, "parallelWorkGuardrail")).toBe("Ask");
    await picked(host, id, "parallelWorkGuardrail", "Off");
    await expect.poll(() => shown(host, id, "parallelWorkGuardrail"), SOON).toBe("Off");

    expect(await stashed()).toEqual(shellRan(0, "Saved."));
    expect(host.asks).toHaveLength(1);
    await host.press(id, "settings-save-global");
    const files = settingsFiles(session, GUARDRAIL);
    await host.until("the person's file", () => fs.existsSync(files.global));
    expect(readJson(files.global)).toEqual({ parallelWorkGuardrail: "off" });
    expect(fs.existsSync(files.project)).toBe(false);
    await turn.end("Done.", "answer");
  });
});

describe("/fy-resume", () => {
  /** The features of other days, as their state files name them. */
  const OTHERS = [2, 3, 4, 6, 7].map((day) => `2026-01-0${day}-feature-of-day-${day}`);
  const ALL = [...OTHERS.slice(0, 3), SLUG, ...OTHERS.slice(3)];
  const offered = (slug: string): string => `Continue: ${slug} — design`;
  const FOUND = "Found 6 active features:";
  const MORE = "More…";
  const SKIP = "Skip";
  const MANAGE = "Manage state files";
  const PAGES = [
    { question: FOUND, options: [...ALL.slice(0, 3).map(offered), MORE] },
    { question: FOUND, options: [...ALL.slice(3).map(offered), MORE] },
    { question: FOUND, options: [SKIP, MANAGE] },
  ];
  const IN_DESIGN = (slug: string): string[] => [`🅵 ◧□□□□□□ design · ${slug}`];

  /** A session with a feature in its design, and five more features of other days in the project's store. */
  async function withSixFeatures(): Promise<PlayedSession> {
    const session = await startSession({ columns: COLUMNS });
    await session.host.skill("fy-design", DESIGN_DOC);
    const own = featureOf(session, SLUG);
    for (const slug of OTHERS) {
      const other = { ...own, featureSlug: slug, featureId: null, sessionFiles: [] };
      fs.writeFileSync(stateFileOf(session, slug), JSON.stringify(other));
    }
    return session;
  }

  it("offers six features in pages of three, and loads the one picked on a later page", async () => {
    const session = await withSixFeatures();
    const { host } = session;
    const [picked] = OTHERS.slice(3);
    answering(host, [MORE, offered(picked ?? "")]);

    await host.command("fy-resume", "");

    expect(host.asks).toEqual(PAGES.slice(0, 2));
    expect(host.toasts).toEqual([`Loaded workflow: ${picked} (design)`]);
    expect(await bandWhen(session, IN_DESIGN(picked ?? ""))).toEqual(IN_DESIGN(picked ?? ""));
  });

  it("takes the number of an option, counted over all pages, typed in the place of a label", async () => {
    const session = await withSixFeatures();
    const { host } = session;
    answering(host, ["2"]);

    await host.command("fy-resume", "");

    expect(host.asks).toEqual(PAGES.slice(0, 1));
    expect(host.toasts).toEqual([`Loaded workflow: ${ALL[1]} (design)`]);
  });

  it("loads nothing when the person skips, or dismisses the question", async () => {
    const session = await withSixFeatures();
    const { host } = session;
    const own = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];

    answering(host, [MORE, MORE, SKIP]);
    await host.command("fy-resume", "");
    expect(host.asks).toEqual(PAGES);
    dismissing(host);
    await host.command("fy-resume", "");
    expect(host.asks).toEqual([...PAGES, ...PAGES.slice(0, 1)]);

    expect(host.toasts).toEqual([]);
    expect(await bandWhen(session, own)).toEqual(own);
  });

  it("needs a person at the prompt", async () => {
    const { host } = await startSession({ isInteractive: false });
    await host.command("fy-resume", "");
    await host.until("the refusal", () => host.toasts.length === 1);
    expect(host.toasts).toEqual(["Error: /fy-resume requires interactive mode."]);
    expect(host.asks).toEqual([]);
  });

  describe("the pane of the state files", () => {
    const RULE = "─".repeat(COLUMNS);
    /** The pane's rows with the cursor on the row `cursor` of the list, and the features `checked` ticked. */
    function paneRows(features: string[], cursor: number, checked: string[]): string[] {
      const at = (row: number): string => (row === cursor ? ">" : " ");
      return [
        RULE,
        " Manage state files",
        " ",
        ...features.map((slug, row) => `${at(row)} [${checked.includes(slug) ? "✓" : " "}] ${slug} — design`),
        " ",
        `${at(features.length)} [${checked.length === features.length ? "Deselect All" : "Select All"}]`,
        " ",
        " Actions:",
        `${at(features.length + 1)} [Mark completed]`,
        `${at(features.length + 2)} [Delete]`,
        " ",
        RULE,
        " ↑↓ navigate · Space toggle · Enter confirm · Esc back",
        " ",
        "[↑][↓][Space][Enter][Esc]",
      ];
    }

    /**
     * `/fy-resume` runs, and the person goes to the pane through the `pages` before it; `after`
     * is what they answer once the pane is closed. The command is served once its pane is open.
     * Resolves to the pane's id.
     */
    async function managing(host: FakeHost, pages: string[], after: string[]): Promise<string> {
      const before = host.opens.length;
      answering(host, [...pages, MANAGE, ...after]);
      await host.command("fy-resume", "");
      expect(host.opens).toHaveLength(before + 1);
      return host.opens.at(-1)?.id ?? "";
    }

    const drawn = async (host: FakeHost, id: string): Promise<string[]> => rowsOf(await host.drawPane(id, COLUMNS));

    /** The person presses `keys` in the pane `id`, one after another. */
    async function pressing(host: FakeHost, id: string, keys: string[]): Promise<void> {
      for (const key of keys) await host.press(id, `pane-key-${key}`);
    }

    it("lists the features, moves with the arrows, ticks with Space, and Esc goes back to the question", async () => {
      const session = await withSixFeatures();
      const { host } = session;
      const id = await managing(host, [MORE, MORE], [MORE, MORE, SKIP]);
      expect(host.opens.at(-1)?.title).toBe("featyard");
      expect(await drawn(host, id)).toEqual(paneRows(ALL, 0, []));

      await pressing(host, id, ["space", "down", "down", "space"]);
      await expect.poll(() => drawn(host, id), SOON).toEqual(paneRows(ALL, 2, [ALL[0] ?? "", ALL[2] ?? ""]));
      await pressing(host, id, ["up", "up", "up"]);
      await expect.poll(() => drawn(host, id), SOON).toEqual(paneRows(ALL, 8, [ALL[0] ?? "", ALL[2] ?? ""]));

      await pressing(host, id, ["escape"]);
      // Nothing was done to the features: all six are offered again.
      await host.until("the question again", () => host.asks.length === 2 * PAGES.length);
      expect(host.panes.has(id)).toBe(false);
      expect(host.asks).toEqual([...PAGES, ...PAGES]);
      expect(ALL.map((slug) => stateOf(session, slug)?.completedAt)).toEqual(ALL.map(() => null));
    });

    it("deletes the ticked features' files, and marks the ticked features completed", async () => {
      const session = await withSixFeatures();
      const { host } = session;
      const [first, second, ...rest] = ALL;

      // The first two are ticked and deleted: four are left to offer.
      const deleting = await managing(host, [MORE, MORE], [SKIP]);
      await pressing(host, deleting, ["space", "down", "enter", ...ALL.map(() => "down"), "down", "enter"]);
      await host.until("the question again", () => host.asks.length === PAGES.length + 1);
      expect(host.asks.at(-1)).toEqual({
        question: "Found 4 active features:",
        options: [...rest.slice(0, 3).map(offered), MORE],
      });
      expect([stateOf(session, first ?? ""), stateOf(session, second ?? "")]).toEqual([null, null]);

      // The rest are ticked with one press and marked completed: nothing is left to offer.
      const id = await managing(host, [], []);
      expect(await drawn(host, id)).toEqual(paneRows(rest, 0, []));
      await pressing(host, id, [...rest.map(() => "down"), "space"]);
      await expect.poll(() => drawn(host, id), SOON).toEqual(paneRows(rest, rest.length, rest));
      await pressing(host, id, ["down", "enter"]);
      await host.until("the word that nothing is left", () => host.toasts.length === 1);
      expect(rest.map((slug) => typeof stateOf(session, slug)?.completedAt)).toEqual(rest.map(() => "string"));
      expect(host.toasts).toEqual(["No active workflows found."]);
    });
  });
});

describe("the base branch of a repository with many branches", () => {
  const SELECT = "Select the base branch for this project:";
  const OWN = "Type your own...";
  const WHERE = "Save base branch setting where?";
  const FOR_PROJECT = "Project settings (persists for all sessions)";
  const FOR_SESSION = "This session only";
  const ASKED = [
    { question: SELECT, options: ["develop", "main", "master", "More…"] },
    { question: SELECT, options: ["topic", OWN] },
    { question: "Enter base branch name:", options: ["main", "Cancel"] },
    { question: WHERE, options: [FOR_PROJECT, FOR_SESSION] },
  ];

  /**
   * A session whose features are implemented in worktrees, in a repository with the branches
   * `main`, `master`, `develop`, `release` and `topic`, which is checked out. `release` is a
   * commit behind the others. Resolves with the feature at the turn whose signal starts the
   * implementation.
   */
  async function beforeImplement(): Promise<{ session: PlayedSession; turn: FakeTurn }> {
    const session = await startWith(INTERACTIVE, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, { branchPolicy: "worktree" });
    });
    git(session, ["branch", "release"]);
    commitRepo(session);
    for (const branch of ["master", "develop"]) git(session, ["branch", branch]);
    git(session, ["checkout", "--quiet", "-b", "topic"]);
    const { host } = session;
    await host.skill("fy-design", DESIGN_DOC);
    for (const signal of [NO_INPUT, CLEAN_REVIEW, NO_INPUT]) await signalTurn(host, signal);
    return { session, turn: await host.turn(MAIN_LOOP) };
  }

  it.each([
    ["for the project", FOR_PROJECT, { baseBranch: "release" }],
    ["for the session", FOR_SESSION, null],
  ])("is asked for in pages, and a name the person types is the base, kept %s", async (_where, where, saved) => {
    const { session, turn } = await beforeImplement();
    const { host } = session;
    const before = host.asks.length;
    answering(host, ["More…", OWN, "release", where]);

    expect(await ready(turn, CLEAN_REVIEW)).toMatchObject({ result: "" });

    // One round of questions: the name is kept, and the worktree is made from it.
    expect(host.asks.slice(before)).toEqual(ASKED);
    const { baseBranch, worktreePath } = featureOf(session, SLUG).git;
    expect(baseBranch).toBe("release");
    expect(git(session, ["-C", worktreePath ?? "", "rev-parse", "HEAD"])).toBe(git(session, ["rev-parse", "release"]));
    expect(git(session, ["rev-parse", "release"])).not.toBe(git(session, ["rev-parse", "main"]));
    const { project } = settingsFiles(session, FEATYARD);
    expect(fs.existsSync(project) ? readJson(project) : null).toEqual(saved);
    await turn.end("Done.", "answer");
  });

  it("is not guessed when the person dismisses the question: the signal is refused, and no worktree is made", async () => {
    const { session, turn } = await beforeImplement();
    const { host } = session;
    const before = host.asks.length;
    dismissing(host);

    expect(await ready(turn, CLEAN_REVIEW)).toEqual({ deny: "Base branch selection cancelled" });

    expect(host.asks.slice(before)).toEqual(ASKED.slice(0, 1));
    expect(git(session, ["worktree", "list", "--porcelain"]).match(/^worktree /gm)).toHaveLength(1);
    await turn.end("Done.", "answer");
  });
});

describe("a question nobody answers", () => {
  it("is told by a notification after half a minute, the workflow's question and the guardrail's alike", async () => {
    // The workflow's question: the base branch, at the start of an implementation in a worktree.
    const workflow = await startWith(INTERACTIVE, (opened) => {
      commitRepo(opened);
      writeSettings(opened, FEATYARD, { branchPolicy: "worktree" });
    });
    await workflow.host.skill("fy-design", DESIGN_DOC);
    for (const signal of [NO_INPUT, CLEAN_REVIEW, NO_INPUT]) await signalTurn(workflow.host, signal);
    const asked = workflow.host.asks.length;
    leftAlone(workflow.host);
    const starting = await workflow.host.turn(MAIN_LOOP);
    void ready(starting, CLEAN_REVIEW);

    // The guardrail's question: a command that disturbs the agents working beside this one.
    const guarded = await startSession(INTERACTIVE);
    leftAlone(guarded.host);
    const turn = await guarded.host.turn(MAIN_LOOP);
    void turn.call("Bash", { command: "git stash" }, shellRan(0, "Saved."));

    await workflow.host.until("the workflow's question", () => workflow.host.asks.length === asked + 1);
    await guarded.host.until("the guardrail's question", () => guarded.host.asks.length === 1);
    expect([workflow.host.notifications, guarded.host.notifications]).toEqual([[], []]);

    await new Promise((resolve) => setTimeout(resolve, HALF_A_MINUTE_MS));
    await workflow.host.until("the workflow's notification", () => workflow.host.notifications.length === 1);
    await guarded.host.until("the guardrail's notification", () => guarded.host.notifications.length === 1);
    // What the question is about, the feature, and the model's last words before it.
    expect(workflow.host.notifications).toEqual([
      { title: "workflow", text: `base branch selection • ${SLUG} • Done.` },
    ]);
    expect(guarded.host.notifications).toEqual([
      {
        title: "guardrail",
        text: "Stash operations share a repo-wide ref — disruptive to parallel agents: git stash. Allow?",
      },
    ]);
  }, 120_000);
});
