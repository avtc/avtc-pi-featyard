#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * claude-test — offline gate: `claude plugin test ./claude`.
 *
 * Claude Code loads the plugin's real hooks module into its own loader and
 * runs every `*.test.ts` under the plugin's folder against it: the specs in
 * `claude/plugin-test/`. No Node runs there, so each spec plays the engine.
 * It runs offline.
 *
 * Usage:
 *   node scripts/claude-test.cjs
 *
 * Exit codes:
 *   0  every spec passed, or SKIPPED (no `claude` binary on PATH)
 *   1  a spec failed, or the binary could not be executed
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
    console.log("[claude-test] SKIP (claude CLI not on PATH)");
    process.exit(0);
  }
  const version = probe.out.trim().split(/\r?\n/)[0];
  const specs = await run("claude plugin test ./claude");
  if (specs.failed) {
    console.error(`[claude-test] FAIL: could not execute claude (${version})`);
    process.exit(1);
  }
  const counted = specs.out.match(/(\d+) pass\s+(\d+) fail/);
  // A run that names no count ran no spec: that is a failure too.
  if (!specs.ok || counted === null || counted[1] === "0") {
    if (specs.out.trim()) console.error(specs.out.trim());
    console.error(`[claude-test] FAIL (${version})`);
    process.exit(1);
  }
  console.log(`[claude-test] ok: ${counted[1]} specs (${version})`);
})();
