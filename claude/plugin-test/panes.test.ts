// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/** featyard's settings pane: what it shows on every surface, and where a change goes. */

import { expect, test } from "claude-code/testing";
import { asked, NOTHING_SAID, PLUGIN, SURFACES, started, WITH_NODE } from "./session.js";

const PANE_ID = "settings-fy-settings";
const PANE = {
  plugin: PLUGIN,
  component: "Pane",
  requestId: PANE_ID,
  props: {
    title: "Featyard Settings",
    isFocused: true,
    bodyColumns: 120,
    placement: "dock",
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const;

/** A part of featyard's settings, as the engine hands them over when `/fy-settings` ran. */
const SETTINGS = {
  command: "fy:settings",
  title: "Featyard Settings",
  subtitle: "avtc-pi-featyard",
  levels: ["session", "project", "global"],
  schema: {
    settings: [
      {
        id: "branchPolicy",
        label: "Branch policy",
        description:
          "Where the agent works: current-branch (pair programming, no isolation) or worktree (autonomous, separate directory)",
        type: "string",
        defaultValue: "current-branch",
        presets: ["current-branch", "worktree"],
      },
      {
        id: "testingDiscipline",
        label: "Testing discipline",
        description: "TDD enforcement: tdd-strict (block violations), tdd-advisory (warn only), off",
        type: "string",
        defaultValue: "tdd-advisory",
        presets: ["tdd-strict", "tdd-advisory", "off"],
      },
    ],
    tabs: [
      { label: "Workflow", settingIds: ["branchPolicy"] },
      { label: "Guardrails", settingIds: ["testingDiscipline"] },
    ],
  },
  values: { branchPolicy: "current-branch", testingDiscipline: "tdd-advisory" },
};

test("the settings pane opens under its title and shows a setting's value on every surface", async ($, on) => {
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.effect({ type: "pane", id: "settings.fy:settings", kind: "settings", data: SETTINGS });
  await clock.settle();
  expect(asked(engine, "ui.open")).toMatchObject([{ id: PANE_ID, title: "Featyard Settings · avtc-pi-featyard" }]);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface });
    expect((await ui.find({ key: "branchPolicy" }))?.text, surface).toBe("current-branch");
    await ui.unmount();
  }
});

test("a picked value goes to the engine, and a save names where the settings are kept", async ($, on) => {
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.answer = (call) =>
    call.op === "event" && call.event === "settings.set"
      ? {
          done: {
            result: { isAccepted: true, values: { branchPolicy: "worktree", testingDiscipline: "tdd-advisory" } },
            effects: [],
          },
        }
      : NOTHING_SAID;
  engine.effect({ type: "pane", id: "settings.fy:settings", kind: "settings", data: SETTINGS });
  await clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  await ui.press({ key: "branchPolicy" });
  expect((await ui.find({ key: "pick:1" }))?.text).toContain("worktree");
  await ui.press({ key: "pick:1" });
  await clock.settle();
  expect(engine.events("settings.set")).toEqual([
    { command: "fy:settings", key: "branchPolicy", value: "worktree", level: null },
  ]);
  expect((await ui.find({ key: "branchPolicy" }))?.text).toBe("worktree");

  await ui.press({ key: "settings-save-project" });
  await clock.settle();
  expect(engine.events("settings.save")).toEqual([{ command: "fy:settings", level: "project" }]);
  await ui.unmount();
});

test("the pane closes when the engine takes it away", async ($, on) => {
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.effect({ type: "pane", id: "settings.fy:settings", kind: "settings", data: SETTINGS });
  await clock.settle();
  engine.effect({ type: "pane", id: "settings.fy:settings", kind: "settings", data: null });
  await clock.settle();
  expect(asked(engine, "ui.close")).toMatchObject([{ id: PANE_ID }]);
});
