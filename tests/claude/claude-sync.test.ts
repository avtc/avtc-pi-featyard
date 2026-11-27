// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 avtc <tarasenkov@gmail.com>

/**
 * The gate of the Claude plugin's folder: its generated files are as the
 * bridge's generator writes them, and its versions are the repository's.
 *
 * The cases that change a file run over a copy of the plugin's folder in a
 * temp folder, with the repository's own generator, so the repository's
 * files are only read.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "..", "..");
const SCRIPT = path.join(REPO, "scripts", "claude-sync.mjs");
const BRIDGE = "avtc-claude-pi-bridge";
const HOSTED = "avtc-pi-featyard";
const VERSION: string = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).version;
const OTHER_VERSION = "9.9.9";
/** What the plugin's author writes, and what the generator writes from it. */
const PLUGIN_PARTS = ["package.json", "engine.config.json", ".claude-plugin/plugin.json", "hooks", "types", "skills"];
const STUB = "claude/skills/fy-design/SKILL.md";
const MODULE = "claude/hooks/register.ts";

interface Run {
  status: number | null;
  output: string;
}

function sync(args: string[]): Run {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

let temp = "";
/** The copy of the repository the cases change. */
let root = "";

function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function at(relative: string): string {
  return path.join(root, relative);
}

function read(relative: string): string {
  return fs.readFileSync(at(relative), "utf8");
}

/** Change one member of a JSON file of the copy. */
function edit(relative: string, change: (json: Record<string, unknown>) => void): void {
  const json = JSON.parse(read(relative)) as Record<string, unknown>;
  change(json);
  fs.writeFileSync(at(relative), JSON.stringify(json, null, "\t"));
}

function depend(name: string, spec: string): void {
  edit("claude/package.json", (json) => {
    (json.dependencies as Record<string, string>)[name] = spec;
  });
}

/**
 * Lay out a repository in the temp folder: the plugin's folder as it is in
 * this one, the hosted package's manifest and skills, and beside it a bridge
 * whose generator is this repository's own.
 */
function layOut(): void {
  const manifest = JSON.stringify({ name: HOSTED, version: VERSION });
  put(at("package.json"), manifest);
  for (const part of PLUGIN_PARTS) {
    fs.cpSync(path.join(REPO, "claude", part), at(path.join("claude", part)), { recursive: true });
  }
  put(at(`claude/node_modules/${HOSTED}/package.json`), manifest);
  fs.cpSync(path.join(REPO, "skills"), at(`claude/node_modules/${HOSTED}/skills`), { recursive: true });

  const generator = pathToFileURL(path.join(REPO, "claude", "node_modules", BRIDGE, "dist", "sync", "index.mjs")).href;
  const bridge = path.join(temp, BRIDGE);
  put(path.join(bridge, "package.json"), JSON.stringify({ name: BRIDGE, version: "0.0.0", files: ["bin/"] }));
  put(
    path.join(bridge, "bin", "pi-bridge-sync.mjs"),
    `import { main } from ${JSON.stringify(generator)};\nprocess.exitCode = main(process.argv.slice(2), (line) => console.log(line));\n`,
  );
  fs.cpSync(bridge, at(`claude/node_modules/${BRIDGE}`), { recursive: true });
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "fy-claude-sync-"));
  root = path.join(temp, "repo");
  layOut();
});

afterEach(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});

describe("claude-sync --check", () => {
  it("passes on the plugin of this repository", () => {
    const run = sync(["--check"]);
    expect(run.output).toContain("The generated files are up to date.");
    expect(run.output).toContain(`version lock ok: ${VERSION}`);
    expect(run.status).toBe(0);
  });

  it("passes on a copy of the plugin", () => {
    const run = sync(["--check", root]);
    expect(run.output).toContain("The generated files are up to date.");
    expect(run.status).toBe(0);
  });

  it("fails on an edited skill stub and leaves it as it is", () => {
    const edited = `${read(STUB)}An added line.\n`;
    fs.writeFileSync(at(STUB), edited);
    const run = sync(["--check", root]);
    expect(run.output).toContain("not as generated: skills/fy-design/SKILL.md");
    expect(run.status).toBe(1);
    expect(read(STUB)).toBe(edited);
  });

  it("fails on a removed skill stub", () => {
    fs.rmSync(at(STUB));
    const run = sync(["--check", root]);
    expect(run.output).toContain("not as generated: skills/fy-design/SKILL.md");
    expect(run.status).toBe(1);
  });

  it("fails on an edited hooks module", () => {
    fs.appendFileSync(at(MODULE), "// an added line\n");
    const run = sync(["--check", root]);
    expect(run.output).toContain("not as generated: hooks/register.ts");
    expect(run.status).toBe(1);
  });

  it("fails on a stub of a skill the package does not bring", () => {
    const stray = "claude/skills/fy-gone/SKILL.md";
    put(at(stray), read(STUB).replace("name: fy-design", "name: fy-gone"));
    const run = sync(["--check", root]);
    expect(run.output).toContain("no longer generated: skills/fy-gone/SKILL.md");
    expect(run.status).toBe(1);
  });

  it("fails when the plugin's config names another plugin than its manifest", () => {
    edit("claude/.claude-plugin/plugin.json", (json) => {
      json.name = "other";
    });
    const run = sync(["--check", root]);
    expect(run.output).toContain('names the plugin "other"');
    expect(run.status).toBe(1);
  });
});

describe("claude-sync", () => {
  it("writes an edited stub back as generated", () => {
    const generated = read(STUB);
    fs.writeFileSync(at(STUB), `${generated}An added line.\n`);
    const run = sync([root]);
    expect(run.output).toContain("wrote skills/fy-design/SKILL.md");
    expect(run.status).toBe(0);
    expect(read(STUB)).toBe(generated);
    expect(sync(["--check", root]).status).toBe(0);
  });

  it("removes a stub of a skill the package does not bring", () => {
    const stray = "claude/skills/fy-gone/SKILL.md";
    put(at(stray), read(STUB).replace("name: fy-design", "name: fy-gone"));
    const run = sync([root]);
    expect(run.output).toContain("removed skills/fy-gone/SKILL.md");
    expect(run.status).toBe(0);
    expect(fs.existsSync(at("claude/skills/fy-gone"))).toBe(false);
  });

  it("checks the versions when it writes too", () => {
    edit("claude/package.json", (json) => {
      json.version = OTHER_VERSION;
    });
    const run = sync([root]);
    expect(run.output).toContain("version lock:");
    expect(run.status).toBe(1);
  });

  it("refuses a call with more than one folder", () => {
    const run = sync([root, root]);
    expect(run.output).toContain("usage: node scripts/claude-sync.mjs [--check] [<repository folder>]");
    expect(run.status).toBe(2);
  });

  it("refuses an option it does not know", () => {
    expect(sync(["--verify"]).status).toBe(2);
  });

  it("says how to get the generator when the bridge is not in the plugin's node_modules", () => {
    fs.rmSync(at(`claude/node_modules/${BRIDGE}`), { recursive: true });
    const run = sync(["--check", root]);
    expect(run.output).toContain(`claude/node_modules has no ${BRIDGE}: run \`npm run claude:link\``);
    expect(run.status).toBe(1);
  });
});

describe("the version lock", () => {
  it("fails when only the plugin's package.json has another version", () => {
    edit("claude/package.json", (json) => {
      json.version = OTHER_VERSION;
    });
    const run = sync(["--check", root]);
    expect(run.output).toContain(
      `version lock: claude/package.json is ${OTHER_VERSION}, the root package.json is ${VERSION}`,
    );
    expect(run.output).not.toContain("version lock ok");
    expect(run.status).toBe(1);
  });

  it("fails when only the plugin's manifest has another version", () => {
    edit("claude/.claude-plugin/plugin.json", (json) => {
      json.version = OTHER_VERSION;
    });
    const run = sync(["--check", root]);
    expect(run.output).toContain(
      `version lock: claude/.claude-plugin/plugin.json is ${OTHER_VERSION}, the root package.json is ${VERSION}`,
    );
    expect(run.status).toBe(1);
  });

  it("fails when only the root package.json has another version", () => {
    edit("package.json", (json) => {
      json.version = OTHER_VERSION;
    });
    const run = sync(["--check", root]);
    expect(run.output).toContain(`claude/package.json is ${VERSION}, the root package.json is ${OTHER_VERSION}`);
    expect(run.output).toContain(
      `claude/.claude-plugin/plugin.json is ${VERSION}, the root package.json is ${OTHER_VERSION}`,
    );
    expect(run.output).toContain(
      `claude/node_modules/${HOSTED} is ${VERSION}, the root package.json is ${OTHER_VERSION}`,
    );
    expect(run.status).toBe(1);
  });

  it("passes when the plugin depends on exactly the repository's version of the hosted package", () => {
    depend(HOSTED, VERSION);
    expect(sync(["--check", root]).status).toBe(0);
  });

  it("fails when the plugin depends on another version of the hosted package", () => {
    depend(HOSTED, OTHER_VERSION);
    const run = sync(["--check", root]);
    expect(run.output).toContain(
      `claude/package.json depends on ${HOSTED} "${OTHER_VERSION}": it must be "${VERSION}" or "file:.."`,
    );
    expect(run.status).toBe(1);
  });

  it("fails when the plugin depends on a range of the hosted package", () => {
    depend(HOSTED, `^${VERSION}`);
    expect(sync(["--check", root]).status).toBe(1);
  });

  it("fails when the plugin depends on another folder as the hosted package", () => {
    depend(HOSTED, "file:../other");
    expect(sync(["--check", root]).status).toBe(1);
  });

  it("passes when the plugin depends on an exact version of the bridge", () => {
    depend(BRIDGE, "0.1.0");
    expect(sync(["--check", root]).status).toBe(0);
  });

  it("fails when the plugin depends on a range of the bridge", () => {
    depend(BRIDGE, "^0.1.0");
    const run = sync(["--check", root]);
    expect(run.output).toContain(
      `claude/package.json depends on ${BRIDGE} "^0.1.0": it must be an exact version or a "file:" link`,
    );
    expect(run.status).toBe(1);
  });

  it("fails when the plugin does not depend on the bridge", () => {
    edit("claude/package.json", (json) => {
      delete (json.dependencies as Record<string, string>)[BRIDGE];
    });
    expect(sync(["--check", root]).status).toBe(1);
  });
});

describe("the development copies", () => {
  it("fail the check when the bridge beside the repository has a file the copy has not as it is", () => {
    const source = path.join(temp, BRIDGE, "bin", "pi-bridge-sync.mjs");
    fs.appendFileSync(source, "// built again\n");
    const run = sync(["--check", root]);
    expect(run.output).toContain(`claude/node_modules/${BRIDGE} is not as ${source}: run \`npm run claude:link\``);
    expect(run.status).toBe(1);
  });

  it("fail the check when the bridge beside the repository has a file the copy lacks", () => {
    put(path.join(temp, BRIDGE, "bin", "added.mjs"), "");
    expect(sync(["--check", root]).status).toBe(1);
  });

  it("fail the check when the copy of the hosted package's manifest is not the repository's", () => {
    fs.appendFileSync(at(`claude/node_modules/${HOSTED}/package.json`), "\n");
    const run = sync(["--check", root]);
    expect(run.output).toContain(`claude/node_modules/${HOSTED} is not as ${at("package.json")}`);
    expect(run.status).toBe(1);
  });

  it("are looked at against the bridge beside the repository when the plugin names a version of it", () => {
    depend(BRIDGE, "0.1.0");
    const source = path.join(temp, BRIDGE, "bin", "pi-bridge-sync.mjs");
    fs.appendFileSync(source, "// built again\n");
    const run = sync(["--check", root]);
    expect(run.output).toContain(`claude/node_modules/${BRIDGE} is not as ${source}: run \`npm run claude:link\``);
    expect(run.status).toBe(1);
  });

  it("are looked at against the repository when the plugin names the hosted package's version", () => {
    depend(HOSTED, VERSION);
    fs.appendFileSync(at(`claude/node_modules/${HOSTED}/package.json`), "\n");
    expect(sync(["--check", root]).status).toBe(1);
  });

  it("are not looked at for a dependency that names a version and has no checkout beside the repository", () => {
    depend(BRIDGE, "0.1.0");
    fs.rmSync(path.join(temp, BRIDGE), { recursive: true });
    expect(sync(["--check", root]).status).toBe(0);
  });

  it("are not looked at when the folder a dependency names is not there", () => {
    fs.rmSync(path.join(temp, BRIDGE), { recursive: true });
    expect(sync(["--check", root]).status).toBe(0);
  });
});
