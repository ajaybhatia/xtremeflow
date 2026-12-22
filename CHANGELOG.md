# Changelog

## 1.0.1 - 2026-12-22

Security release. Please update.

- **`xf` no longer writes through symbolic links or outside `.xtremeflow/`.** In 1.0.0 a repository that came with its own `.xtremeflow/` folder could make the stop hook overwrite any file you can write. If that file was a shell start-up file, this could run a command of the repository's choosing.
- If you linked `.xtremeflow` to another place yourself, `xf` now refuses to write there. Use a real folder.
- Delete any `.xtremeflow/` folder that came with a repository before an agent works in it: `xf` still reads the state in it.

## 1.0.0 - 2026-12-14

First release.

- The `xtremeflow` skill: Orient, Triage, Shape, Launch gate, an autonomous deliver loop, Ship gate.
- `xf`, a zero-dependency state machine that keeps the plan, the gates, the mandate and the evidence, and refuses moves that break the rules.
- `xf-run`, which runs a check and records its result as evidence. It is the only script that executes a command.
- Five role agents: implementer, QA, E2E, reviewer, security reviewer.
- Seventeen references loaded on demand, and eleven document templates.
- `activate.mjs`, which wires the skill into `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`, and installs role agents and hooks for Claude Code, Antigravity, Codex and OpenCode.
- A Claude Code plugin with session-start and stop hooks, and a pre-tool hook that accepts a gate resolution only when it quotes the human's answer.
