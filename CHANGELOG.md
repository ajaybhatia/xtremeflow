# Changelog

## 1.0.0 - 2026-12-14

First release.

- The `xtremeflow` skill: Orient, Triage, Shape, Launch gate, an autonomous deliver loop, Ship gate.
- `xf`, a zero-dependency state machine that keeps the plan, the gates, the mandate and the evidence, and refuses moves that break the rules.
- `xf-run`, which runs a check and records its result as evidence. It is the only script that executes a command.
- Five role agents: implementer, QA, E2E, reviewer, security reviewer.
- Seventeen references loaded on demand, and eleven document templates.
- `activate.mjs`, which wires the skill into `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`, and installs role agents and hooks for Claude Code, Antigravity, Codex and OpenCode.
- A Claude Code plugin with session-start and stop hooks, and a pre-tool hook that accepts a gate resolution only when it quotes the human's answer.
