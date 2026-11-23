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
import { isDeepStrictEqual } from "node:util";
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

/** The folders of a session. */
type Folders = Omit<PlayedSession, "host">;

/** No folder of its own: the session plays in another one's. */
const NO_BASE = null;

const opened: { host: FakeHost; base: string | null }[] = [];

/** The folders of a session, under `base`. */
function foldersIn(base: string): Folders {
  return {
    repo: path.join(base, "repo"),
    configDir: path.join(base, "config"),
    dataDir: path.join(base, "data"),
    home: path.join(base, "home"),
  };
}

/** The variables of a session whose person names featyard's data root. */
function rootNamed(folders: Folders): Record<string, string> {
  return { FEATYARD_DATA_DIR: folders.dataDir, PI_FY_HOME: folders.home };
}

/**
 * The variables of a session whose person names no data root: the engine finds one by the
 * plugin's rules, with the session's `home` for the person's home folder.
 */
function rootFound(folders: Folders): Record<string, string> {
  return { FEATYARD_DATA_DIR: "", PI_FY_HOME: folders.home, USERPROFILE: folders.home, HOME: folders.home };
}

/**
 * The engine is no test process, though a suite starts it: it keeps its board in a database
 * of its own, under the session's data root.
 */
const NOT_A_TEST = { VITEST: "", NODE_ENV: "" };

/** A host that is not started yet, in `folders`; the test's end closes it, and removes `base` with it. */
function hostIn(
  folders: Folders,
  base: string | null,
  overrides: Partial<FakeHostSetup>,
  env: Record<string, string>,
): PlayedSession {
  const host = createFakeHost({
    ...fakeHostSetup(PLUGIN, folders.repo, folders.configDir),
    ...overrides,
    env: { ...NOT_A_TEST, ...env, ...overrides.env },
  });
  opened.push({ host, base });
  return { host, ...folders };
}

/** New folders for a session, with a repository in them. */
function newFolders(): { base: string; folders: Folders } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "fy-claude-"));
  const folders = foldersIn(base);
  for (const dir of Object.values(folders)) fs.mkdirSync(dir);
  initGitDir(folders.repo);
  return { base, folders };
}

/** A session that is not started yet; `overrides` change the host's setup. */
export function openSession(overrides: Partial<FakeHostSetup>): PlayedSession {
  const { base, folders } = newFolders();
  return hostIn(folders, base, overrides, rootNamed(folders));
}

/**
 * A session, not started yet, whose person names no data root: the engine finds it by the
 * plugin's rules, taking the session's `home` for the person's home folder.
 */
export function openUnrooted(overrides: Partial<FakeHostSetup>): PlayedSession {
  const { base, folders } = newFolders();
  return hostIn(folders, base, overrides, rootFound(folders));
}

/**
 * Another process of the host in the folders of `session`, not started yet: what a person gets
 * who quits and starts the host again in the same project. `session` is closed first.
 */
export async function reopen(session: PlayedSession, overrides: Partial<FakeHostSetup>): Promise<PlayedSession> {
  await session.host.close();
  const { host: _closed, ...folders } = session;
  return hostIn(folders, NO_BASE, overrides, rootNamed(folders));
}

/**
 * Another process of the host in the folders of `session`, not started yet, beside the first
 * one: what a person gets who starts the host in a second terminal of the same project.
 */
export function openBeside(session: PlayedSession, overrides: Partial<FakeHostSetup>): PlayedSession {
  const { host: _first, ...folders } = session;
  return hostIn(folders, NO_BASE, overrides, rootNamed(folders));
}

/**
 * A session of another project, not started yet, whose person names the data root of
 * `session`: its own repository, the other folders shared.
 */
export function openOtherProject(session: PlayedSession, overrides: Partial<FakeHostSetup>): PlayedSession {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "fy-claude-"));
  const { host: _first, ...shared } = session;
  const folders = { ...shared, repo: path.join(base, "other") };
  fs.mkdirSync(folders.repo);
  initGitDir(folders.repo);
  return hostIn(folders, base, overrides, rootNamed(folders));
}

/**
 * The person's settings of the hosted extension `extension` (`avtc-pi-featyard`,
 * `avtc-pi-todo`), for every project. Written before the session starts: the
 * engine reads them when it loads the extension.
 */
export function writeSettings(
  session: PlayedSession,
  extension: string,
  values: Record<string, string | number | boolean>,
): void {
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
  const sessions = opened.splice(0);
  // Every host first: one that plays beside another works in the other's folders.
  for (const { host } of sessions) await host.close();
  for (const { base } of sessions) {
    if (base === NO_BASE) continue;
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

/** Where the bridge keeps what the plugin's extensions appended to a session. */
function journalFile(session: PlayedSession, sessionId: string): string {
  return path.join(session.configDir, "pi-bridge", "sessions", "featyard", sessionId, "main.jsonl");
}

/** One entry of a session's journal: who wrote it, and what. */
export interface JournalEntry {
  customType: string;
  data: unknown;
}

/**
 * What the extensions appended to the session `sessionId`, oldest first;
 * nothing for a session without a journal, and nothing while the engine
 * holds the file (Windows refuses a read of a file that is being copied).
 */
export function journalOf(session: PlayedSession, sessionId: string): JournalEntry[] {
  const file = journalFile(session, sessionId);
  if (!fs.existsSync(file)) return [];
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EBUSY") return [];
    throw error;
  }
  const lines = text.split("\n");
  return lines
    .filter((line) => line !== "")
    .map((line) => {
      const { customType, data } = JSON.parse(line) as JournalEntry;
      return { customType, data };
    });
}

/** The host wrote the running session's transcript: the file is there. Resolves to its path. */
export function keepTranscript(session: PlayedSession): string {
  const file = session.host.session().transcriptPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{}\n");
  return file;
}

/** Where the `.featyard` link of the folder `dir` leads. */
export function storeOf(dir: string): string {
  return fs.readlinkSync(path.join(dir, ".featyard"));
}

/** The engine dies as in a crash, and the plugin starts another one. */
export async function restartEngine(host: FakeHost): Promise<void> {
  const engines = host.children.length;
  await host.killEngine();
  await host.until("another engine", () => host.children.length > engines && host.availability().kind === "ready");
}

/** How long the band is waited for, and how often it is looked at meanwhile. */
const BAND_WAIT_MS = 10_000;
const BAND_POLL_MS = 25;

/**
 * The band once it is drawn as `lines`. What a session shows comes a moment after the session
 * started or was replaced; when `lines` do not come in time, the answer is what is drawn instead.
 */
export function bandWhen(session: PlayedSession, lines: string[]): Promise<string[]> {
  return bandAtWhen(session, COLUMNS, lines);
}

/** `bandWhen` for a band the host draws `columns` wide. */
export async function bandAtWhen(session: PlayedSession, columns: number, lines: string[]): Promise<string[]> {
  const deadline = Date.now() + BAND_WAIT_MS;
  for (;;) {
    const band = await session.host.band(columns);
    if (isDeepStrictEqual(band, lines) || Date.now() >= deadline) return band;
    await new Promise((resolve) => setTimeout(resolve, BAND_POLL_MS));
  }
}

/**
 * From now on the person picks, of a question's options, the one that is among `labels`,
 * and the first one of a question that offers none of them.
 */
export function picking(host: FakeHost, labels: string[]): void {
  host.answers.ask = async (_question, options) =>
    options.find((option) => labels.includes(option)) ?? options[0] ?? "";
}

/**
 * From now on the person leaves every question unanswered. The answer gives the last
 * question asked the option the person picks after all.
 */
export function leftAlone(host: FakeHost): (option: string) => void {
  let answerLast: (option: string) => void = () => undefined;
  host.answers.ask = () =>
    new Promise<string>((resolve) => {
      answerLast = resolve;
    });
  return (option) => answerLast(option);
}

/** The variables a host sets for featyard, and pi does not. */
const HOST_VARIABLES = ["PI_FY_DATA_DIR", "PI_FY_HOST"];

/**
 * Run `run` the way featyard's code runs in a pi process of the session's project: in the
 * repository, with the session's `home` for the person's home folder, and no host's variables.
 */
export function asPi<Result>(session: PlayedSession, run: () => Result): Result {
  const savedCwd = process.cwd();
  const saved = Object.fromEntries(["PI_FY_HOME", ...HOST_VARIABLES].map((name) => [name, process.env[name]]));
  process.chdir(session.repo);
  process.env.PI_FY_HOME = session.home;
  for (const name of HOST_VARIABLES) delete process.env[name];
  try {
    return run();
  } finally {
    process.chdir(savedCwd);
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
