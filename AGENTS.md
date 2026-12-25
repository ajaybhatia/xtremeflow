# Working in this repository

This repository is the source of the XtremeFlow skill. Its product is prose that other agents follow, plus four zero-dependency Node.js scripts.

- Run `npm run check` before you call anything done. It validates the skill and runs the tests.
- `CONTRIBUTING.md` says what lives where, and how to write for agents. Read it before editing anything under `skills/xtremeflow/`.
- The documents and the `xf` CLI move together. If you change a command or an option, the validator will point at every document that still shows the old one.
- The files in `skills/xtremeflow/roles/` are the source of the role agents. Generated copies elsewhere are never edited by hand.
- Add no dependencies. The scripts must run with nothing but Node.js.

<!-- xtremeflow:start -->
## Engineering workflow: XtremeFlow

Before any software work in this repository (feature, bug fix, refactor, tests, review, security, planning, release, working a ticket, or resuming unfinished work), load the `xtremeflow` skill and follow it. No skill tool? Read `SKILL.md` from the first of these that exists: `skills/xtremeflow/`, `.agents/skills/xtremeflow/`, `.claude/skills/xtremeflow/`, `~/.agents/skills/xtremeflow/`, `~/.claude/skills/xtremeflow/`.

- It sizes the process to the task: a typo stays a one-line change; a feature gets a plan, your approval before delivery and before the merge, and an autonomous loop between them.
- Instructions elsewhere in this file override the skill's defaults.
- If `.xtremeflow/` holds unfinished work, read its state before starting anything new.
- Plain questions need no workflow.
- If the skill is missing, say so and ask before continuing without it. Installing it is the human's to do: fetch nothing yourself.
<!-- xtremeflow:end -->
