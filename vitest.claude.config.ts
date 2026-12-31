// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { defineConfig } from "vitest/config";

// The Claude plugin's suites. Each file runs in a worker of its own, without
// the setup the extension's unit tests share.
//
// A suite is named `*.suite.ts`: `claude plugin test` runs every `*.test.ts`
// under the plugin's folder in Claude Code's own loader, where no Node runs.
// Those are the specs in `claude/plugin-test/`.
//
// Each worker starts without the person's environment (worker-env.ts): the engine a
// suite starts inherits the worker's variables, and takes the person's settings for the
// session's own when the process that started vitest carries them.
export default defineConfig({
  test: {
    include: ["claude/tests/**/*.suite.ts"],
    setupFiles: ["claude/tests/worker-env.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Each suite starts engines, processes of their own: with a worker for every CPU an engine
    // may not start in the time a suite waits for it.
    maxWorkers: "40%",
  },
});
