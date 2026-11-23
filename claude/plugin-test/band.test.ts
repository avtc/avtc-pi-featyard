// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/** The plugin's rows of the band above the prompt, on every surface. */

import { expect, test } from "claude-code/testing";
import { NO_NODE, NO_NODE_NOTICE, PLUGIN, SURFACES, started, WITH_NODE } from "./session.js";

/** The band as the host draws it while the prompt waits: nothing collapsed, no survey. */
const PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 120,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
};
const BAND = { plugin: PLUGIN, component: "AbovePrompt", props: PROPS } as const;
const FEATURE_LINE = "🅵 ■■◧□□□□ implement · 1. 2026-01-05-importer ▶ 1 The reader of a file";
const TODO_LINE = "→ 1.1 Read the header row";

test("the feature's line and the todo list's are drawn on every surface", async ($, on) => {
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.effect({ type: "band", lines: [FEATURE_LINE, TODO_LINE] });
  await clock.settle();
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface });
    const texts = (await ui.findAll({ type: "Text" })).map((found) => found.text);
    for (const line of [FEATURE_LINE, TODO_LINE]) {
      expect(
        texts.some((text) => text.includes(line)),
        `${surface}: ${line}`,
      ).toBe(true);
    }
    await ui.unmount();
  }
});

test("a session without a feature has no row of the plugin's", async ($, on) => {
  await started($, on, WITH_NODE);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface });
    expect(await ui.find({ type: "Text", text: "🅵" }), surface).toBeUndefined();
    await ui.unmount();
  }
});

test("a plugin that serves nothing says why in the band", async ($, on) => {
  await started($, on, NO_NODE);
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface });
    expect((await ui.find({ type: "Text", text: /unavailable/ }))?.text, surface).toBe(NO_NODE_NOTICE);
    await ui.unmount();
  }
});

test("a band the host holds for a survey is left to the host", async ($, on) => {
  const { engine, clock } = await started($, on, WITH_NODE);
  engine.effect({ type: "band", lines: [FEATURE_LINE] });
  await clock.settle();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal", props: { ...PROPS, hasSurvey: true } });
  expect(await ui.find({ type: "Text", text: "🅵" })).toBeUndefined();
  await ui.unmount();
});
