// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { digest, goldenCases, joinArtifacts, renderGoldenArtifacts } from "../helpers/golden-matrix.js";

/**
 * Golden render: every prompt artifact (skills, agent bodies, the task-gate block, the finish
 * instructions) rendered through the real template pipeline, across the settings matrix.
 *
 * The committed snapshot pins the text the model reads. A change to any prompt source shows up
 * here; refresh with `UPDATE_GOLDEN=1 npx vitest run tests/prompts/golden-render.test.ts` and
 * review the diff of `default.txt`.
 *
 * Storage: the `default` case as full text, every case as per-artifact digests in `manifest.json`.
 */

const GOLDEN_DIR = path.join(import.meta.dirname, "__golden__", "pi");
const MANIFEST_FILE = path.join(GOLDEN_DIR, "manifest.json");
const DEFAULT_FILE = path.join(GOLDEN_DIR, "default.txt");
const IS_UPDATE = process.env.UPDATE_GOLDEN === "1";

type Manifest = Record<string, Record<string, string>>;

function readManifest(): Manifest {
  if (!fs.existsSync(MANIFEST_FILE)) return {};
  return JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8")) as Manifest;
}

describe("golden render (pi host)", () => {
  const cases = goldenCases();
  const committed = readManifest();
  const actual: Manifest = {};
  let defaultText = "";

  for (const goldenCase of cases) {
    test(`renders ${goldenCase.name}`, async () => {
      const artifacts = await renderGoldenArtifacts(goldenCase, {});
      for (const [name, text] of Object.entries(artifacts)) {
        // The subagent prompt transformer runs the generic pass only, which has no handler for the
        // worktree-context marker: agent bodies keep it.
        const checked = name.startsWith("agent:") ? text.replaceAll("{{PI_FY_WORKTREE_CONTEXT}}", "") : text;
        expect(checked, `${goldenCase.name} / ${name} leaves a placeholder unresolved`).not.toMatch(
          /\{\{PI_FY_[A-Z_:a-z|+-]*\}\}/,
        );
      }
      actual[goldenCase.name] = Object.fromEntries(
        Object.entries(artifacts).map(([name, text]) => [name, digest(text)]),
      );
      if (goldenCase.name === "default") defaultText = joinArtifacts(artifacts);
      if (!IS_UPDATE) expect(actual[goldenCase.name]).toEqual(committed[goldenCase.name]);
    });
  }

  test("the default case matches its committed full text", () => {
    if (IS_UPDATE) {
      fs.mkdirSync(GOLDEN_DIR, { recursive: true });
      fs.writeFileSync(DEFAULT_FILE, defaultText, "utf8");
      fs.writeFileSync(MANIFEST_FILE, `${JSON.stringify(actual, null, 1)}\n`, "utf8");
      return;
    }
    expect(defaultText).toBe(fs.readFileSync(DEFAULT_FILE, "utf8"));
    expect(Object.keys(committed).sort()).toEqual(cases.map((goldenCase) => goldenCase.name).sort());
  });
});
