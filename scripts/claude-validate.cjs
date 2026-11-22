#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * claude-validate — offline gate: `claude plugin validate ./claude`.
 *
 * The validator reads the plugin's manifest and the source of its hooks
 * module the way Claude Code will (the events it hooks, its calls on the
 * engine interface, the state it keeps) and refuses what Claude Code would
 * refuse, before any session loads the plugin. It runs offline.
 *
 * Usage:
 *   node scripts/claude-validate.cjs
 *
 * Exit codes:
 *   0  validation passed, or SKIPPED (no `claude` binary on PATH)
 *   1  validation failed, or the binary could not be executed
 */
const cp = require("node:child_process");

function run(command) {
  return new Promise((resolve) => {
    const child = cp.spawn(command, { shell: true, windowsHide: true });
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (out += data));
    child.on("error", () => resolve({ ok: false, out, failed: true }));
    child.on("close", (code) => resolve({ ok: code === 0, out, failed: false }));
  });
}

(async () => {
  const probe = await run("claude --version");
  if (!probe.ok) {
    console.log("[claude-validate] SKIP (claude CLI not on PATH)");
    process.exit(0);
  }
  const version = probe.out.trim().split(/\r?\n/)[0];
  const validation = await run("claude plugin validate ./claude");
  if (validation.failed) {
    console.error(`[claude-validate] FAIL: could not execute claude (${version})`);
    process.exit(1);
  }
  if (!validation.ok) {
    if (validation.out.trim()) console.error(validation.out.trim());
    console.error(`[claude-validate] FAIL (${version})`);
    process.exit(1);
  }
  console.log(`[claude-validate] ok (${version})`);
})();
