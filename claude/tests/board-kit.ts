// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The kanban board of a session as a suite reaches it: the way the board's page
 * in a browser does, over the address the plugin names and with the token the
 * plugin keeps under its data root.
 */

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { PlayedSession } from "./session-kit.js";

/** A card as the board's server tells it. */
export interface Card {
  id: number;
  slug: string;
  lane: string;
  title: string;
  description: string | null;
  design_doc: string | null;
  /** Who holds the card: an auto-agent's id, `session:<slug>` for a person's session, null for nobody. */
  locked_by_session: string | null;
  last_heartbeat: string | null;
  overlay_status: string | null;
}

/** What the board's server answers a request with. */
export interface Answered {
  status: number;
  body: unknown;
}

export interface Board {
  /** The port the board is served at. */
  port: number;
  /** The project of the session's repository. */
  project: number;
  /** A request of the board's server, with the token. `body` is null for a request without one. */
  request(method: string, route: string, body: unknown): Promise<Answered>;
  /** The slugs of the project's cards, by lane, in the board's order; a lane without cards is left out. */
  lanes(): Promise<Record<string, string[]>>;
  /** The card of the feature `slug`. */
  card(slug: string): Promise<Card>;
  /** A person adds a card to `lane`. */
  add(lane: string, slug: string, title: string, description: string): Promise<Card>;
  /** A person drags the card of `slug` to `lane`. */
  drag(slug: string, lane: string): Promise<void>;
}

const BOARD_NAMED = /^Kanban board: http:\/\/localhost:(\d+)\?project=(\d+)$/;

/** Where the plugin keeps the token of the board's server. */
export function tokenFile(session: PlayedSession): string {
  return path.join(session.dataDir, "kanban", "auth_token.txt");
}

/**
 * A request of the server at `port`; `token` is null for one that names none. Made without
 * `fetch`, which refuses a number of ports a server may be given.
 */
export function requestBoard(
  port: number,
  token: string | null,
  method: string,
  route: string,
  body: unknown,
): Promise<Answered> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  return new Promise((resolve, reject) => {
    const request = http.request({ host: "localhost", port, path: route, method, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const isJson = (response.headers["content-type"] ?? "").includes("json");
        resolve({ status: response.statusCode ?? 0, body: isJson ? JSON.parse(text) : text });
      });
    });
    request.on("error", reject);
    request.end(body === null ? undefined : JSON.stringify(body));
  });
}

/** The boards the session named so far, as `/fy-kanban` told the person. */
function namedBoards(session: PlayedSession): { port: number; project: number }[] {
  return session.host.toasts
    .map((toast) => BOARD_NAMED.exec(toast))
    .filter((match) => match !== null)
    .map((match) => ({ port: Number(match[1]), project: Number(match[2]) }));
}

/**
 * The person opens the board: `/fy-kanban`. Resolves to the board the plugin named; the
 * command may answer before the board is served, so the naming is waited for.
 */
export async function openBoard(session: PlayedSession): Promise<Board> {
  const { host } = session;
  const before = namedBoards(session).length;
  await host.command("fy-kanban", "");
  await host.until("the board's address", () => namedBoards(session).length > before);
  const { port, project } = namedBoards(session).at(-1) as { port: number; project: number };
  const token = fs.readFileSync(tokenFile(session), "utf8").trim();

  const request = (method: string, route: string, body: unknown) => requestBoard(port, token, method, route, body);
  const cards = async (): Promise<Record<string, Card[]>> => {
    const answered = await request("GET", `/api/board/${project}`, null);
    return answered.body as Record<string, Card[]>;
  };
  const card = async (slug: string): Promise<Card> => {
    const found = Object.values(await cards())
      .flat()
      .find((one) => one.slug === slug);
    if (found === undefined) throw new Error(`the board has no card of ${slug}`);
    return found;
  };

  return {
    port,
    project,
    request,
    async lanes() {
      const lanes: Record<string, string[]> = {};
      for (const [lane, held] of Object.entries(await cards())) {
        if (held.length > 0) lanes[lane] = held.map((one) => one.slug);
      }
      return lanes;
    },
    card,
    async add(lane, slug, title, description) {
      const answered = await request("POST", "/api/features", { projectId: project, slug, title, description, lane });
      if (answered.status !== 201) throw new Error(`the board did not add ${slug}: ${JSON.stringify(answered.body)}`);
      return answered.body as Card;
    },
    async drag(slug, lane) {
      const { id } = await card(slug);
      const answered = await request("POST", `/api/features/${id}/move`, { toLane: lane });
      if (answered.status !== 200) throw new Error(`the board did not move ${slug}: ${JSON.stringify(answered.body)}`);
    },
  };
}

/** A port nothing listens on. */
export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "localhost", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * The person's setting of the port the board is served at, for every project
 * (`kanban-port` in the bridge's settings file). Written before the session starts.
 */
export function boardAt(session: PlayedSession, port: number): void {
  const file = path.join(session.configDir, "pi-bridge", "settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ "avtc-pi-featyard": { "kanban-port": port } }));
}

/** An auto-agent's id, as it holds a card. */
export const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
