# featyard — Claude Code plugin

Predictable, deterministic feature development for Claude Code — deep upfront design, configurable comprehensive review and verification rigor, and auto-agents draining a backlog.

This is [avtc-pi-featyard](https://github.com/avtc/avtc-pi-featyard) on Claude Code: the same workflow, skills, subagents, guardrails, todo list and kanban board. Pi does not have to be installed.

## Requirements

- **Claude Code 2.1.330 or later**, in a terminal.
- **Node.js 22.13 or later** on the `PATH`.
- **Git**.

## Installation

```bash
claude plugin install featyard --marketplace avtc/avtc-claude-marketplace
```

## Usage

Start a feature from the design phase:

```
/featyard:fy-design
```

The agent asks what you want to build, researches the codebase, settles the design with you, and reviews it. Once you approve the design, the rest runs by itself: plan → implementation → verification → code review, up to your acceptance.

`/fy-settings` opens the settings.

## More

The [Claude Code section](https://github.com/avtc/avtc-pi-featyard#claude-code) of the main README has the names of the commands and skills, where the settings and the data are kept, the kanban board, and what differs from pi. The [configuration reference](https://github.com/avtc/avtc-pi-featyard/blob/main/docs/CONFIGURATION.md#claude-code) has the model routing.

[DEVELOPMENT.md](DEVELOPMENT.md) is for work on the plugin itself.

## License

MIT
