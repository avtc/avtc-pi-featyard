// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The environment of a suite's worker (vitest.claude.config.ts loads it before any suite):
 * none of the person's. A suite names the session's own variables itself, through the env
 * session-kit hands the host.
 */
import { isPersonsVariable } from "./persons-env.js";

for (const name of Object.keys(process.env)) {
  if (isPersonsVariable(name)) delete process.env[name];
}
