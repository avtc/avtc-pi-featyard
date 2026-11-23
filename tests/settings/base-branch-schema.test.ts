// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The `baseBranch` setting's own shape. The branch a project is based on is
 * any branch of the repository; the presets are the common names the picker
 * offers, not the only values the setting takes.
 */

import { describe, expect, test } from "vitest";
import { FEATYARD_SCHEMA } from "../../src/settings/settings-schema.js";

const baseBranch = FEATYARD_SCHEMA.settings.find((setting) => setting.id === "baseBranch");

describe("FEATYARD_SCHEMA — baseBranch", () => {
  test("offers the common branch names, and `ask` for none", () => {
    expect(baseBranch?.type).toBe("string");
    expect(baseBranch?.defaultValue).toBeNull();
    expect(baseBranch?.presets).toEqual([
      ["ask", null],
      ["main", "main"],
      ["master", "master"],
      ["develop", "develop"],
    ]);
  });

  test("takes a branch name that is none of the offered ones", () => {
    // Without the flag a string setting with presets takes its presets only: a branch the
    // person typed or picked would be dropped, and the base branch asked for again.
    expect(baseBranch?.supportsCustomValues).toBe(true);
  });
});
