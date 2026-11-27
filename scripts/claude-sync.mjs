#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * claude-sync — bring the generated files of the Claude plugin in claude/ up
 * to date, and hold the plugin to the version of the package it hosts.
 *
 * The plugin's hooks module, its state contract and its skill stubs follow
 * from claude/engine.config.json and from the hosted packages. One generator
 * writes them: the bridge's `pi-bridge-sync`, run from claude/node_modules.
 *
 * The version lock: one version number for the repository. The root
 * package.json, claude/package.json and claude/.claude-plugin/plugin.json
 * carry the same version, and the plugin depends on exactly that version of
 * `avtc-pi-featyard` (or, in development, on this repository by `file:..`).
 *
 * In development claude/node_modules holds copies of files of the folders
 * claude/package.json names by `file:`. A copy that is not what it was
 * copied from fails the run: `npm run claude:link` makes the copies again.
 *
 * Usage:
 *   node scripts/claude-sync.mjs [--check] [<repository folder>]
 *
 *   --check   write nothing; say what is not as generated
 *   The folder is this script's own repository when none is given.
 *
 * Exit codes:
 *   0  the generated files are up to date and the versions agree
 *   1  a generated file differs (with --check), the versions disagree, a
 *      development copy is not what it was copied from, or the generator is
 *      not installed
 *   2  a wrong call
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CHECK_FLAG = "--check";
const HOSTED = "avtc-pi-featyard";
const BRIDGE = "avtc-claude-pi-bridge";
const FILE_SPEC = "file:";
/** The plugin's folder lies in the repository, so this names the repository. */
const OWN_REPOSITORY = "file:..";
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const OK = 0;
const FAILED = 1;
const MISUSE = 2;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** What is wrong with the versions of the repository in `root`. */
function versionProblems(root) {
  const claude = path.join(root, "claude");
  const version = readJson(path.join(root, "package.json")).version;
  const own = readJson(path.join(claude, "package.json"));
  const manifest = readJson(path.join(claude, ".claude-plugin", "plugin.json"));
  const problems = [];
  if (own.version !== version)
    problems.push(`claude/package.json is ${own.version}, the root package.json is ${version}`);
  if (manifest.version !== version) {
    problems.push(`claude/.claude-plugin/plugin.json is ${manifest.version}, the root package.json is ${version}`);
  }

  const hosted = own.dependencies?.[HOSTED];
  if (hosted !== OWN_REPOSITORY && hosted !== version) {
    problems.push(
      `claude/package.json depends on ${HOSTED} ${JSON.stringify(hosted)}: it must be "${version}" or "${OWN_REPOSITORY}"`,
    );
  }
  const bridge = own.dependencies?.[BRIDGE];
  if (typeof bridge !== "string" || !(bridge.startsWith(FILE_SPEC) || EXACT_VERSION.test(bridge))) {
    problems.push(
      `claude/package.json depends on ${BRIDGE} ${JSON.stringify(bridge)}: it must be an exact version or a "${FILE_SPEC}" link`,
    );
  }

  const installed = path.join(claude, "node_modules", HOSTED, "package.json");
  if (fs.existsSync(installed) && readJson(installed).version !== version) {
    problems.push(
      `claude/node_modules/${HOSTED} is ${readJson(installed).version}, the root package.json is ${version}`,
    );
  }
  return problems;
}

/** What the package in `source` ships, by the names in its folder. */
function shipped(source) {
  return ["package.json", ...(readJson(path.join(source, "package.json")).files ?? [])]
    .map((entry) => entry.replace(/\/+$/, ""))
    .filter((entry) => fs.existsSync(path.join(source, entry)));
}

/** The first file under `from` that `to` does not hold as it is; null when there is none. A link in `to` is `from` itself. */
function firstStale(from, to) {
  const found = fs.lstatSync(to, { throwIfNoEntry: false });
  if (found?.isSymbolicLink()) return null;
  if (fs.statSync(from).isDirectory()) {
    for (const entry of fs.readdirSync(from)) {
      const stale = firstStale(path.join(from, entry), path.join(to, entry));
      if (stale !== null) return stale;
    }
    return null;
  }
  return found?.isFile() && fs.readFileSync(from).equals(fs.readFileSync(to)) ? null : from;
}

/**
 * The folder `npm run claude:link` puts a dependency of the plugin there from: its `file:` folder; for
 * the hosted package, the repository; for the bridge, its checkout beside the repository. Null when
 * the package manager installs it.
 */
function developmentSourceOf(root, name, spec) {
  if (spec.startsWith(FILE_SPEC)) return path.resolve(root, "claude", spec.slice(FILE_SPEC.length));
  if (name === HOSTED) return root;
  if (name === BRIDGE) return path.join(root, "..", BRIDGE);
  return null;
}

/** What is wrong with the development copies in claude/node_modules of the repository in `root`. */
function copyProblems(root) {
  const claude = path.join(root, "claude");
  const problems = [];
  for (const [name, spec] of Object.entries(readJson(path.join(claude, "package.json")).dependencies ?? {})) {
    if (typeof spec !== "string") continue;
    const source = developmentSourceOf(root, name, spec);
    if (source === null) continue;
    const place = path.join(claude, "node_modules", name);
    if (!fs.existsSync(path.join(source, "package.json")) || !fs.existsSync(place)) continue;
    for (const entry of shipped(source)) {
      const stale = firstStale(path.join(source, entry), path.join(place, entry));
      if (stale === null) continue;
      problems.push(`claude/node_modules/${name} is not as ${stale}: run \`npm run claude:link\``);
      break;
    }
  }
  return problems;
}

/** Run the bridge's generator over the plugin of the repository in `root`. Returns its exit code. */
function generated(root, isCheck) {
  const generator = path.join(root, "claude", "node_modules", BRIDGE, "bin", "pi-bridge-sync.mjs");
  if (!fs.existsSync(generator)) {
    console.error(`[claude-sync] claude/node_modules has no ${BRIDGE}: run \`npm run claude:link\``);
    return FAILED;
  }
  const flags = isCheck ? [CHECK_FLAG] : [];
  const run = spawnSync(process.execPath, [generator, ...flags, path.join(root, "claude")], { stdio: "inherit" });
  return run.status ?? FAILED;
}

const isCheck = process.argv.includes(CHECK_FLAG);
const [root = path.resolve(import.meta.dirname, ".."), ...extra] = process.argv
  .slice(2)
  .filter((argument) => argument !== CHECK_FLAG);
if (extra.length > 0 || root.startsWith("-")) {
  console.error("usage: node scripts/claude-sync.mjs [--check] [<repository folder>]");
  process.exit(MISUSE);
}

const copies = copyProblems(root);
for (const problem of copies) console.error(`[claude-sync] ${problem}`);
const status = generated(root, isCheck);
const versions = versionProblems(root);
for (const problem of versions) console.error(`[claude-sync] version lock: ${problem}`);
if (versions.length === 0)
  console.log(`[claude-sync] version lock ok: ${readJson(path.join(root, "package.json")).version}`);
process.exit(status !== OK || copies.length > 0 || versions.length > 0 ? FAILED : OK);
