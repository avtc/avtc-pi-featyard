// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { ensureFeatyardJunction, resolveArchiveBase } from "../../src/state/artifact-junction.js";
import { featyardDataRoot, hostDataRoot } from "../../src/state/data-root.js";

/**
 * The data root holds the artifact store, its archive and the kanban data. Under pi it is
 * `<home>/.pi/featyard`; a host other than pi names its own root in PI_FY_DATA_DIR.
 */
describe("featyard data root", () => {
  const tempDirs: string[] = [];
  const makeTempDir = (prefix: string): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), `fy-data-root-${prefix}-`));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    delete process.env.PI_FY_DATA_DIR;
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  test("without the variable the root is <home>/.pi/featyard", () => {
    const home = makeTempDir("home");
    expect(hostDataRoot()).toBeNull();
    expect(featyardDataRoot(home)).toBe(path.join(home, ".pi", "featyard"));
  });

  test("the variable names the root, whatever the home directory", () => {
    const root = makeTempDir("root");
    process.env.PI_FY_DATA_DIR = root;
    expect(hostDataRoot()).toBe(root);
    expect(featyardDataRoot(makeTempDir("home"))).toBe(root);
  });

  test("the artifact store and its archive land under a host-set root", () => {
    const cwd = makeTempDir("proj");
    mkdirSync(path.join(cwd, ".git"));
    const home = makeTempDir("home");
    const root = makeTempDir("root");
    process.env.PI_FY_DATA_DIR = root;

    const result = ensureFeatyardJunction(cwd, "current-branch", home, "rename");

    expect(result.externalDir).toBe(path.join(root, "artifacts", result.key));
    expect(existsSync(result.externalDir)).toBe(true);
    expect(existsSync(path.join(cwd, ".featyard"))).toBe(true);
    expect(resolveArchiveBase(result)).toBe(path.join(root, "artifacts", "artifacts-archive", result.key));
    expect(existsSync(path.join(home, ".pi"))).toBe(false);
  });

  test("a host-set root leaves a legacy base in the home directory untouched", () => {
    const cwd = makeTempDir("proj");
    mkdirSync(path.join(cwd, ".git"));
    const home = makeTempDir("home");
    const legacyBase = path.join(home, ".pi", "feature-flow");
    mkdirSync(legacyBase, { recursive: true });
    writeFileSync(path.join(legacyBase, "marker.txt"), "legacy");
    process.env.PI_FY_DATA_DIR = makeTempDir("root");

    ensureFeatyardJunction(cwd, "current-branch", home, "rename");

    expect(existsSync(path.join(legacyBase, "marker.txt"))).toBe(true);
    expect(existsSync(path.join(home, ".pi", "featyard"))).toBe(false);
  });

  test("without the variable the store stays under <home>/.pi/featyard", () => {
    const cwd = makeTempDir("proj");
    mkdirSync(path.join(cwd, ".git"));
    const home = makeTempDir("home");

    const result = ensureFeatyardJunction(cwd, "current-branch", home, "rename");

    expect(result.externalDir).toBe(path.join(home, ".pi", "featyard", "artifacts", result.key));
  });
});
