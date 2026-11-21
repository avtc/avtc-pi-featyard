// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test, vi } from "vitest";
import { KanbanDatabase } from "../../../src/kanban/data/kanban-database.js";

/**
 * Several sessions open one kanban database file. A statement that runs before the
 * busy timeout is set fails at once with "database is locked" when another connection
 * holds the file at that moment, so the timeout must be the first statement of an open.
 */
describe("kanban database open", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  test("the busy timeout is set before any other statement", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fy-kanban-open-"));
    dirs.push(dir);
    const statements: string[] = [];
    const exec = DatabaseSync.prototype.exec;
    vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql: string) {
      statements.push(sql);
      return exec.call(this, sql);
    });

    const db = await KanbanDatabase.create(dir);
    db.close();

    expect(statements[0]).toBe("PRAGMA busy_timeout = 5000");
    expect(statements).toContain("PRAGMA journal_mode = WAL");
    expect(statements.indexOf("PRAGMA busy_timeout = 5000")).toBeLessThan(
      statements.indexOf("PRAGMA journal_mode = WAL"),
    );
  });
});
