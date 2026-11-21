#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * no-literal-subagent-dispatch — flags a subagent dispatch call written out in a prompt source.
 *
 * WHY: the dispatch syntax depends on the host that runs the workflow. Every dispatch example
 * and inline dispatch call is built by src/prompts/host-vocabulary.ts, so the prompts read
 * correctly under each host. A literal `subagent(` in a skill, an agent body or a prompt module
 * reaches the model unchanged under every host.
 *
 * Use `dispatchCall` / `dispatchBlock` in TypeScript, and `{{PI_FY_DISPATCH_EXAMPLE:<id>}}` in
 * skill and agent markdown.
 *
 * Usage: node scripts/no-literal-subagent-dispatch.cjs <dir> [<dir> ...]
 */

const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_FILE = path.join("src", "prompts", "host-vocabulary.ts");
const EXTENSIONS = new Set([".ts", ".md"]);
const NEEDLE = "subagent(";

function walk(target, files) {
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (EXTENSIONS.has(path.extname(target))) files.push(target);
    return;
  }
  for (const entry of fs.readdirSync(target)) walk(path.join(target, entry), files);
}

const roots = process.argv.slice(2);
if (roots.length === 0) {
  console.error("usage: node scripts/no-literal-subagent-dispatch.cjs <dir> [<dir> ...]");
  process.exit(2);
}

const files = [];
for (const root of roots) walk(root, files);

const findings = [];
for (const file of files) {
  if (path.normalize(file).endsWith(ALLOWED_FILE)) continue;
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    if (line.includes(NEEDLE)) findings.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
  });
}

if (findings.length > 0) {
  console.error("✗ Literal subagent dispatch calls found (build them through src/prompts/host-vocabulary.ts):");
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log("✓ No literal subagent dispatch calls in prompt sources.");
