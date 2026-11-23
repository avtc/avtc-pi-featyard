// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { defineConfig } from "vitest/config";

// The Claude plugin's suites. Each file runs in a worker of its own, without
// the setup the extension's unit tests share.
//
// A suite is named `*.suite.ts`: `claude plugin test` runs every `*.test.ts`
// under the plugin's folder in Claude Code's own loader, where no Node runs.
// Those are the specs in `claude/plugin-test/`.
export default defineConfig({
  test: {
    include: ["claude/tests/**/*.suite.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
