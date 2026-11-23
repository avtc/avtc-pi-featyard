// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The kanban board in a session of the host: its server and who shares it,
 * the cards the model and a person's features put on it, and the titles the
 * host's model writes for it.
 */

import fs from "node:fs";
import path from "node:path";
import type { FakeHost } from "avtc-claude-pi-bridge/testing";
import { afterEach, describe, expect, it } from "vitest";
import { boardAt, freePort, openBoard, requestBoard, tokenFile } from "./board-kit.js";
import {
  closeSessions,
  commitRepo,
  openBeside,
  openOtherProject,
  openSession,
  type PlayedSession,
  startSession,
} from "./session-kit.js";
import { CLEAN_REVIEW, callOwn, flyPlanToReview, MAIN_LOOP, NO_INPUT, ready, settle, signalTurn } from "./turn-kit.js";

const ADD_TO_BACKLOG = "mcp__featyard__add_to_backlog";
const SLUG = "2026-01-05-board-suite";
const DESIGN_DOC = path.join(".featyard", "designs", `${SLUG}-design.md`);
const TASK = "1 The reader";
const WRITTEN = { result: "written" };
const NO_TOKEN = null;

/** What the model answers a request for a title, or for a title and a description, with. */
function titled(host: FakeHost, answer: Record<string, string> | null): void {
  host.answers.complete = async () => ({ isAnswered: true, text: answer === null ? "" : JSON.stringify(answer) });
}

/** The design document of `slug` is in the repository, as a tool that ran leaves it. */
function onDisk(session: PlayedSession, slug: string, text: string): string {
  const file = path.join(session.repo, ".featyard", "designs", `${slug}-design.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/** A turn in which the model writes the design document of `slug`: the feature starts. */
async function designWritten(session: PlayedSession, slug: string): Promise<void> {
  const turn = await session.host.turn(MAIN_LOOP);
  const file = path.join(session.repo, ".featyard", "designs", `${slug}-design.md`);
  await turn.call("Write", { file_path: file, content: "# A design\n" }, WRITTEN);
  await turn.end("Done.", "answer");
}

/** A turn in which the model adds a card; resolves to what the tool answers. */
async function added(host: FakeHost, slug: string, title: string): Promise<unknown> {
  const turn = await host.turn(MAIN_LOOP);
  const answer = await callOwn(turn, ADD_TO_BACKLOG, { slug, title, description: "What it is about." });
  await turn.end("Done.", "answer");
  return answer.result;
}

afterEach(closeSessions);

describe("the board", () => {
  it("is served at the address the person is told, to who has its token", async () => {
    const session = await startSession({});
    const { host } = session;

    const board = await openBoard(session);

    expect(host.toasts).toEqual([`Kanban board: http://localhost:${board.port}?project=1`]);
    const page = await requestBoard(board.port, NO_TOKEN, "GET", "/", null);
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>Kanban Board</title>");
    expect((await requestBoard(board.port, NO_TOKEN, "GET", "/app.js", null)).status).toBe(200);
    // The repository is the board's project.
    expect(await board.request("GET", "/api/projects", null)).toMatchObject({
      status: 200,
      body: [{ id: 1, name: "repo" }],
    });
    // The token is kept under the data root; without it the board's data is closed.
    expect(fs.existsSync(tokenFile(session))).toBe(true);
    const closed = { status: 401, body: { error: "Unauthorized" } };
    expect(await requestBoard(board.port, NO_TOKEN, "GET", "/api/projects", null)).toEqual(closed);
    expect(await requestBoard(board.port, "not-the-token", "GET", "/api/projects", null)).toEqual(closed);
  });

  it("is started once in a conversation, and again after the person clears it: the first one serves on", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);
    await board.add("backlog", "2026-01-06-kept", "Kept", "About it.");
    expect((await openBoard(session)).port).toBe(board.port);

    await host.replace("clear", null);
    const again = await openBoard(session);

    // Another server, of the same data; the page a person has open goes on with the first one.
    expect(again.port).not.toBe(board.port);
    expect(await again.lanes()).toEqual({ backlog: ["2026-01-06-kept"] });
    expect(await board.lanes()).toEqual({ backlog: ["2026-01-06-kept"] });
    titled(host, { title: "A mail sorter" });
    const asked = { description: "A thing that sorts the mail." };
    expect(await again.request("POST", "/api/generate-title", asked)).toEqual({
      status: 200,
      body: { title: "A mail sorter" },
    });
    expect(await board.request("POST", "/api/generate-title", asked)).toEqual({
      status: 200,
      body: { title: "A mail sorter" },
    });
  });

  it("is at the port the person sets, and a second session of the project joins it", async () => {
    const first = openSession({});
    const port = await freePort();
    boardAt(first, port);
    await first.host.start("startup");
    const board = await openBoard(first);
    expect(board.port).toBe(port);

    const second = openBeside(first, {});
    await second.host.start("startup");
    const joined = await openBoard(second);

    expect(second.host.toasts).toEqual([
      `Connected to existing kanban server on port ${port}`,
      `Kanban board: http://localhost:${port}?project=1`,
    ]);
    // One board: a card of the second session is on the first one's.
    await added(second.host, "2026-01-06-from-the-second", "From the second");
    expect(await board.lanes()).toEqual({ backlog: ["2026-01-06-from-the-second"] });
    expect(await joined.lanes()).toEqual({ backlog: ["2026-01-06-from-the-second"] });
  });

  it("is one for every project under the data root, each session serving it", async () => {
    const first = await startSession({});
    const board = await openBoard(first);
    await added(first.host, "2026-01-06-of-the-first", "Of the first");

    const other = openOtherProject(first, {});
    await other.host.start("startup");
    const others = await openBoard(other);
    await added(other.host, "2026-01-07-of-the-other", "Of the other");

    // A server of its own, a project of its own, and the same data.
    expect(others.port).not.toBe(board.port);
    expect(others.project).toBe(2);
    expect(await others.request("GET", "/api/projects", null)).toMatchObject({
      body: [
        { id: 2, name: "other" },
        { id: 1, name: "repo" },
      ],
    });
    expect(await others.lanes()).toEqual({ backlog: ["2026-01-07-of-the-other"] });
    expect(await others.request("GET", "/api/board/1", null)).toMatchObject({
      body: { backlog: [{ slug: "2026-01-06-of-the-first" }] },
    });
  });
});

describe("a card", () => {
  it("is added to the backlog by the model, once for a slug", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);

    expect(await added(host, "2026-01-06-later", "A later thing")).toBe(
      [
        "Feature added to backlog:",
        "- ID: 1",
        "- Title: A later thing",
        "- Slug: 2026-01-06-later",
        "- Lane: backlog",
        "",
        "Move it to the design lane to have the auto-designer pick it up, or start a design session manually.",
      ].join("\n"),
    );
    expect(await board.card("2026-01-06-later")).toMatchObject({
      lane: "backlog",
      title: "A later thing",
      description:
        "Important: content generated by LLM, based on user description — research and reask user regarding every section and nuances\n\nWhat it is about.",
      locked_by_session: null,
    });

    expect(await added(host, "2026-01-06-later", "The same thing")).toBe(
      'A feature with slug "2026-01-06-later" already exists (ID: 1, lane: backlog). Not creating duplicate.',
    );
    expect(await board.lanes()).toEqual({ backlog: ["2026-01-06-later"] });
  });

  it("of a feature a person starts is named by the feature's slug while its document is not written", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);

    await designWritten(session, "2026-01-06-sorted-mail");

    expect(await board.card("2026-01-06-sorted-mail")).toMatchObject({
      lane: "design",
      title: "Sorted Mail",
      description: null,
      design_doc: ".featyard/designs/2026-01-06-sorted-mail-design.md",
      locked_by_session: "session:2026-01-06-sorted-mail",
    });
    expect(host.completions).toEqual([]);
  });

  it("of a feature a person starts from its plan is made in progress, named by the feature's slug", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);

    await host.skill("fy-implement", ".featyard/task-plans/2026-01-06-sorted-mail-task-plan.md");

    expect(await board.card("2026-01-06-sorted-mail")).toMatchObject({
      lane: "in-progress",
      title: "Sorted Mail",
      description: null,
      design_doc: null,
      locked_by_session: "session:2026-01-06-sorted-mail",
    });
    expect(host.completions).toEqual([]);
  });

  it("of a feature whose document is there is named by the host's model", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);
    titled(host, { title: "Mail sorted by sender", description: "Sorts the mail." });
    const doc = onDisk(session, "2026-01-06-mail-sorter", "# The mail sorter\n\nIt sorts the mail by its sender.\n");

    const turn = await host.turn(MAIN_LOOP);
    await turn.call("Edit", { file_path: doc, old_string: "sender", new_string: "senders" }, WRITTEN);
    await turn.end("Done.", "answer");

    expect(await board.card("2026-01-06-mail-sorter")).toMatchObject({
      lane: "design",
      title: "Mail sorted by sender",
      description: "Sorts the mail.",
    });
    expect(host.completions).toHaveLength(1);
    expect(host.completions[0]?.prompt).toContain(
      "<content># The mail sorter\n\nIt sorts the mail by its sender.\n</content>",
    );
  });

  it("is named by its document's heading and first paragraph when the model names nothing", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);
    titled(host, null);
    const doc = onDisk(session, "2026-01-06-letter-box", "# The letter box\n\nIt keeps the letters.\n");

    const turn = await host.turn(MAIN_LOOP);
    await turn.call("Edit", { file_path: doc, old_string: "letters", new_string: "mail" }, WRITTEN);
    await turn.end("Done.", "answer");

    expect(await board.card("2026-01-06-letter-box")).toMatchObject({
      title: "The letter box",
      description: "It keeps the letters.",
    });
    expect(host.completions).toHaveLength(1);
  });

  it("gets a title from the host's model when the board's page asks for one", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);
    const asked = { description: "A thing that sorts the mail." };

    titled(host, { title: "A mail sorter" });
    expect(await board.request("POST", "/api/generate-title", asked)).toEqual({
      status: 200,
      body: { title: "A mail sorter" },
    });
    expect(host.completions).toHaveLength(1);
    expect(host.completions[0]?.prompt).toContain("<description>A thing that sorts the mail.</description>");

    // A model that names nothing: the page is told, and takes its own way.
    titled(host, null);
    expect(await board.request("POST", "/api/generate-title", asked)).toEqual({
      status: 500,
      body: { error: "Title generation failed" },
    });
  });

  it("follows the feature a person works on, from its design to done", async () => {
    const session = openSession({});
    commitRepo(session);
    const { host } = session;
    await host.start("startup");
    const board = await openBoard(session);

    // The design: the card is the session's.
    await host.skill("fy-design", DESIGN_DOC);
    await designWritten(session, SLUG);
    expect(await board.lanes()).toEqual({ design: [SLUG] });
    expect((await board.card(SLUG)).locked_by_session).toBe(`session:${SLUG}`);

    // The design is done: the card waits for the approval, and is nobody's.
    for (const signal of [NO_INPUT, CLEAN_REVIEW]) await signalTurn(host, signal);
    expect(await board.lanes()).toEqual({ "design-approval": [SLUG] });
    expect((await board.card(SLUG)).locked_by_session).toBeNull();

    // The hand-over to the person.
    await flyPlanToReview(host, TASK);
    const turn = await host.turn(MAIN_LOOP);
    await ready(turn, CLEAN_REVIEW);
    await turn.end("Done.", "answer");
    await settle();
    expect(await board.lanes()).toEqual({ uat: [SLUG] });

    // The finish.
    await host.command("fy-next", "");
    await host.nextSubmitted();
    const last = await host.turn(MAIN_LOOP);
    await ready(last, NO_INPUT);
    await last.end("Done.", "answer");
    await settle();
    expect(await board.lanes()).toEqual({ done: [SLUG] });
  });

  it("is released by the person's command", async () => {
    const session = await startSession({});
    const { host } = session;
    const board = await openBoard(session);
    await designWritten(session, "2026-01-06-held");
    const { id } = await board.card("2026-01-06-held");

    await host.command("fy-kanban-release", String(id));
    await host.until("the release", () => host.toasts.length > 1);
    expect((await board.card("2026-01-06-held")).locked_by_session).toBeNull();

    await host.command("fy-kanban-release", "the card");
    await host.until("the refusal", () => host.toasts.length > 2);
    expect(host.toasts.slice(1)).toEqual([
      `Feature ${id} lock released`,
      "Warning: Usage: /fy-kanban-release <feature-id>",
    ]);
  });
});
