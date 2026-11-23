// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/** The plugin's commands as the person runs them: each goes to the engine under pi's name. */

import { type Engine, expect, test } from "claude-code/testing";
import { COMMANDS } from "./registered.js";
import { asked, NO_NODE, NO_NODE_NOTICE, started, WITH_NODE } from "./session.js";

const TYPED = { kind: "composer" } as const;
const PRESENTATION = { isFullscreen: false, columns: 120 };

/** The person runs the slash command `command` with `args`. Resolves to what the command answers. */
function ran($: Engine, command: string, args: string): Promise<{ text?: string }> {
  return $.command.run({ command, args, origin: TYPED, presentation: PRESENTATION });
}

test("each command of the plugin is handed to the engine under pi's name, and the host runs none of them", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  for (const command of COMMANDS) expect(await ran($, command.hostName, "a note"), command.hostName).toEqual({});
  expect(engine.calls.filter((call) => call.op === "command")).toMatchObject(
    COMMANDS.map((command) => ({ op: "command", name: command.name, args: "a note" })),
  );
  expect(asked(engine, "command.run")).toEqual([]);
});

test("a command of the host's is left to the host", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  await ran($, "help", "");
  expect(engine.calls.filter((call) => call.op === "command")).toEqual([]);
  expect(asked(engine, "command.run")).toMatchObject([{ command: "help", args: "" }]);
});

test("without Node the host knows none of the plugin's commands, and a command of the host's still runs", async ($, on) => {
  const { engine } = await started($, on, NO_NODE);
  expect(engine.host.commands).toEqual([]);
  expect(engine.host.toasts).toEqual([NO_NODE_NOTICE]);
  await ran($, "help", "");
  expect(asked(engine, "command.run")).toMatchObject([{ command: "help", args: "" }]);
});
