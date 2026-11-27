#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * claude-link-dev — lay out claude/node_modules for development, as an
 * install of the plugin would lay it out, from the folders on this machine.
 *
 * The plugin's engine finds the packages it hosts in claude/node_modules,
 * each by its name there. This script puts there:
 *
 * - this repository (`avtc-pi-featyard`), whatever claude/package.json names
 *   for it (`file:..` or the published version), as a folder of what the
 *   package ships: each of its folders a link, each of its files a copy. The
 *   engine runs the sources as they are, and no link leads back to a folder
 *   that holds it;
 * - every dependency of the root package.json, as a link to its folder in
 *   the root node_modules, where an install from the registry would have put
 *   it beside the package;
 * - the bridge (`avtc-claude-pi-bridge`), as a copy of what it ships: from
 *   its `file:` folder, or, when claude/package.json names a version, from
 *   the checkout of it beside this repository when there is one (with none,
 *   the bridge is left to the package manager). Claude Code loads the
 *   plugin's hooks module from it, and loads no file that a link leads out
 *   of the plugin's folder to. Its own dependencies are links into its
 *   node_modules.
 *
 * Any other dependency that names a version is left to the package manager.
 *
 * Usage:
 *   node scripts/claude-link-dev.mjs [<repository folder>]
 *
 *   The folder is this script's own repository when none is given.
 *
 * Run it after a clone and `npm install`, after the root node_modules was
 * made anew, and after each build of the bridge: `claude-sync --check` says
 * when a copy is not what it was copied from. What the script put there
 * before is made again. Anything else in a package's place is left alone and
 * reported: remove it yourself.
 *
 * Exit codes:
 *   0  every package is in place
 *   1  a package is not where it is expected, or something else is in its place
 *   2  a wrong call
 */
import fs from "node:fs";
import path from "node:path";

const MISUSE = 2;
const [given = path.join(import.meta.dirname, ".."), ...extra] = process.argv.slice(2);
if (extra.length > 0 || given.startsWith("-")) {
  console.error("usage: node scripts/claude-link-dev.mjs [<repository folder>]");
  process.exit(MISUSE);
}
const ROOT = path.resolve(given);
const CLAUDE = path.join(ROOT, "claude");
const MODULES = path.join(CLAUDE, "node_modules");
const FILE_SPEC = "file:";
const BRIDGE = "avtc-claude-pi-bridge";
const MANIFEST = "package.json";
/** The file that marks a folder as made by this script: only such a folder is removed. */
const MADE_MARK = ".claude-link-dev";
const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

function manifestOf(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8"));
}

function fail(name, reason) {
  console.error(`  fail   ${name}: ${reason}`);
  return false;
}

function isLink(place) {
  return fs.lstatSync(place, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

/** Remove a link, and nothing it points to. */
function unlink(place) {
  if (process.platform === "win32") fs.rmdirSync(place);
  else fs.unlinkSync(place);
}

/** Remove what the script put at `place` before. False when something else is there. */
function cleared(place) {
  if (isLink(place)) {
    unlink(place);
    return true;
  }
  if (!fs.existsSync(place)) return true;
  if (!fs.existsSync(path.join(place, MADE_MARK))) return false;
  // The links first, each by itself, so that nothing they point to is walked into.
  for (const entry of fs.readdirSync(place)) if (isLink(path.join(place, entry))) unlink(path.join(place, entry));
  fs.rmSync(place, { recursive: true });
  return true;
}

/** What the package in `source` ships, by the names in its folder. */
function shipped(source) {
  return [MANIFEST, ...(manifestOf(source).files ?? [])]
    .map((entry) => entry.replace(/\/+$/, ""))
    .filter((entry) => fs.existsSync(path.join(source, entry)));
}

/** A folder of the script's own at the package's place; null when the package cannot be put there. */
function ownFolder(name, source) {
  const place = path.join(MODULES, name);
  if (!fs.existsSync(path.join(source, MANIFEST))) return fail(name, `no package at ${source}`) || null;
  if (!cleared(place)) return fail(name, `claude/node_modules/${name} is not what this script made`) || null;
  fs.mkdirSync(place, { recursive: true });
  fs.writeFileSync(path.join(place, MADE_MARK), `${source}\n`);
  return place;
}

function linked(name, target) {
  const place = path.join(MODULES, name);
  if (!fs.existsSync(path.join(target, MANIFEST))) return fail(name, `no package at ${target}`);
  if (!cleared(place)) return fail(name, `claude/node_modules/${name} is not what this script made`);
  fs.mkdirSync(path.dirname(place), { recursive: true });
  fs.symlinkSync(target, place, LINK_TYPE);
  console.log(`  linked   ${name} -> ${path.relative(ROOT, target)}`);
  return true;
}

function copied(name, source) {
  const place = ownFolder(name, source);
  if (place === null) return false;
  for (const entry of shipped(source))
    fs.cpSync(path.join(source, entry), path.join(place, entry), { recursive: true });
  console.log(`  copied   ${name} <- ${path.relative(ROOT, source)}`);
  return true;
}

/** The package's folders as links and its files as copies. */
function mirrored(name, source) {
  const place = ownFolder(name, source);
  if (place === null) return false;
  for (const entry of shipped(source)) {
    const from = path.join(source, entry);
    if (fs.statSync(from).isDirectory()) fs.symlinkSync(from, path.join(place, entry), LINK_TYPE);
    else fs.cpSync(from, path.join(place, entry));
  }
  console.log(`  mirrored ${name} <- ${path.relative(ROOT, source) || "."}`);
  return true;
}

const results = [];
const placed = new Set();
function place(name, put) {
  if (placed.has(name)) return;
  placed.add(name);
  results.push(put());
}

const OWN = manifestOf(ROOT).name;
const BRIDGE_BESIDE = path.join(ROOT, "..", BRIDGE);

/** The folder a dependency of the plugin is put there from; null when it is left to the package manager. */
function sourceOf(name, spec) {
  if (spec.startsWith(FILE_SPEC)) return path.resolve(CLAUDE, spec.slice(FILE_SPEC.length));
  if (name === OWN) return ROOT;
  if (name === BRIDGE && fs.existsSync(BRIDGE_BESIDE)) return BRIDGE_BESIDE;
  return null;
}

for (const [name, spec] of Object.entries(manifestOf(CLAUDE).dependencies ?? {})) {
  const folder = sourceOf(name, spec);
  if (folder === null) continue;
  if (name !== BRIDGE) {
    place(name, () => mirrored(name, folder));
    continue;
  }
  place(name, () => copied(name, folder));
  if (!fs.existsSync(path.join(folder, MANIFEST))) continue;
  for (const dependency of Object.keys(manifestOf(folder).dependencies ?? {})) {
    place(dependency, () => linked(dependency, path.join(folder, "node_modules", dependency)));
  }
  if (!fs.existsSync(path.join(folder, "dist", "engine", "main.mjs"))) {
    results.push(fail(name, "it is not built: run `npm run build` in its folder, then this script again"));
  }
}
for (const name of Object.keys(manifestOf(ROOT).dependencies ?? {})) {
  place(name, () => linked(name, path.join(ROOT, "node_modules", name)));
}

process.exit(results.every(Boolean) ? 0 : 1);
