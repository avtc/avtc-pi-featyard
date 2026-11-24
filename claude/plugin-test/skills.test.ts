// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The plugin's skills. A skill's file in the plugin is a stub that holds the
 * person's arguments alone: what the model reads in its place is the text the
 * engine renders for the session's state.
 */

import type { On } from "claude-code";
import { type Engine, expect, test } from "claude-code/testing";
import { NO_NODE, NOTHING_SAID, started, WITH_NODE } from "./session.js";

const RENDERED = "# Design phase\n\nResearch the codebase, then settle the design with the user.";

/** The host expands a skill to the stub's own text. */
function hostExpands(on: On): void {
  on("skill.prompt", (_$, e) => ({ text: e.text }));
}

/** The stub of `skill` as the host hands it over when the person runs it with `args`. */
function stubOf(skill: string, args: string): string {
  return `Base directory for this skill: /plugins/featyard/skills/${skill}\n\n${args}`;
}

/** The person runs the plugin's skill `skill` with `args`. Resolves to what the model reads. */
async function ran($: Engine, skill: string, args: string): Promise<string> {
  const answer = await $.skill.prompt({ skill: `featyard:${skill}`, text: stubOf(skill, args), source: "plugin" });
  return answer.text;
}

test("the model reads the engine's text in the place of a skill's stub", async ($, on) => {
  hostExpands(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "event" && call.event === "skill.prompt"
      ? { done: { result: { text: RENDERED, isDropped: false }, effects: [] } }
      : NOTHING_SAID;
  expect(await ran($, "fy-design", "an importer for CSV files")).toBe(RENDERED);
  expect(engine.events("skill.prompt")).toEqual([{ name: "fy-design", args: "an importer for CSV files" }]);
});

test("what the extensions add beside a skill follows its text", async ($, on) => {
  hostExpands(on);
  const { engine } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "event" && call.event === "skill.prompt"
      ? {
          done: {
            result: { text: RENDERED, isDropped: false },
            effects: [{ type: "context", text: "The feature works in its worktree." }],
          },
        }
      : NOTHING_SAID;
  expect(await ran($, "fy-implement", "")).toBe(`${RENDERED}\n\nThe feature works in its worktree.`);
});

test("without the engine the model is told why there is no skill", async ($, on) => {
  hostExpands(on);
  await started($, on, NO_NODE);
  expect(await ran($, "fy-design", "an importer")).toBe(
    "featyard is unavailable: Node ≥ 22.19 not found. Fix it and run the skill again.",
  );
});

test("a skill of another plugin is left to the host", async ($, on) => {
  hostExpands(on);
  const { engine } = await started($, on, WITH_NODE);
  const answer = await $.skill.prompt({ skill: "other:fy-design", text: "its own text", source: "plugin" });
  expect(answer.text).toBe("its own text");
  expect(engine.events("skill.prompt")).toEqual([]);
});
