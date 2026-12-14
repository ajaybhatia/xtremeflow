# Hosts: what each coding agent can do

XtremeFlow asks five things of a host: load the skill, run role agents, isolate writers, choose a model, and keep the loop going. Where a host lacks one, there is a fallback. Use it and say which.

## Activation

Activation makes agents load this skill without being asked. It edits instruction files in the repository, so run it only when the human asks. Offer it at the first Launch gate in a repository whose `AGENTS.md` has no `xtremeflow:start` block, and write the answer into `.xtremeflow/brief.md` so that it is not offered twice.

```text
node <skill-dir>/scripts/activate.mjs                        the block in AGENTS.md; bridges in CLAUDE.md and GEMINI.md
                                                             where the repository already uses them (--claude, --gemini force one)
node <skill-dir>/scripts/activate.mjs --host claude,antigravity,codex,opencode
                                                             plus role agents and hooks for those hosts
node <skill-dir>/scripts/activate.mjs --dry-run              show what would change
node <skill-dir>/scripts/activate.mjs --remove               take it all out again
```

It is idempotent. It never overwrites an agent file it did not generate. It writes hooks next to the existing ones. A Claude Code user who installed the plugin already has the role agents and the hooks, and needs only the plain form.

## Capabilities

| | Claude Code | Antigravity | Codex | OpenCode |
|---|---|---|---|---|
| Role agents | `.claude/agents/xf-*.md`, or `xtremeflow:xf-*` from the plugin | `.agents/agents/xf-*.md` | `.codex/agents/xf_*.toml` | `.opencode/agents/xf-*.md` |
| Dispatch | The Agent tool with `subagent_type`. Several calls in one message run in parallel | `invoke_subagent` | A subagent by name | A subagent by name |
| Worktree per writer | `isolation: "worktree"` on the dispatch | Workspace `branch` on the dispatch | `git worktree`, by hand | `git worktree`, by hand |
| Model per dispatch | `model` and `effort` on the dispatch | The agent file | The agent file | The agent file |
| Read-only roles | Edit tools withheld; the shell is not | Edit tools withheld; the shell is not | By instruction: the sandbox is inherited | Edit denied; the shell is not |
| Asking the human | `AskUserQuestion` | Chat | Chat | The question tool |
| Loop guard and resume | Hooks from the plugin or `.claude/settings.json` | `.agents/hooks.json` | `.codex/hooks.json`, trusted once with `/hooks` | None: the instructions hold the loop |

Claude Code, Antigravity and OpenCode were verified by loading the generated agents in each. The Codex files follow its documentation and were not run.

Two host behaviours to plan for:

- A host worktree may start from the default branch, on a branch the host named, instead of your integration head. That is why every contract names the ticket branch and the commit to start from, and the worker switches to them before it changes anything.
- No host stops a read-only role from writing through its shell. After a reviewer reports, `git status --porcelain` in its working tree must be empty and the branch head unchanged.

## Other hosts

Cursor, Copilot, Gemini CLI, Windsurf, Cline, Zed, Kiro, Roo Code, Amp, Goose and Junie read `AGENTS.md`, so the block reaches them. Gemini CLI reads it through the `GEMINI.md` bridge. Aider needs `read: AGENTS.md` in `.aider.conf.yml`.

On a host with subagents but no role agents, give a generic subagent the body of `roles/xf-<role>.md` followed by the contract. On a host with none, work in sequence (`references/orchestration.md`, Dispatching a role).

## The loop guard

On hosts with a stop hook, `xf guard` runs when you try to end a turn. While an initiative is `delivering` and a ticket can still move, it sends you back with the list. It lets the stop through when the state says `waiting-human`, `blocked`, `paused` or `done`, when workers are still running in the background, and when its previous reminder produced no progress.

`xf context` runs at session start and prints any open initiative, so that a new session resumes instead of starting over.

The human can switch the guard off with `XTREMEFLOW_GUARD=off`.

## Permission prompts are not gates

A host's own permission prompts are separate from XtremeFlow's gates. A loop that should run unattended needs the host set so that routine commands do not prompt. That setting is the human's to make. Tell them at the Launch gate which prompts will interrupt the loop:

- `xf` only reads and writes `.xtremeflow/`. It executes nothing, so it is safe to allow. On Claude Code the `sign` hook refuses a gate resolution whose `--note` does not quote what the human typed after the gate opened; an answer given in the tracker passes with `--link <comment url>`. Elsewhere, a human who wants the host's prompt to be their signature on every gate keeps `xf gate resolve` out of that rule.
- `xf-run` executes the command it wraps. Allowing it allows everything, so it stays under the host's normal checks, in a sandbox, or in the host's auto mode.
- git on the work branches and the tracker CLI, as far as the mandate goes.
