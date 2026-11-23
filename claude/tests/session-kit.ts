// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * A session of the plugin a suite plays: the real engine with the plugin's
 * `engine.config.json`, in a throwaway repository, with folders of its own
 * for the engine's files, featyard's data and its home. Nothing of the
 * person's is read or written.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFakeHost, type FakeHost, type FakeHostSetup, fakeHostSetup } from "avtc-claude-pi-bridge/testing";
import type { FeatureState } from "../../src/state/feature-state.js";
import { initGitDir } from "../../tests/helpers/git-template.js";

/** The plugin's folder. */
export const PLUGIN = fileURLToPath(new URL("..", import.meta.url));

/** The band's width the suites draw it at: wide enough for a whole line. */
export const COLUMNS = 120;

/** How often a folder still held by a process that just ended is tried again, and how long between. */
const REMOVE_RETRIES = 5;
const REMOVE_RETRY_MS = 100;

export interface PlayedSession {
  host: FakeHost;
  /** The repository the session works in. */
  repo: string;
  /** The folder the engine keeps its files in. */
  configDir: string;
  /** featyard's data root. */
  dataDir: string;
  /** featyard's home. */
  home: string;
}

const opened: { host: FakeHost; base: string }[] = [];

/** A session that is not started yet; `overrides` change the host's setup. */
export function openSession(overrides: Partial<FakeHostSetup>): PlayedSession {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "fy-claude-"));
  const repo = path.join(base, "repo");
  const configDir = path.join(base, "config");
  const dataDir = path.join(base, "data");
  const home = path.join(base, "home");
  for (const dir of [repo, configDir, dataDir, home]) fs.mkdirSync(dir);
  initGitDir(repo);
  const host = createFakeHost({
    ...fakeHostSetup(PLUGIN, repo, configDir),
    ...overrides,
    env: { FEATYARD_DATA_DIR: dataDir, PI_FY_HOME: home, ...overrides.env },
  });
  opened.push({ host, base });
  return { host, repo, configDir, dataDir, home };
}

/**
 * The person's settings of the hosted extension `extension` (`avtc-pi-featyard`,
 * `avtc-pi-todo`), for every project. Written before the session starts: the
 * engine reads them when it loads the extension.
 */
export function writeSettings(session: PlayedSession, extension: string, values: Record<string, string>): void {
  fs.writeFileSync(path.join(session.configDir, `${extension}-settings.json`), JSON.stringify(values));
}

/** Where the bridge's own settings are, under a config folder and under a project's `.claude`. */
const BRIDGE_SETTINGS = ["pi-bridge", "settings.json"];
const FIXTURES = fileURLToPath(new URL("./fixtures/pi-bridge-settings/", import.meta.url));

/**
 * The bridge's settings file of the session, taken from the fixture `fixture`: the person's
 * (`global`, for every project) or the project's. It holds the model settings of the hosted
 * extensions, by section. Written before the session starts.
 */
export function useBridgeSettings(session: PlayedSession, level: "global" | "project", fixture: string): void {
  const root = level === "global" ? session.configDir : path.join(session.repo, ".claude");
  const file = path.join(root, ...BRIDGE_SETTINGS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, `${fixture}.json`), file);
}

/**
 * The repository gets its first commit. What needs a history works from then on: a worktree
 * for a feature, and the check that tests are written before the source they cover.
 */
export function commitRepo(session: PlayedSession): void {
  const identity = ["-c", "user.name=featyard-suite", "-c", "user.email=suite@example.invalid"];
  execFileSync(
    "git",
    [...identity, "-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "-m", "The first commit"],
    { cwd: session.repo, stdio: "ignore" },
  );
}

/** A session the host has started, after `prepare` put the person's files in place. */
export async function startWith(
  overrides: Partial<FakeHostSetup>,
  prepare: (session: PlayedSession) => void,
): Promise<PlayedSession> {
  const session = openSession(overrides);
  prepare(session);
  await session.host.start("startup");
  return session;
}

/** A session the host has started. */
export async function startSession(overrides: Partial<FakeHostSetup>): Promise<PlayedSession> {
  const session = openSession(overrides);
  await session.host.start("startup");
  return session;
}

/** End every session a test opened and remove its folders. For `afterEach`. */
export async function closeSessions(): Promise<void> {
  for (const { host, base } of opened.splice(0)) {
    await host.close();
    try {
      fs.rmSync(base, { recursive: true, force: true, maxRetries: REMOVE_RETRIES, retryDelay: REMOVE_RETRY_MS });
    } catch {
      // A folder a process still holds stays in the temp folder.
    }
  }
}

/** Where the session's repository keeps the state of the feature `slug`. */
export function stateFileOf(session: PlayedSession, slug: string): string {
  return path.join(session.repo, ".featyard", "feature-state", `${slug}.json`);
}

/** The state of the feature `slug` as the engine wrote it; null while there is none. */
export function stateOf(session: PlayedSession, slug: string): FeatureState | null {
  const file = stateFileOf(session, slug);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8")) as FeatureState;
}

/** The band as the host draws it. */
export function bandOf(session: PlayedSession): Promise<string[]> {
  return session.host.band(COLUMNS);
}
