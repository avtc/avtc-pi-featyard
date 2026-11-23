#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Inertness smoke: with hooks disabled, the Claude plugin does nothing.
 *
 * A headless session with `claude/` loaded runs offline in a throwaway
 * repository, once for each way Claude Code has to disable hooks:
 *
 * 1. the setting `disableAllHooks: true`;
 * 2. the flag `--safe-mode`.
 *
 * In both the session must answer, the hooks module must not load, no engine
 * may be started, featyard's tools must not be listed, and nothing may be
 * written: no `pi-bridge/` and no `featyard/` folder under the session's
 * config folder, and no `.featyard` in the repository.
 *
 *   node scripts/inertness-smoke.mjs
 *
 * Without a `claude` binary the run is skipped with a warning. Exit code 1
 * for a failed check.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { claudeVersion, runClaude, scratchDir, sessionEnv, startModel, text } from "./lib/smoke-kit.mjs";

const PLUGIN = resolve(import.meta.dirname, "..", "claude");
const OWN_TOOLS = "mcp__featyard__";
const RUN_MS = 90_000;
const NO_INPUT = null;
/** The person names no data root: a plugin that ran would make its own under the config folder. */
const NO_DATA_ROOT = "";

const version = claudeVersion();
if (version === null) {
  console.warn("[inertness-smoke] skipped: no claude binary on the path (install Claude Code to run this check)");
  process.exit(0);
}

/** One session with hooks disabled the way `mode` names. Returns whether every check held. */
async function inert(mode) {
  const model = await startModel(() => [text("ok")]);
  const config = scratchDir("fy-inert-config");
  const repo = scratchDir("fy-inert-repo");
  const home = scratchDir("fy-inert-home");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo.dir, stdio: "ignore" });
  const debugFile = join(config.dir, "debug.log");
  const args = ["-p", "say ok", "--plugin-dir", PLUGIN, "--debug-file", debugFile];
  // Each run has one lever only, so that its outcome is that lever's.
  if (mode === "--safe-mode") args.push("--safe-mode");
  else writeFileSync(join(config.dir, "settings.json"), JSON.stringify({ disableAllHooks: true }));

  const run = await runClaude(args, {
    env: { ...sessionEnv(model.base, config.dir), FEATYARD_DATA_DIR: NO_DATA_ROOT, PI_FY_HOME: home.dir },
    cwd: repo.dir,
    timeoutMs: RUN_MS,
    drive: NO_INPUT,
  });
  // A log that was not written would make the checks below hold for nothing.
  const hasLog = existsSync(debugFile);
  const log = hasLog ? readFileSync(debugFile, "utf8") : "";
  const listed = model.requests.some((body) => (body.tools ?? []).some((tool) => tool.name.startsWith(OWN_TOOLS)));
  const written = [join(config.dir, "pi-bridge"), join(config.dir, "featyard"), join(repo.dir, ".featyard")];
  const checks = [
    ["the session answered", run.status === 0 && String(run.stdout).trim().length > 0],
    ["the debug log was written", hasLog],
    ["the hooks module did not load", !log.includes("hooks module featyard@inline loaded")],
    ["no engine was started", !log.includes("$.process.spawn (featyard)")],
    ["featyard's tools are not listed", model.requests.length > 0 && !listed],
    ["nothing was written", !written.some((folder) => existsSync(folder))],
  ];
  let isOk = true;
  for (const [name, held] of checks) {
    if (!held) isOk = false;
    console.log(`[inertness-smoke] ${held ? "ok  " : "FAIL"} ${mode}: ${name}`);
  }
  model.close();
  for (const dir of [config, repo, home]) dir.remove();
  return isOk;
}

const results = [await inert("disableAllHooks"), await inert("--safe-mode")];
const failed = results.includes(false);
console.log(`[inertness-smoke] ${failed ? "FAILED" : "passed"} (claude ${version})`);
process.exit(failed ? 1 : 0);
