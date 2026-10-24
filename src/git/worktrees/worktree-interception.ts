// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Register worktree tool_call interception and before_agent_start CWD override.
 *
 * When a worktree is active, rewrites tool paths and commands to target the worktree directory.
 */

import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { FeatureSession } from "../../state/feature-session.js";
import { bashSingleQuote, getActiveWorktreeContext, psSingleQuote } from "./worktree-helpers.js";

/** File tools that require a path parameter */
const FILE_TOOLS_REQUIRED_PATH = new Set(["read", "write", "edit"]);

/** Injected into the system prompt via before_agent_start so the agent never commits .featyard/ files. */
const FY_INSTRUCTION =
  "\n\n⚠️ `.featyard/` files are auto-managed external storage — gitignored, never committed. Never `git add -f` them.";

/** File tools with an optional path parameter */
const FILE_TOOLS_OPTIONAL_PATH = new Set(["ls", "find", "grep"]);

export function registerWorktreeInterception(pi: ExtensionAPI, deps: { handler: FeatureSession }): void {
  const { handler } = deps;

  // --- Worktree tool_call interception (must be before guardrail handler) ---
  pi.on("tool_call", async (event, _ctx) => {
    const wtx = getActiveWorktreeContext(handler);
    if (!wtx) return undefined;
    const { worktreePath } = wtx;

    if (event.toolName === "bash") {
      const input = event.input as { command: string };
      if (!input.command) return undefined;
      input.command = `cd ${bashSingleQuote(worktreePath)} && ${input.command}`;
    } else if (event.toolName === "powershell") {
      // PowerShell (pi ≥ 0.84.3): `&&` is PS7-only, so use the `;` statement separator
      // with Set-Location, and PS single-quote escaping (internal ' doubled).
      const input = event.input as { command: string };
      if (!input.command) return undefined;
      input.command = `Set-Location ${psSingleQuote(worktreePath)}; ${input.command}`;
    } else if (FILE_TOOLS_REQUIRED_PATH.has(event.toolName)) {
      const input = event.input as { path: string };
      if (!path.isAbsolute(input.path)) {
        input.path = path.resolve(worktreePath, input.path);
      }
    } else if (FILE_TOOLS_OPTIONAL_PATH.has(event.toolName)) {
      const input = event.input as { path?: string };
      if (input.path === undefined || input.path === "") {
        input.path = worktreePath;
      } else if (!path.isAbsolute(input.path)) {
        input.path = path.resolve(worktreePath, input.path);
      }
    }
    return undefined;
  });

  // --- System prompt update for worktree CWD and .featyard/ storage warning ---
  // NOTE: pi >= 1.2.0 fires before_agent_start for user prompts AND for custom-message
  // runs started by pi.sendMessage(..., { triggerTurn: true }) — the event is a union and
  // only `systemPrompt` is common to both branches (which is all this handler touches).
  // featyard does not use triggerTurn today; if it ever does, this handler will (correctly)
  // rewrite the CWD line and append the .featyard/ instruction on those runs too.
  pi.on("before_agent_start", async (event, _ctx) => {
    let modified = event.systemPrompt;
    const wtx = getActiveWorktreeContext(handler);
    if (wtx) {
      modified = modified.replace(/Current working directory: .+/, `Current working directory: ${wtx.worktreePath}`);
    }
    // Append .featyard/ external storage instruction (idempotent — safe if multiple handlers run)
    modified += FY_INSTRUCTION;
    if (modified === event.systemPrompt) return undefined;
    return { systemPrompt: modified };
  });
}
