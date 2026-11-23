// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/** The agent types the model is offered: each role's type, and never its twin. */

import type { On } from "claude-code";
import { type Engine, expect, test } from "claude-code/testing";
import { ROLES, TWIN } from "./registered.js";
import { PLUGIN, started, WITH_NODE } from "./session.js";

/** Where a plugin the person loaded stands among the plugins. */
const PLUGIN_TIER = "user";

/** The host offers every type that reaches it. */
function hostOffers(on: On): void {
  on("agent.offer", () => ({ isOffered: true }));
}

/** Whether the model is offered the type `agent`; `agentId` names an agent of the type to resume. */
async function offered($: Engine, agent: string, agentId: string | null): Promise<boolean> {
  const offer = {
    agent,
    description: "an agent type",
    source: "plugin",
    provider: { plugin: PLUGIN, tier: PLUGIN_TIER },
  } as const;
  const answer = await $.agent.offer(agentId === null ? offer : { ...offer, agentId });
  return answer.isOffered;
}

test("the model is offered each role's type, and none of the twins", async ($, on) => {
  hostOffers(on);
  await started($, on, WITH_NODE);
  for (const role of ROLES) {
    expect(await offered($, `${PLUGIN}:${role.name}`, null), role.name).toBe(true);
    expect(await offered($, `${PLUGIN}:${role.name}${TWIN}`, null), role.name).toBe(false);
  }
});

test("an agent of a twin's type that runs already may be resumed", async ($, on) => {
  hostOffers(on);
  await started($, on, WITH_NODE);
  expect(await offered($, `${PLUGIN}:fy-implementer${TWIN}`, "agent-1")).toBe(true);
});

test("the types of the host and of other plugins are left to the host", async ($, on) => {
  hostOffers(on);
  await started($, on, WITH_NODE);
  expect(await offered($, "general-purpose", null)).toBe(true);
  expect(await offered($, `other:fy-implementer${TWIN}`, null)).toBe(true);
});
