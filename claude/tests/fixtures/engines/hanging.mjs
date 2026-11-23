// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

// The plugin's own engine, which stops answering once the file named by
// FY_SUITE_HANG_FILE is there: the thread that serves the hooks' calls blocks
// until the process is ended.

import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const LOOK_EVERY_MS = 20;
const FOR_GOOD_MS = 600_000;
const hangFile = process.env.FY_SUITE_HANG_FILE ?? "";

setInterval(() => {
  if (hangFile !== "" && existsSync(hangFile)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, FOR_GOOD_MS);
  }
}, LOOK_EVERY_MS).unref();

await import(pathToFileURL(process.env.FY_SUITE_ENGINE ?? "").href);
