// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import * as path from "node:path";
import { describe, expect, test } from "vitest";
import { lastHostSessionFile } from "../../src/state/host-session-files.js";

/**
 * Hosts that share a data root track their sessions in one list. Each host resumes only the
 * sessions under its own sessions root (`<root>/<project>/<file>`).
 */
describe("lastHostSessionFile", () => {
  const piRoot = path.join(path.sep, "home", "user", ".pi", "agent", "sessions");
  const otherRoot = path.join(path.sep, "home", "user", ".other-host", "projects");
  const pi = (project: string, file: string): string => path.join(piRoot, project, file);
  const other = (project: string, file: string): string => path.join(otherRoot, project, file);

  test("an empty or missing list yields nothing", () => {
    expect(lastHostSessionFile(null, pi("proj", "now.jsonl"))).toBeUndefined();
    expect(lastHostSessionFile([], pi("proj", "now.jsonl"))).toBeUndefined();
  });

  test("without a current session file the last entry is returned", () => {
    expect(lastHostSessionFile([pi("proj", "a.jsonl"), other("proj", "b.jsonl")], null)).toBe(other("proj", "b.jsonl"));
  });

  test("a single-host list yields its last entry", () => {
    const files = [pi("proj", "a.jsonl"), pi("proj", "b.jsonl")];
    expect(lastHostSessionFile(files, pi("proj", "now.jsonl"))).toBe(pi("proj", "b.jsonl"));
  });

  test("entries of another project under the same sessions root count as the same host", () => {
    const files = [pi("proj", "a.jsonl"), pi("proj-worktree", "b.jsonl")];
    expect(lastHostSessionFile(files, pi("proj", "now.jsonl"))).toBe(pi("proj-worktree", "b.jsonl"));
  });

  test("a mixed list yields the last entry of the current host", () => {
    const files = [pi("proj", "a.jsonl"), other("proj", "b.jsonl"), pi("proj", "c.jsonl"), other("proj", "d.jsonl")];
    expect(lastHostSessionFile(files, pi("proj", "now.jsonl"))).toBe(pi("proj", "c.jsonl"));
    expect(lastHostSessionFile(files, other("proj", "now.jsonl"))).toBe(other("proj", "d.jsonl"));
  });

  test("a list with no entry of the current host yields nothing", () => {
    expect(lastHostSessionFile([other("proj", "a.jsonl")], pi("proj", "now.jsonl"))).toBeUndefined();
  });
});
