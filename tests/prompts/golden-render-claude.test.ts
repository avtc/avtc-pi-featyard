// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { digest, type GoldenCase, joinArtifacts, renderGoldenArtifacts } from "../helpers/golden-matrix.js";

/**
 * Golden render for the Claude host (`PI_FY_HOST=claude`): the same artifacts as the pi golden,
 * with every subagent dispatch written for the Agent tool.
 *
 * Refresh with `UPDATE_GOLDEN=1 npx vitest run tests/prompts/golden-render-claude.test.ts` and
 * review the diff of `default.txt`.
 */

const GOLDEN_DIR = path.join(import.meta.dirname, "__golden__", "claude");
const MANIFEST_FILE = path.join(GOLDEN_DIR, "manifest.json");
const DEFAULT_FILE = path.join(GOLDEN_DIR, "default.txt");
const IS_UPDATE = process.env.UPDATE_GOLDEN === "1";

type Manifest = Record<string, Record<string, string>>;

interface ClaudeCase extends GoldenCase {
  env: Record<string, string>;
}

const CLAUDE = { PI_FY_HOST: "claude" };

/** Settings and host variables that change the dispatch text. */
const CASES: ClaudeCase[] = [
  { name: "default", settings: {}, env: CLAUDE },
  { name: "implementMode=subagent-driven", settings: { implementMode: "subagent-driven" }, env: CLAUDE },
  { name: "featureReviewMode=comprehensive", settings: { featureReviewMode: "comprehensive" }, env: CLAUDE },
  { name: "planReviewMode=in-session", settings: { planReviewMode: "in-session" }, env: CLAUDE },
  { name: "nestedResearchers=on", settings: { nestedResearchers: "on" }, env: CLAUDE },
  { name: "branchPolicy=worktree", settings: { branchPolicy: "worktree" }, env: CLAUDE },
  {
    name: "nestedResearchers=on,nesting=off",
    settings: { nestedResearchers: "on" },
    env: { ...CLAUDE, PI_FY_CAP_NESTED_SUBAGENTS: "0" },
  },
  { name: "forkMode=fork", settings: {}, env: { ...CLAUDE, PI_SUBAGENT_FORK_MODE: "fork" } },
  {
    name: "forkMode=new+fork,featureReviewMode=comprehensive",
    settings: { featureReviewMode: "comprehensive" },
    env: { ...CLAUDE, PI_SUBAGENT_FORK_MODE: "new+fork" },
  },
];

function readManifest(): Manifest {
  if (!fs.existsSync(MANIFEST_FILE)) return {};
  return JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8")) as Manifest;
}

describe("golden render (claude host)", () => {
  const committed = readManifest();
  const actual: Manifest = {};
  let defaultText = "";

  for (const claudeCase of CASES) {
    test(`renders ${claudeCase.name}`, async () => {
      const artifacts = await renderGoldenArtifacts(claudeCase, claudeCase.env);
      for (const [name, text] of Object.entries(artifacts)) {
        const where = `${claudeCase.name} / ${name}`;
        expect(text, `${where} keeps pi dispatch syntax`).not.toContain("subagent(");
        expect(text, `${where} tells the model to pass a working directory to a dispatch`).not.toContain("cwd:");
        expect(text, `${where} dispatches an agent type without the plugin namespace`).not.toMatch(
          /subagent_type: ["'`]fy-/,
        );
      }
      actual[claudeCase.name] = Object.fromEntries(
        Object.entries(artifacts).map(([name, text]) => [name, digest(text)]),
      );
      if (claudeCase.name === "default") defaultText = joinArtifacts(artifacts);
      if (!IS_UPDATE) expect(actual[claudeCase.name]).toEqual(committed[claudeCase.name]);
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
    expect(Object.keys(committed).sort()).toEqual(CASES.map((claudeCase) => claudeCase.name).sort());
  });
});
