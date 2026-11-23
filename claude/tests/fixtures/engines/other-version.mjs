// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

// An engine of another version than the hooks module's: what a hand-edited
// install starts. It says it is ready and serves nothing.

const ready = {
  t: "ready",
  endpoint: { port: 1 },
  token: "0".repeat(64),
  pid: process.pid,
  version: "0.0.0-other",
  protocol: 1,
};
console.log(JSON.stringify(ready));
setInterval(() => {}, 1000);
