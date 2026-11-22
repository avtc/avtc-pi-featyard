// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

import { defineConfig } from "vitest/config";

// The Claude plugin's suites. Each file runs in a worker of its own, without
// the setup the extension's unit tests share.
export default defineConfig({
  test: {
    include: ["claude/tests/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
