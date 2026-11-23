// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The script of the engine the plugin's specs play (`claude/plugin-test/`),
 * held to the real engine: a spec names the tools, the commands and the agent
 * types the engine registers at the host, and no other.
 */

import { afterEach, describe, expect, it } from "vitest";
import { AGENTS, COMMANDS, TOOLS, TWIN } from "../plugin-test/registered.js";
import { closeSessions, startSession } from "./session-kit.js";

const names = (registered: readonly { name: string }[]): string[] => registered.map((one) => one.name).sort();

describe("the script of the specs' engine", () => {
  afterEach(closeSessions);

  it("names the tools, the commands and the agent types the real engine registers", async () => {
    const { host } = await startSession({});

    expect(names(TOOLS)).toEqual(names(host.tools));
    expect(COMMANDS.map((command) => command.hostName).sort()).toEqual(names(host.commands));
    expect(names(AGENTS)).toEqual([...new Set(names(host.agents))]);

    for (const agent of AGENTS) {
      const real = host.agentType(agent.name);
      expect(real?.tools, agent.name).toEqual(agent.tools);
      // The model is offered a role's type, never its twin.
      expect(await host.offer(`featyard:${agent.name}`, null), agent.name).toBe(agent.isOffered);
      expect(agent.name.endsWith(TWIN), agent.name).toBe(!agent.isOffered);
    }
  });

  it("names a command at the host as the engine does: pi's name with a dash for its colon", () => {
    for (const command of COMMANDS) expect(command.hostName).toBe(command.name.replace(":", "-"));
  });
});
