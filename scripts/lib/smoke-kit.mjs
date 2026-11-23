// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * What the smoke runs share: a model endpoint on this machine that answers
 * by script, and a Claude Code session started against it.
 *
 * A smoke run needs the `claude` binary and nothing else: no network, no key.
 * The session gets a config folder of its own, so nothing of the person's
 * setup is read or written.
 */

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MODEL = "mock-model";
const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

/** The version of the `claude` binary on the path; null when there is none. */
export function claudeVersion() {
  const probe = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 15_000 });
  return probe.error || probe.status !== 0 ? null : String(probe.stdout).trim();
}

/** A text block of an answer. */
export const text = (value) => ({ type: "text", text: value });

/** A tool call of an answer. */
export const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });

/** Write a message as the stream of events the API sends for it. */
function stream(response, message) {
  const send = (event, data) =>
    response.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  send("message_start", { message: { ...message, content: [] } });
  message.content.forEach((block, index) => {
    if (block.type === "text") {
      send("content_block_start", { index, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index, delta: { type: "text_delta", text: block.text } });
    } else {
      send("content_block_start", { index, content_block: { ...block, input: {} } });
      send("content_block_delta", {
        index,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
      });
    }
    send("content_block_stop", { index });
  });
  send("message_delta", {
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: 1 },
  });
  send("message_stop", {});
  response.end();
}

/**
 * Start a model endpoint that answers each request with the blocks `answer`
 * gives for it. `answer` gets the request's body as the session sent it.
 *
 * Returns `{ base, requests, close }`: the URL to point the session at, the
 * bodies of the requests so far, and the end of the endpoint.
 */
export async function startModel(answer) {
  const requests = [];
  const server = createServer((request, response) => {
    if (request.method === "HEAD" || request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
      return;
    }
    if (request.method !== "POST" || !request.url.includes("/v1/messages")) {
      response.writeHead(404).end();
      return;
    }
    let received = "";
    request.on("data", (chunk) => {
      received += chunk;
    });
    request.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(received);
      } catch {
        // a body that is no JSON is answered as an empty request
      }
      requests.push(body);
      const content = answer(body);
      const message = {
        id: `msg_smoke_${requests.length}`,
        type: "message",
        role: "assistant",
        model: MODEL,
        content,
        stop_reason: content.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn",
        stop_sequence: null,
        usage: USAGE,
      };
      if (body.stream === true) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        stream(response, message);
      } else {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(message));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

/**
 * What a request brings since the model's last answer: the blocks of the user
 * messages after it. A plain text is one text block.
 */
export function turnBlocks(body) {
  const messages = body.messages ?? [];
  const from = messages.findLastIndex((message) => message.role === "assistant") + 1;
  return messages
    .slice(from)
    .flatMap((message) => (typeof message.content === "string" ? [text(message.content)] : message.content));
}

/** The texts of `turnBlocks`, one per line. */
export function turnText(body) {
  return turnBlocks(body)
    .map((block) => block.text ?? "")
    .join("\n");
}

/** What the tool result `block` says, as one text. */
export function resultText(block) {
  const content = block.content ?? "";
  return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");
}

/** A folder of a run's own under the temp folder; `remove()` deletes it. */
export function scratchDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `${prefix}-`));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}

/** The variables of a session that talks to the endpoint at `base` and keeps its files in `configDir`. */
export function sessionEnv(base, configDir) {
  return {
    ...process.env,
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_BASE_URL: base,
    ANTHROPIC_AUTH_TOKEN: "smoke",
    ANTHROPIC_MODEL: MODEL,
  };
}

/**
 * Run `claude` with `args`, and write `input` to it, when there is one, line
 * by line as `drive` says. Resolves to `{ status, stdout, stderr }`; the
 * status is null when the run was ended for taking longer than `timeoutMs`.
 *
 * `drive(child, seen)` is called once with the process and a function that
 * gives what the process wrote so far; null for a run that needs no input.
 */
export function runClaude(args, { env, cwd, timeoutMs, drive }) {
  return new Promise((resolve) => {
    const child = spawn("claude", args, { env, cwd, stdio: [drive === null ? "ignore" : "pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ status: null, stdout, stderr });
    }, timeoutMs);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
    if (drive !== null) void drive(child, () => stdout);
  });
}
