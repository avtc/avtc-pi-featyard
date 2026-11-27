# featyard — Claude Code port (development)

The plugin in this folder runs avtc-pi-featyard on Claude Code. It holds no
workflow code of its own: a Node process (the engine of
[avtc-claude-pi-bridge](https://github.com/avtc/avtc-claude-pi-bridge)) loads
featyard, avtc-pi-todo and avtc-pi-parallel-work-guardrail as pi loads them,
and the plugin's hooks module passes Claude Code's events to it. This file
carries the port's layout, gates, release runbook and development notes.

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
| `assets/images/` | the pictures the README shows, kept with the plugin. `node probes/tui/readme-shots.mjs probes/live-fy` in the bridge's repository takes them anew |

`hooks/`, `types/` and `skills/` are written by `npm run claude:sync`. Do not
edit them.

## Gates (the repo's `npm test` runs them all)

- `claude:sync-check` — the generated files are up to date, the versions
  agree, and the copies in `claude/node_modules` are what they were copied
  from
- `claude:validate` / `claude:test` — `claude plugin validate ./claude` /
  `claude plugin test ./claude`, the specs in `plugin-test/` (skip with a
  warning when no claude binary)
- `claude:suites` — the suites in `tests/`, under vitest
- `live:smoke` — a real headless session with the plugin, offline, against a
  model endpoint on this machine that answers by script: the person enters
  `/featyard:fy-design <topic>`, the model writes a design document and calls
  `phase_ready`, and the design review starts a turn of its own
- `inertness:smoke` — with hooks disabled (`disableAllHooks`, and in a second
  run `--safe-mode`) the plugin starts nothing and writes nothing

The Claude typecheck (`tsc -p tsconfig.claude.json`) covers the hooks module,
the state contract and the specs.

## Release runbook

The version of `avtc-claude-pi-bridge` the plugin names is published first.

1. `claude/package.json` names published versions: `avtc-pi-featyard` at
   the repository's version, `avtc-claude-pi-bridge` at an exact one.
   `npm run claude:link` still lays out this repository and the bridge's
   checkout beside it in their place, so `npm test` at the root runs this
   repository's sources.
2. Raise the version. One number serves the repository: the root
   `package.json`, `claude/package.json` (its own version and its
   `avtc-pi-featyard` dependency) and `claude/.claude-plugin/plugin.json`
   carry it, and `claude:sync-check` fails when they differ.
3. Publish `avtc-pi-featyard` to npm (`npm stage publish`, then approve it on
   npmjs.com). Its package does not hold `claude/`.
4. Write the lock and check the install: copy `claude/` without its
   `node_modules` to a folder of its own, run `npm install` there, and run
   the live smoke against it: `node scripts/live-smoke.mjs <that folder>`.
   Commit the `package-lock.json` the install wrote as
   `claude/package-lock.json`: Claude Code installs a plugin's packages only
   when its folder holds a lock.
5. Push `main`. This repository is its own marketplace:
   `.claude-plugin/marketplace.json` lists `./claude`, so the plugin and the
   marketplace change in one push and Claude Code offers the update. People
   install with `claude plugin install featyard --marketplace avtc/avtc-pi-featyard`.
   No git tag is made.

## Development notes

- `npm run claude:link` (from the repository's root) lays out
  `claude/node_modules` from the folders on this machine, as an install
  would: this repository, and the bridge from its checkout beside this one
  (`../avtc-claude-pi-bridge`, built). Run it after a clone and
  `npm install`, after the root `node_modules` was made anew, after a build
  of the bridge, and after an edit of the root `package.json` or `index.ts`:
  they are copies in the layout.
- `npm run claude:sync` writes the generated files. Run it after a change of
  `engine.config.json`, of a skill's frontmatter, or of the bridge's
  template. The generated files and Claude Code's types are committed; the
  types are under an ignored folder, so add them with `git add -f`.
- A suite (`tests/*.suite.ts`) plays a session: the real engine with this
  folder's `engine.config.json`, in a throwaway repository, with folders of
  its own for the engine's files, featyard's data and its home.
  `session-kit.ts`, `turn-kit.ts`, `render-kit.ts` and `board-kit.ts` hold
  what the suites share. Run one with
  `npx vitest run --config vitest.claude.config.ts claude/tests/<name>.suite.ts`.
- A suite is named `*.suite.ts`, never `*.test.ts`: `claude plugin test` runs
  every `*.test.ts` under the plugin's folder in Claude Code's own loader,
  where no Node runs.
- `tests/coverage.suite.ts` holds featyard to the pi API the bridge emulates;
  `tests/coverage.allow.json` lists the members it may use beyond that, each
  with its reason.
- A spec (`plugin-test/*.test.ts`) plays the engine with `playEngine` of the
  bridge. `plugin-test/registered.ts` is the script of that engine: the
  tools, the commands and the agent types. `tests/specs-script.suite.ts`
  holds its names to the real engine: after a tool, a command or a role was
  added or renamed, that suite says what the script lacks.
- A session to look at: `claude --plugin-dir claude` in a throwaway
  repository, with a data root of its own in `FEATYARD_DATA_DIR`. Restart the
  session after a change of the code. NEVER run it with a repository you work
  in as the working directory.
- The bridge's repository has a driver for an interactive session without a
  person (`probes/tui/`): a hidden terminal, a scripted model, snapshots of
  the screen as text. `node probes/assemble-live.mjs fy` there assembles this
  plugin for it.
