# Contributing

Thanks for wanting to improve XtremeFlow. It is a skill, so most contributions are prose that an agent will follow. That prose is held to the same bar as code.

## Setup

You need Node.js 20 or later and git. There is nothing to install.

```sh
npm run check
```

That runs the validator and the tests. Both must pass before a pull request.

## What lives where

| Path | What it is |
|---|---|
| `skills/xtremeflow/SKILL.md` | The core that every agent loads. Keep it short |
| `skills/xtremeflow/references/` | One file per situation, loaded on demand |
| `skills/xtremeflow/roles/` | The role agents. These are the source; activation generates the per-host copies |
| `skills/xtremeflow/assets/` | Templates, the activation block, and `hosts.json` with the model mappings |
| `skills/xtremeflow/scripts/xf.mjs` | The state machine. Run directly it executes nothing; its `run` command works only when entered through `xf-run.mjs` |
| `skills/xtremeflow/scripts/xf-run.mjs` | The one script that executes a command you give it: it runs a check and records the result |
| `skills/xtremeflow/scripts/xf-ticket.mjs` | Starts, finishes and syncs a ticket. It executes only `git` and `gh` |
| `skills/xtremeflow/scripts/activate.mjs` | The installer for instruction files, role agents and hooks |
| `hooks/`, `.claude-plugin/` | The Claude Code plugin |
| `scripts/validate.mjs`, `tests/` | What keeps all of it honest |

## Writing for agents

- A line earns its place by changing what the agent does. If the agent would do it anyway, cut the line.
- Say what to do. Keep prohibitions for hard guardrails.
- Every step ends on something the agent can check.
- One meaning lives in one place. Point to it from elsewhere.
- What only some situations need goes in a reference, behind a pointer in `SKILL.md`.
- No slop, by the definition in `skills/xtremeflow/references/craft.md`.

## Changing the `xf` CLI

Documents and CLI move together. The validator reads every `xf` command in the documents and checks it against the real usage text, so a renamed command or option fails the build until the documents follow.

A new rule in the state machine comes with a test that shows the rule refusing something.

## Adding a host

1. Add the host to `skills/xtremeflow/assets/hosts.json`.
2. Add its agent format to `agentFile` in `activate.mjs`, and its hook format if it has one.
3. Add a test in `tests/activate.test.mjs`.
4. Add a column or a line to `skills/xtremeflow/references/hosts.md`. Say whether you ran it on the real host or wrote it from documentation.

## Adding a tracker

Add a section to `skills/xtremeflow/references/trackers.md` with the command for each operation. Run each command once and note the version you verified against.

## Releasing

1. Set the version in `SKILL.md`, `.claude-plugin/plugin.json` and `package.json`. The validator checks that they agree.
2. Add the entry to `CHANGELOG.md`.
3. Tag it `vX.Y.Z`.
