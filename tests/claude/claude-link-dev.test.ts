// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The development layout of the Claude plugin's node_modules, over a small
 * repository in a temp folder with a bridge beside it. Every link the cases
 * make points inside that temp folder.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "..", "..", "scripts", "claude-link-dev.mjs");
const HOSTED = "hosted";
const BRIDGE = "avtc-claude-pi-bridge";
const MADE_MARK = ".claude-link-dev";

interface Run {
  status: number | null;
  output: string;
}

let temp = "";
let root = "";
let bridge = "";
let modules = "";

function link(args: string[]): Run {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function isLink(place: string): boolean {
  return fs.lstatSync(place, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

/** Whether the place is a link to the folder. */
function leadsTo(place: string, folder: string): boolean {
  return isLink(place) && fs.realpathSync(place) === fs.realpathSync(folder);
}

function dependOn(specs: Record<string, string>): void {
  put(path.join(root, "claude", "package.json"), JSON.stringify({ name: "plugin", dependencies: specs }));
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "fy-claude-link-"));
  root = path.join(temp, "repo");
  bridge = path.join(temp, BRIDGE);
  modules = path.join(root, "claude", "node_modules");

  put(
    path.join(root, "package.json"),
    JSON.stringify({
      name: HOSTED,
      version: "1.0.0",
      files: ["index.ts", "src/", "LICENSE"],
      dependencies: { "dep-a": "^1.0.0" },
    }),
  );
  put(path.join(root, "index.ts"), "export * from './src/a.js';\n");
  put(path.join(root, "src", "a.ts"), "export const a = 1;\n");
  put(path.join(root, "tests", "a.test.ts"), "");
  put(path.join(root, "node_modules", "dep-a", "package.json"), JSON.stringify({ name: "dep-a" }));
  dependOn({ [HOSTED]: "file:..", [BRIDGE]: `file:../../${BRIDGE}` });

  put(
    path.join(bridge, "package.json"),
    JSON.stringify({ name: BRIDGE, files: ["dist/", "bin/"], dependencies: { "dep-b": "1.0.0" } }),
  );
  put(path.join(bridge, "dist", "engine", "main.mjs"), "// engine\n");
  put(path.join(bridge, "dist", "hooks", "index.js"), "// hooks\n");
  put(path.join(bridge, "bin", "sync.mjs"), "// sync\n");
  put(path.join(bridge, "src", "index.ts"), "");
  put(path.join(bridge, "node_modules", "dep-b", "package.json"), JSON.stringify({ name: "dep-b" }));
});

afterEach(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});

describe("claude-link-dev", () => {
  it("puts the repository there as its package: folders as links, files as copies", () => {
    const run = link([root]);
    expect(run.output).toContain(`mirrored ${HOSTED} <- .`);
    expect(run.status).toBe(0);

    const place = path.join(modules, HOSTED);
    expect(isLink(place)).toBe(false);
    expect(leadsTo(path.join(place, "src"), path.join(root, "src"))).toBe(true);
    expect(isLink(path.join(place, "index.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(place, "index.ts"), "utf8")).toBe("export * from './src/a.js';\n");
    expect(fs.readFileSync(path.join(place, "package.json"), "utf8")).toBe(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
  });

  it("puts nothing of the repository there that its package does not ship", () => {
    link([root]);
    expect(fs.readdirSync(path.join(modules, HOSTED)).sort()).toEqual([MADE_MARK, "index.ts", "package.json", "src"]);
  });

  it("shows the repository's sources as they are now", () => {
    link([root]);
    fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 2;\n");
    expect(fs.readFileSync(path.join(modules, HOSTED, "src", "a.ts"), "utf8")).toBe("export const a = 2;\n");
  });

  it("puts the bridge there as a copy of what it ships, with no link in it", () => {
    const run = link([root]);
    expect(run.output).toContain(`copied   ${BRIDGE} <- ..${path.sep}${BRIDGE}`);

    const place = path.join(modules, BRIDGE);
    for (const part of ["", "dist", "dist/engine", "dist/hooks", "bin"]) {
      expect(isLink(path.join(place, part))).toBe(false);
    }
    expect(fs.readFileSync(path.join(place, "dist", "hooks", "index.js"), "utf8")).toBe("// hooks\n");
    expect(fs.readFileSync(path.join(place, "dist", "engine", "main.mjs"), "utf8")).toBe("// engine\n");
    expect(fs.readdirSync(place).sort()).toEqual([MADE_MARK, "bin", "dist", "package.json"]);
  });

  it("links the bridge's dependencies into the bridge's node_modules", () => {
    link([root]);
    expect(leadsTo(path.join(modules, "dep-b"), path.join(bridge, "node_modules", "dep-b"))).toBe(true);
  });

  it("links the repository's dependencies into the repository's node_modules", () => {
    link([root]);
    expect(leadsTo(path.join(modules, "dep-a"), path.join(root, "node_modules", "dep-a"))).toBe(true);
  });

  it("links a package once when the bridge and the repository both depend on it", () => {
    put(
      path.join(bridge, "package.json"),
      JSON.stringify({ name: BRIDGE, files: ["dist/"], dependencies: { "dep-a": "1" } }),
    );
    put(path.join(bridge, "node_modules", "dep-a", "package.json"), JSON.stringify({ name: "dep-a" }));
    const run = link([root]);
    expect(run.status).toBe(0);
    expect(leadsTo(path.join(modules, "dep-a"), path.join(bridge, "node_modules", "dep-a"))).toBe(true);
  });

  it("makes the layout again and removes nothing a link points to", () => {
    link([root]);
    const run = link([root]);
    expect(run.status).toBe(0);
    expect(fs.readFileSync(path.join(root, "src", "a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(fs.existsSync(path.join(root, "node_modules", "dep-a", "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(bridge, "node_modules", "dep-b", "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(bridge, "dist", "engine", "main.mjs"))).toBe(true);
    expect(leadsTo(path.join(modules, HOSTED, "src"), path.join(root, "src"))).toBe(true);
  });

  it("copies a bridge that was built again, without the files it no longer has", () => {
    link([root]);
    fs.writeFileSync(path.join(bridge, "dist", "hooks", "index.js"), "// hooks, built again\n");
    fs.rmSync(path.join(bridge, "bin", "sync.mjs"));
    put(path.join(bridge, "bin", "other.mjs"), "");
    link([root]);
    const place = path.join(modules, BRIDGE);
    expect(fs.readFileSync(path.join(place, "dist", "hooks", "index.js"), "utf8")).toBe("// hooks, built again\n");
    expect(fs.readdirSync(path.join(place, "bin"))).toEqual(["other.mjs"]);
  });

  it("leaves a real folder in a link's place alone and fails", () => {
    put(path.join(modules, "dep-a", "kept.txt"), "kept");
    const run = link([root]);
    expect(run.output).toContain("fail   dep-a: claude/node_modules/dep-a is not what this script made");
    expect(run.status).toBe(1);
    expect(fs.readFileSync(path.join(modules, "dep-a", "kept.txt"), "utf8")).toBe("kept");
    expect(leadsTo(path.join(modules, "dep-b"), path.join(bridge, "node_modules", "dep-b"))).toBe(true);
  });

  it("leaves a folder it did not make in the bridge's place alone and fails", () => {
    put(path.join(modules, BRIDGE, "kept.txt"), "kept");
    const run = link([root]);
    expect(run.output).toContain(`fail   ${BRIDGE}: claude/node_modules/${BRIDGE} is not what this script made`);
    expect(run.status).toBe(1);
    expect(fs.readdirSync(path.join(modules, BRIDGE))).toEqual(["kept.txt"]);
  });

  it("leaves a folder it did not make in the repository's place alone and fails", () => {
    put(path.join(modules, HOSTED, "kept.txt"), "kept");
    const run = link([root]);
    expect(run.status).toBe(1);
    expect(fs.readdirSync(path.join(modules, HOSTED))).toEqual(["kept.txt"]);
  });

  it("fails when a dependency of the repository is not installed", () => {
    fs.rmSync(path.join(root, "node_modules"), { recursive: true });
    const run = link([root]);
    expect(run.output).toContain(`fail   dep-a: no package at ${path.join(root, "node_modules", "dep-a")}`);
    expect(run.status).toBe(1);
  });

  it("fails when the bridge is not beside the repository", () => {
    fs.rmSync(bridge, { recursive: true });
    const run = link([root]);
    expect(run.output).toContain(`fail   ${BRIDGE}: no package at ${bridge}`);
    expect(run.status).toBe(1);
  });

  it("fails when the bridge is not built", () => {
    fs.rmSync(path.join(bridge, "dist", "engine"), { recursive: true });
    const run = link([root]);
    expect(run.output).toContain(`fail   ${BRIDGE}: it is not built`);
    expect(run.status).toBe(1);
  });

  it("puts the repository and the bridge beside it there when the plugin names their published versions", () => {
    dependOn({ [HOSTED]: "1.0.0", [BRIDGE]: "0.1.0" });
    const run = link([root]);
    expect(run.output).toContain(`mirrored ${HOSTED} <- .`);
    expect(run.output).toContain(`copied   ${BRIDGE} <- ${path.join("..", BRIDGE)}`);
    expect(run.status).toBe(0);
    expect(leadsTo(path.join(modules, HOSTED, "src"), path.join(root, "src"))).toBe(true);
    expect(fs.readFileSync(path.join(modules, BRIDGE, "dist", "engine", "main.mjs"), "utf8")).toBe("// engine\n");
  });

  it("leaves a published bridge to the package manager when no checkout of it is beside the repository", () => {
    dependOn({ [HOSTED]: "1.0.0", [BRIDGE]: "0.1.0" });
    fs.rmSync(bridge, { recursive: true });
    const run = link([root]);
    expect(run.status).toBe(0);
    expect(fs.readdirSync(modules).sort()).toEqual(["dep-a", HOSTED]);
  });

  it("leaves any other dependency that names a version to the package manager", () => {
    dependOn({ [HOSTED]: "file:..", [BRIDGE]: `file:../../${BRIDGE}`, other: "2.0.0" });
    const run = link([root]);
    expect(run.status).toBe(0);
    expect(fs.existsSync(path.join(modules, "other"))).toBe(false);
  });

  it("refuses a call with more than one folder", () => {
    const run = link([root, root]);
    expect(run.output).toContain("usage: node scripts/claude-link-dev.mjs [<repository folder>]");
    expect(run.status).toBe(2);
  });
});
