// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    isolate: false,
    setupFiles: ["tests/setup.ts"],
    // The suites start git and node processes of their own: with a worker for every CPU they
    // starve each other, and tests run into their timeouts.
    maxWorkers: "40%",
  },
});
