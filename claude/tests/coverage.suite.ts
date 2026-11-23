// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The emulation coverage gate: everything the hosted extensions use of pi's
 * extension API is either emulated by the bridge or allowed here with a reason.
 *
 * The scan reads the sources the plugin's `engine.config.json` hosts, as they
 * lie in `claude/node_modules`; it runs none of them. A use that is neither
 * emulated nor allowed is told with its file and line.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Allowance, type CoverageReport, scanPlugin, type Use } from "avtc-claude-pi-bridge/testing";
import { describe, expect, it } from "vitest";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const ALLOW_FILE = fileURLToPath(new URL("./coverage.allow.json", import.meta.url));
const NOTHING_ALLOWED: Allowance = {};
const HOSTED_PACKAGES = ["avtc-pi-featyard", "avtc-pi-todo", "avtc-pi-parallel-work-guardrail"];
const LINE_OFFSET = 1;

const allowed = JSON.parse(readFileSync(ALLOW_FILE, "utf8")) as Allowance;

/** A use as a person reads it: where it is, and what it is. */
function told(use: Use): string {
  return `${path.relative(PLUGIN, use.file)}:${use.line} ${use.member}`;
}

/** The source line a use points at. */
function lineOf(use: Use): string {
  return readFileSync(use.file, "utf8").split(/\r?\n/)[use.line - LINE_OFFSET] ?? "";
}

/** The last name of a member: `refresh` of `__piCtx.refresh`. */
function lastName(member: string): string {
  return member.slice(member.lastIndexOf(".") + LINE_OFFSET);
}

/** The folders of `node_modules` packages the scan read files of. */
function packagesOf(report: CoverageReport): string[] {
  const found = new Set<string>();
  for (const file of report.files) {
    const parts = file.split(path.sep);
    const at = parts.lastIndexOf("node_modules");
    const name = parts[at + LINE_OFFSET];
    if (name !== undefined) found.add(name);
  }
  return [...found].sort();
}

describe("the emulation coverage of the hosted extensions", () => {
  const report = scanPlugin(PLUGIN, allowed);
  const bare = scanPlugin(PLUGIN, NOTHING_ALLOWED);

  it("reads the three hosted extensions", () => {
    expect(packagesOf(report)).toEqual([...HOSTED_PACKAGES].sort());
    expect(report.uses.length).toBeGreaterThan(HOSTED_PACKAGES.length);
  });

  it("finds every use emulated or allowed", () => {
    expect(report.uncovered.map(told)).toEqual([]);
  });

  it("gives each allowed member a reason", () => {
    for (const [member, reason] of Object.entries(allowed)) {
      expect(reason.trim(), member).not.toBe("");
    }
  });

  it("allows nothing the extensions no longer use", () => {
    const used = new Set(report.uses.filter((use) => use.standing === "allowed").map((use) => use.member));
    const stale = Object.keys(allowed).filter((member) => !used.has(member));
    expect(stale).toEqual([]);
  });

  it("tells a member that is not emulated with its file and line", () => {
    const members = [...new Set(bare.uncovered.map((use) => use.member))].sort();
    expect(members).toEqual(Object.keys(allowed).sort());
    for (const use of bare.uncovered) {
      expect(told(use)).toMatch(/\.ts:\d+ \S+$/);
      expect(lineOf(use), told(use)).toContain(lastName(use.member));
    }
  });

  it("allows only what would be reported without the allowance", () => {
    const withReason = report.uses.filter((use) => use.standing === "allowed" && use.member in allowed);
    expect(withReason.map(told).sort()).toEqual(bare.uncovered.map(told).sort());
    for (const use of withReason) expect(use.reason).toBe(allowed[use.member]);
  });
});
