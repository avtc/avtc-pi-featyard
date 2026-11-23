# featyard — Claude Code plugin (development)

The plugin in this folder runs avtc-pi-featyard on Claude Code. It holds no
workflow code of its own: a Node process (the engine of
[avtc-claude-pi-bridge](https://github.com/avtc/avtc-claude-pi-bridge)) loads
featyard, avtc-pi-todo and avtc-pi-parallel-work-guardrail as pi loads them,
and the plugin's hooks module passes Claude Code's events to it.

## Layout

| Path | What |
|---|---|
| `.claude-plugin/plugin.json` | the plugin's manifest; its version is the repository's |
| `.claude-plugin/types/` | Claude Code's generated types of the pinned build, committed |
| `engine.config.json` | what the engine loads, replaces and skips, and the variables it sets for featyard |
| `hooks/hooks.json`, `hooks/register.ts` | the hooks module, generated |
| `types/index.d.ts` | what the plugin keeps in the session, generated |
| `skills/fy-*/SKILL.md` | a stub for each skill, generated: the engine renders the skill's text |
| `package.json` | the plugin's two dependencies: `avtc-pi-featyard` and `avtc-claude-pi-bridge` |
| `tests/` | the suites: featyard in the real engine under the bridge's fake Claude host (vitest) |
| `plugin-test/` | the specs `claude plugin test` runs against the real hooks module |

`hooks/`, `types/` and `skills/` are written by `npm run claude:sync`. Do not
edit them.

## Setting up

Both of these run from the repository's root.

`npm run claude:link` lays out `claude/node_modules` from the folders on
this machine, as an install would. Run it:

- after a clone and `npm install`;
- after the root `node_modules` was made anew;
- after a build of the bridge;
- after an edit of the root `package.json` or `index.ts`: they are copies in
  the layout.

`npm run claude:sync` writes the generated files. Run it after a change of
`engine.config.json`, of a skill's frontmatter, or of the bridge's template.
The generated files and Claude Code's types are committed; the types are
under an ignored folder, so add them with `git add -f`.

## Gates

`npm test` at the repository's root runs all of them. Those that need the
`claude` binary skip with a warning when there is none.

| Script | What it checks |
|---|---|
| `claude:sync-check` | the generated files are up to date, the versions agree, and the copies in `claude/node_modules` are what they were copied from |
| `claude:validate` | `claude plugin validate ./claude` |
| `claude:test` | `claude plugin test ./claude`: the specs in `plugin-test/` |
| `claude:suites` | the suites in `tests/`, under vitest |
| `live:smoke` | a real headless session with the plugin, offline |
| `inertness:smoke` | with hooks disabled the plugin starts nothing and writes nothing |

The Claude typecheck (`tsc -p tsconfig.claude.json`) covers the hooks module,
the state contract and the specs.

## Tests

### Suites (`tests/*.suite.ts`)

A suite plays a session: the real engine with this folder's
`engine.config.json`, in a throwaway repository, with folders of its own for
the engine's files, featyard's data and its home. `session-kit.ts`,
`turn-kit.ts`, `render-kit.ts` and `board-kit.ts` hold what the suites share.

Run one with `npx vitest run --config vitest.claude.config.ts claude/tests/<name>.suite.ts`.

A suite is named `*.suite.ts`, never `*.test.ts`: `claude plugin test` runs
every `*.test.ts` under the plugin's folder in Claude Code's own loader,
where no Node runs.

`tests/coverage.suite.ts` holds featyard to the pi API the bridge emulates;
`tests/coverage.allow.json` lists the members it may use beyond that, each
with its reason.

### Specs (`plugin-test/*.test.ts`)

A spec loads the plugin's real hooks module into Claude Code's own loader.
No Node runs there, so the spec plays the engine with `playEngine` of the
bridge: it says what the engine registers and answers, and reads what the
plugin asks of the host.

`plugin-test/registered.ts` is the script of that engine: the tools, the
commands and the agent types. `tests/specs-script.suite.ts` holds its names
to the real engine. After a tool, a command or a role was added or renamed,
that suite says what the script lacks.

### Smokes (`scripts/live-smoke.mjs`, `scripts/inertness-smoke.mjs`)

Both run `claude` against a model endpoint on this machine that answers by
script. They need the `claude` binary alone: no network and no key. Each
session gets a config folder of its own and a throwaway repository.

- **Live:** the person enters `/featyard:fy-design <topic>`; the model writes
  a design document and calls `phase_ready`; the design review starts a turn
  of its own.
- **Inertness:** one session with `disableAllHooks`, one with `--safe-mode`.

### A session to look at

`claude --plugin-dir claude` in a throwaway repository starts a session with
the plugin from this folder. Give it a data root of its own with
`FEATYARD_DATA_DIR`. Restart the session after a change of the code.

The bridge's repository has a driver for an interactive session without a
person (`probes/tui/`): a hidden terminal, a scripted model, snapshots of the
screen as text. `node probes/assemble-live.mjs fy` there assembles this
plugin for it.

## Release runbook

1. In `claude/package.json`, name the published versions of
   `avtc-pi-featyard` and `avtc-claude-pi-bridge` in place of the `file:`
   folders. The version of `avtc-pi-featyard` is the repository's.
2. Remove `claude/node_modules` and run `npm install` in `claude/`.
3. `npm test` at the root.
4. Publish `avtc-pi-featyard` to npm.
5. In [avtc-claude-marketplace](https://github.com/avtc/avtc-claude-marketplace),
   add or update the `featyard` entry: a `git-subdir` source of this
   repository with the path `claude`.
6. `claude plugin tag --push`.
7. Install the plugin from the marketplace, and run the live smoke against
   the installed folder: `node scripts/live-smoke.mjs <plugin folder>`.

One version number serves the repository: the root `package.json`,
`claude/package.json` and `claude/.claude-plugin/plugin.json` carry it, and
`claude:sync-check` fails when they differ.
