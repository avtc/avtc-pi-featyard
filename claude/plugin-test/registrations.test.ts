// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/** What the plugin's hooks module registers at the host when a session starts. */

import { expect, test } from "claude-code/testing";
import { AGENTS, COMMANDS, TOOLS } from "./registered.js";
import { asked, NO_NODE, NO_NODE_NOTICE, started, WITH_NODE } from "./session.js";

test("the engine is started from the plugin's folder, and told of the session", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  expect(engine.spawned).toHaveLength(1);
  const [node, entry, config] = engine.spawned[0]?.argv ?? [];
  expect(node).toBe("/usr/bin/node");
  expect(entry?.endsWith("node_modules/avtc-claude-pi-bridge/dist/engine/main.mjs")).toBe(true);
  expect(config?.endsWith("engine.config.json")).toBe(true);
  expect(engine.events("session.start")).toEqual([{ reason: "startup" }]);
  expect(engine.host.toasts).toEqual([]);
});

test("the tools of featyard and of the todo list are registered under pi's names, none of them deferred", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  expect(engine.host.tools).toEqual(TOOLS.map((tool) => ({ ...tool, isDeferred: false })));
});

test("each command is registered under its name at the host", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  expect(engine.host.commands).toEqual(
    COMMANDS.map((command) => ({ name: command.hostName, description: command.description })),
  );
});

test("each role is registered as an agent type and as its twin, with the role's tools", async ($, on) => {
  const { engine } = await started($, on, WITH_NODE);
  expect(asked(engine, "agent.register")).toEqual(
    AGENTS.map(({ name, description, prompt, tools }) => ({ name, description, prompt, tools })),
  );
});

test("without Node the plugin starts nothing, registers nothing and says why once", async ($, on) => {
  const { engine } = await started($, on, NO_NODE);
  expect(engine.spawned).toEqual([]);
  expect(engine.host.tools).toEqual([]);
  expect(engine.host.commands).toEqual([]);
  expect(asked(engine, "agent.register")).toEqual([]);
  expect(engine.host.toasts).toEqual([NO_NODE_NOTICE]);
});
