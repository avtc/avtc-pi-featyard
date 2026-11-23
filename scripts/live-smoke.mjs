#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Live smoke: the Claude plugin in a real Claude Code session, offline.
 *
 * One headless session runs `claude/` against a model endpoint on this
 * machine that answers by script, in a throwaway repository, with a config
 * folder and a featyard data root of its own. It shows that:
 *
 * - the plugin's hooks module loads and the engine is started;
 * - featyard's `phase_ready` tool is listed in the first request;
 * - `/featyard:fy-design <topic>` reaches the model as the design skill's
 *   text, with the topic;
 * - a design document the model writes starts the feature, and a call of
 *   `phase_ready` is answered by featyard;
 * - the phase that follows starts a turn of its own.
 *
 *   node scripts/live-smoke.mjs [<plugin folder>]
 *
 * The folder is `claude/` of this repository when none is given: run
 * `npm run claude:link` first. Name the folder of an installed plugin to
 * check an install. Without a `claude` binary the run is skipped with a
 * warning. Exit code 1 for a failed check.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  claudeVersion,
  resultText,
  runClaude,
  scratchDir,
  sessionEnv,
  startModel,
  text,
  toolUse,
  turnBlocks,
  turnText,
} from "./lib/smoke-kit.mjs";

const PLUGIN = resolve(process.argv[2] ?? join(import.meta.dirname, "..", "claude"));
const READY_TOOL = "mcp__featyard__phase_ready";
const TOPIC = "SMOKE-TOPIC an importer of CSV files";
const DESIGN_HEADING = "# Designing a Feature";
/** How a turn names the skill of the plugin's it runs. */
const NEXT_PHASE_SKILL = "<command-name>/featyard:fy-";
const SLUG = "2026-01-05-smoke-importer";
const DESIGN_DOC = "# The importer\n\n## Goal\nRead a CSV file.\n";
const TURN_MS = 60_000;
const RUN_MS = 240_000;
const QUIET_MS = 2_000;

const version = claudeVersion();
if (version === null) {
  console.warn("[live-smoke] skipped: no claude binary on the path (install Claude Code to run this check)");
  process.exit(0);
}
if (!existsSync(join(PLUGIN, "node_modules", "avtc-claude-pi-bridge", "dist", "engine", "main.mjs"))) {
  console.error(
    `[live-smoke] no engine under ${PLUGIN}: run \`npm run claude:link\`, or install the plugin's packages`,
  );
  process.exit(1);
}

const config = scratchDir("fy-live-smoke-config");
const repo = scratchDir("fy-live-smoke-repo");
const data = scratchDir("fy-live-smoke-data");
const home = scratchDir("fy-live-smoke-home");
const debugFile = join(config.dir, "debug.log");
const designDoc = join(repo.dir, ".featyard", "designs", `${SLUG}-design.md`);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

const git = (...args) => execFileSync("git", args, { cwd: repo.dir, stdio: "ignore" });
git("init", "-q", "-b", "main");
git("-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "commit", "-q", "--allow-empty", "-m", "start");

/** The tool results a request brings since the model's last answer. */
const resultsIn = (body) => turnBlocks(body).filter((block) => block.type === "tool_result");

/**
 * The model: in the design skill's turn it writes the design document, then
 * calls `phase_ready`, then says `done`; every other turn it answers `ok`.
 */
const model = await startModel((body) => {
  const listed = (body.tools ?? []).some((tool) => tool.name === READY_TOOL);
  if (!listed) return [text("ok")];
  const isDesignTurn = (body.messages ?? []).some(
    (message) => message.role === "user" && JSON.stringify(message.content).includes(TOPIC),
  );
  const calls = (body.messages ?? []).flatMap((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? message.content.filter((block) => block.type === "tool_use").map((block) => block.name)
      : [],
  );
  if (!isDesignTurn || resultsIn(body).length === 0) {
    if (isDesignTurn && calls.length === 0) {
      return [toolUse("tu_write", "Write", { file_path: designDoc, content: DESIGN_DOC })];
    }
    return [text("ok")];
  }
  if (!calls.includes(READY_TOOL)) return [toolUse("tu_ready", READY_TOOL, {})];
  return [text("done")];
});

/** The requests so far whose turn brings the result of a call of `tool`, each with the result's text. */
function resultsOf(tool) {
  return model.requests.flatMap((body) => {
    const uses = (body.messages ?? []).flatMap((message) =>
      message.role === "assistant" && Array.isArray(message.content)
        ? message.content.filter((block) => block.type === "tool_use")
        : [],
    );
    return resultsIn(body)
      .filter((block) => uses.find((use) => use.id === block.tool_use_id)?.name === tool)
      .map((block) => ({ text: resultText(block), isError: block.is_error === true }));
  });
}

/** Wait until `isThere` holds, for `ms` at most. */
async function until(isThere, ms) {
  const deadline = Date.now() + ms;
  while (!isThere() && Date.now() < deadline) await pause(100);
}

const run = await runClaude(
  [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--dangerously-skip-permissions",
    "--plugin-dir",
    PLUGIN,
    "--debug-file",
    debugFile,
  ],
  {
    env: { ...sessionEnv(model.base, config.dir), FEATYARD_DATA_DIR: data.dir, PI_FY_HOME: home.dir },
    cwd: repo.dir,
    timeoutMs: RUN_MS,
    drive: async (child, seen) => {
      const ended = () =>
        seen()
          .split("\n")
          .filter((line) => line.includes('"type":"result"')).length;
      child.stdin.write(
        `${JSON.stringify({ type: "user", message: { role: "user", content: [text(`/featyard:fy-design ${TOPIC}`)] } })}\n`,
      );
      await until(() => ended() > 0, TURN_MS);
      // The phase that follows is entered by the plugin: its turn starts by itself.
      await until(() => ended() > 1, TURN_MS);
      await pause(QUIET_MS);
      child.stdin.end();
    },
  },
);

const log = existsSync(debugFile) ? readFileSync(debugFile, "utf8") : "";
const firstTools = (model.requests[0]?.tools ?? []).map((tool) => tool.name);
const designTurn = model.requests.find((body) => turnText(body).includes(DESIGN_HEADING));
const ready = resultsOf(READY_TOOL);
/** The turn the plugin started by entering the next phase's skill. */
const followUp = model.requests.find((body) => {
  const said = turnText(body);
  return said.includes(NEXT_PHASE_SKILL) && !said.includes(TOPIC);
});

const checks = [
  ["the session ended by itself", run.status === 0],
  ["the hooks module loaded", log.includes("hooks module featyard@inline loaded") && !log.includes("did not load")],
  ["the engine was started", log.includes("$.process.spawn (featyard)")],
  ["the engine keeps its files in the session's config folder", existsSync(join(config.dir, "pi-bridge"))],
  ["phase_ready is listed in the first request", firstTools.includes(READY_TOOL)],
  [
    "the design skill's text reached the model, with the topic",
    designTurn !== undefined && turnText(designTurn).includes(TOPIC),
  ],
  ["the design document was written", existsSync(designDoc)],
  ["phase_ready was answered by featyard", ready.length === 1 && ready[0].isError === false],
  ["the phase that follows started a turn of its own", followUp !== undefined],
];

let failed = false;
for (const [name, isOk] of checks) {
  if (!isOk) failed = true;
  console.log(`[live-smoke] ${isOk ? "ok  " : "FAIL"} ${name}`);
}
if (failed) {
  const tail = String(run.stderr).split("\n").filter(Boolean).slice(-4).join(" | ").slice(0, 600);
  console.log(`[live-smoke] exit ${run.status}, ${model.requests.length} request(s); stderr: ${tail}`);
  console.log(`[live-smoke] phase_ready: ${JSON.stringify(ready).slice(0, 600)}`);
}
console.log(`[live-smoke] ${failed ? "FAILED" : "passed"} (claude ${version})`);

model.close();
for (const dir of [config, repo, data, home]) dir.remove();
process.exit(failed ? 1 : 0);
