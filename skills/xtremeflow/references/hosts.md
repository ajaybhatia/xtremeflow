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
| A lead per ticket | Yes: the Agent tool is in its file † | By its documentation (10 levels): `invoke_subagent` is in its file † | Not confirmed: use the loop without a lead | With `experimental.subagent_depth` at 2 or more: allowed in its file † |
| Worktree per writer | `isolation: "worktree"` on the dispatch | Workspace `branch` on the dispatch | `git worktree`, by hand | `git worktree`, by hand |
| Model per dispatch | `model` and `effort` on the dispatch | The agent file | The agent file, or the request that spawns it, by its documentation | The agent file |
| Read-only roles | Edit tools withheld; the shell is not | Edit tools withheld; the shell is not | By instruction: the sandbox is inherited | Edit denied; the shell is not |
| Asking the human | `AskUserQuestion`. A gate: in the chat | Chat | Chat | The question tool |
| Checking an answer | By `xf`, in the session's transcript | By `xf`, in the conversation's files † | Only with `xf confirm` † | Only with `xf confirm` |
| Away mode | Yes | Yes † | Rulings unchecked † | Rulings unchecked |
| Loop guard and resume | Hooks from the plugin or `.claude/settings.json` | `.agents/hooks.json` | `.codex/hooks.json`, trusted once with `/hooks` | None: the instructions hold the loop |

Claude Code, Antigravity and OpenCode were verified by loading the generated agents in each, before `xf-lead` was added. OpenCode 2.4.1 has since loaded it, with every `subagent` rule (`opencode debug agents` lists them); the other two have not, and no lead has dispatched an agent live on any host. The Codex files follow its documentation and were not run.

On OpenCode, set `experimental.subagent_depth` before you use a lead: its documentation gives 2 as the default, version 2.4.1 takes 1, and at 1 a subagent cannot start another. The setting is the human's: tell them.

† Built, not yet run live: tests cover it and nobody has seen it work inside that agent. When it refuses something it should accept, `xf confirm` is the way on.

Two host behaviours to plan for:

- A host worktree may start from the default branch, on a branch the host named, instead of your integration head. That is why every contract names the ticket branch and the commit to start from, and the worker switches to them before it changes anything.
- No host stops a read-only role from writing through its shell. After a reviewer reports, `git status --porcelain` in its working tree must be empty and the branch head unchanged.

## Other hosts

Cursor, Copilot, Gemini CLI, Windsurf, Cline, Zed, Kiro, Roo Code, Amp, Goose and Junie read `AGENTS.md`, so the block reaches them. Gemini CLI reads it through the `GEMINI.md` bridge. Aider needs `read: AGENTS.md` in `.aider.conf.yml`.

On a host with subagents but no role agents, give a generic subagent the body of `roles/xf-<role>.md` followed by the contract. On a host with none, work in sequence (`references/orchestration.md`, Dispatching a role).

## The loop guard

On hosts with a stop hook, `xf guard` runs when you try to end a turn. While an initiative is `delivering` and a ticket can still move, it sends you back with the list. It lets the stop through when the state says `waiting-human`, `blocked`, `paused` or `done`, when workers are still running in the background, and when its previous reminder produced no progress. While the human is away it also sends you back, once, from a gate that `xf-approver` may decide and has not held.

`xf context` runs at session start and prints any open initiative, so that a new session resumes instead of starting over.

The human can switch the guard off with `XTREMEFLOW_GUARD=off`.

## Checking an answer

Three ways, from the strongest check to none:

| | Where |
|---|---|
| The human runs `xf confirm` | Every host |
| `xf` finds their message in the conversation | Claude Code, Antigravity |
| `xf` takes your word for theirs, and records that it was not checked | Every other host, except while the human is away |

### In the conversation

On Claude Code and Antigravity `xf gate resolve` and `xf away start` look for the answer in the files of the running session, so it does not matter how the command is written or whether a hook is installed. What counts:

- **A message the human sent** after the gate opened or the terms were asked: typed, sent while you worked, or given to `claude -p`. `--note` holds one or more whole sentences of it: `ok` taken from "no, that is not ok" is no quote. A comma does not end a sentence, nor does a line break before a lower-case word, and a question keeps its question mark. A choice made in `AskUserQuestion` comes back as tool output and does not count. Neither does, on Claude Code, what they pasted or had selected in the editor, nor, for a gate, anything they sent before they last left.
- **A tracker comment** named with `--link`, on Claude Code only (`references/gates.md`, Approvals through the tracker).
- **For `--proxy`**, the report of an `xf-approver` dispatched after the gate opened (`references/away.md`).
- **For `xf away start`**, also the paragraph of terms in a message of yours before theirs. For `xf away end`, any message they sent since they left.

On Antigravity a message counts when the transcript and the history of typed prompts both have it. A prompt from `agy -p` is in the transcript only, so it does not count. Neither, sometimes, does the first message of a conversation, which the history may file under none: have the human type the answer again, or run `xf confirm`. Pasted text does count, because the history keeps it like typed text. Read the whole message before you record an answer from it, and make sure that the words are theirs.

When `xf` cannot find the transcript it refuses, and only `xf confirm` gets the gate answered in this session. On Claude Code, tell the human the three causes: `CLAUDE_CODE_SKIP_PROMPT_HISTORY` is set, `claude -p` ran with `--no-session-persistence`, or Claude Code is older than 2.1.132.

A pre-tool hook, `xf sign`, refuses two things: a shell command that names `state.json` under `.xtremeflow/` (read the state with `xf status --json`), and one that changes the variables by which `xf` knows the agent it runs in and finds the transcript. It is a reminder and can fail open. Only Claude Code runs it.

### In a terminal of their own

`xf confirm` is the human's command. Opening a Launch or Ship gate prints it with the full paths, and so does a refusal: give it to them as printed, and end your turn. It shows each open gate of the initiative, for a launch with the tickets and the actions you ask for, for a ship with the merge if you ask for it, the terms of an away that wait, and, during an away, asks whether they are back. They type the answer; Enter skips. It refuses in every shell an agent started, so you cannot run it for them, and an editor's terminal that carries an agent's variable is refused too: they open one outside the editor. Afterwards read what they answered with `xf status --json`: `checked` is `terminal`, and `note` holds what they typed, conditions included.

### On your word

On a host whose conversation `xf` cannot read, `xf gate resolve --by` records what you say they said. The output and the gate's `checked` field say that nothing was checked. At a Launch or Ship gate, show the `xf confirm` command with your request: once you have resolved the gate, it is too late for it. From the moment an away has begun until it has ended, `xf` refuses such an answer for every gate of every initiative in the repository, and only `xf confirm` closes one.

A human who wants the host's prompt to be their signature has the host ask for every command that contains `gate resolve`. In a chain `xf` takes it only as the first command, but options may stand before it.

## Starting fresh

With the XtremeFlow plugin on Claude Code 2.1.287 or later, the agent clears between tickets by itself (`clear_and_continue`). Elsewhere the human types the command. Either way, Resume (`references/deliver.md`) picks the work up. The setting, theirs to change, decides when the host compacts a session by itself.

| | Command | Setting |
|---|---|---|
| Claude Code | `/clear` | `autoCompactWindow`: tokens, 100,000 or more |
| Codex | `/clear` or `/new` | `model_auto_compact_token_limit` |
| OpenCode | `/new` | `compaction.buffer`: the share of the window kept free |
| Antigravity | `/clear` | |

## Permission prompts are not gates

A host's own permission prompts are separate from XtremeFlow's gates. A loop that should run unattended needs the host set so that routine commands do not prompt. That setting is the human's to make. Tell them at the Launch gate which prompts will interrupt the loop:

- `xf` reads and writes `.xtremeflow/`. It also reads the host's conversation files: to check an answer, and, for `xf usage` and `xf retro` on Claude Code, the transcripts of this repository's sessions and their agents, from which it prints token counts by role and ticket. It executes nothing, so allowing it cannot run a command. It does record approvals: see Checking an answer, above.
- `xf-run` executes the command it wraps. Allowing it allows everything, so it stays under the host's normal checks, in a sandbox, or in the host's auto mode.
- `xf-ticket` runs only git and `gh`, but with them it makes and removes branches and worktrees and writes on GitHub. Allowing it is not the same as allowing `xf`.
- git on the work branches and the tracker CLI, as far as the mandate goes.
