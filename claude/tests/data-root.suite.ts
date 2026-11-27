// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * Where the plugin keeps featyard's data: the store of each project's
 * documents and feature states, which the project reaches by its `.featyard`
 * link.
 *
 * The first of these that applies names the root:
 * 1. the folder the person names in `FEATYARD_DATA_DIR`;
 * 2. pi's root, for a project whose `.featyard` already links into pi's
 *    store: the two hosts then work in one store, and neither re-points the
 *    other's link;
 * 3. `featyard` under the host's config folder.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureFeatyardJunction } from "../../src/state/artifact-junction.js";
import {
  asPi,
  bandWhen,
  closeSessions,
  openSession,
  openUnrooted,
  type PlayedSession,
  restartEngine,
  storeOf,
} from "./session-kit.js";
import { featureOf } from "./turn-kit.js";

const SLUG = "2026-01-05-data-root-suite";
const DESIGN_DOC = `.featyard/designs/${SLUG}-design.md`;
const IN_DESIGN = [`🅵 ◧□□□□□□ design · 1. ${SLUG}`];

const INTERACTIVE = {};
/** The host names the session that takes over. */
const NEW_ID = null;

/** pi's data root under the session's home. */
function piRoot(session: PlayedSession): string {
  return path.join(session.home, ".pi", "featyard");
}

/** The plugin's own data root. */
function ownRoot(session: PlayedSession): string {
  return path.join(session.configDir, "featyard");
}

/** pi links the session's project into its store, as its first session in the project does. Resolves to the store. */
function linkedByPi(session: PlayedSession): string {
  return asPi(session, () => ensureFeatyardJunction(session.repo, "current-branch", session.home, "rename"))
    .externalDir;
}

/** The session starts and a feature is taken up in it. */
async function withFeature(session: PlayedSession): Promise<PlayedSession> {
  await session.host.start("startup");
  await session.host.skill("fy-design", DESIGN_DOC);
  expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
  return session;
}

/** Whether the project's store is one of the root `root`, and holds the feature's state. */
function isStoredUnder(session: PlayedSession, root: string): boolean {
  const store = storeOf(session.repo);
  return (
    path.dirname(store) === path.join(root, "artifacts") &&
    fs.existsSync(path.join(store, "feature-state", `${SLUG}.json`))
  );
}

/** What the plugin says of a root it took over from pi. */
function adoptionNotice(session: PlayedSession): string {
  return `featyard: using ${piRoot(session)} — .featyard in this project already links into it`;
}

describe("the root of featyard's data", () => {
  afterEach(closeSessions);

  it("is the folder the person names", async () => {
    const session = await withFeature(openSession(INTERACTIVE));
    expect(isStoredUnder(session, session.dataDir)).toBe(true);
    expect(fs.existsSync(ownRoot(session))).toBe(false);
    expect(session.host.toasts).toEqual([]);
  }, 60_000);

  it("is reached through the project's link with no question: a folder a command makes there joins the session's", async () => {
    const session = await withFeature(openSession(INTERACTIVE));
    // The host would ask about a shell command behind the link, suggesting the folder it leads to.
    const reviews = path.join(session.repo, ".featyard", "reviews", SLUG);
    const suggested = [{ type: "addDirectories", directories: [reviews], destination: "localSettings" }];
    expect(await session.host.permissionRequest("Bash", { command: `mkdir -p "${reviews}"` }, suggested)).toEqual({
      decision: {
        behavior: "allow",
        updatedPermissions: [{ type: "addDirectories", directories: [reviews], destination: "session" }],
      },
    });
    // A folder outside the store stays the person's to allow.
    const elsewhere = [
      { type: "addDirectories", directories: [path.dirname(session.repo)], destination: "localSettings" },
    ];
    expect(await session.host.permissionRequest("Bash", { command: "mkdir -p ../x" }, elsewhere)).toEqual({
      passed: true,
    });
  }, 60_000);

  it("is the folder the person names, also for a project pi linked into its store", async () => {
    const session = openSession(INTERACTIVE);
    linkedByPi(session);
    await withFeature(session);
    expect(isStoredUnder(session, session.dataDir)).toBe(true);
    expect(session.host.toasts).toEqual([]);
  }, 60_000);

  it("is the plugin's own under the host's config folder when nothing names one", async () => {
    const session = await withFeature(openUnrooted(INTERACTIVE));
    expect(isStoredUnder(session, ownRoot(session))).toBe(true);
    expect(fs.existsSync(path.join(session.home, ".pi"))).toBe(false);
    expect(fs.readdirSync(session.dataDir)).toEqual([]);
    expect(session.host.toasts).toEqual([]);
  }, 60_000);

  it("is pi's for a project pi linked into its store: the link stays, and the person is told", async () => {
    const session = openUnrooted(INTERACTIVE);
    const { host } = session;
    const store = linkedByPi(session);
    await withFeature(session);
    expect(storeOf(session.repo)).toBe(store);
    expect(isStoredUnder(session, piRoot(session))).toBe(true);
    expect(fs.existsSync(ownRoot(session))).toBe(false);
    expect(host.toasts).toEqual([adoptionNotice(session)]);

    // A session that replaces this one is served by the same engine: nothing is said again.
    await host.replace("clear", NEW_ID);
    await host.until("the question of the feature", () => host.asks.length === 1);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(host.toasts).toEqual([adoptionNotice(session)]);

    // pi, in its next session, finds its link as it left it, and the feature the plugin worked on.
    expect(asPi(session, () => ensureFeatyardJunction(session.repo, "current-branch", session.home, "rename"))).toEqual(
      { externalDir: store, key: path.basename(store), created: false, rootSource: "git" },
    );
    expect(featureOf(session, SLUG).workflow.currentPhase).toBe("design");

    // An engine that is started again finds the same root, and says so as it starts.
    await restartEngine(host);
    expect(await bandWhen(session, IN_DESIGN)).toEqual(IN_DESIGN);
    expect(storeOf(session.repo)).toBe(store);
    expect(host.toasts.filter((toast) => toast === adoptionNotice(session))).toHaveLength(2);
    expect(fs.existsSync(ownRoot(session))).toBe(false);
  }, 60_000);
});
