# Task contract: <ticket id> <title>

Role: <xf-implementer | xf-qa | xf-e2e | xf-reviewer | xf-security>
Skill directory: <absolute path>
Standards to read there: <`references/craft.md`, and where the ticket calls for them `references/operations.md`, `references/change-safety.md`, `references/security.md`>

## Ticket

<Tracker reference, then the ticket in full: why, scope in and out, every acceptance criterion. Or the path of its file, when the worker shares this checkout.>

## Context

<The PRD and design paragraphs that bear on this ticket. Decisions already made. Code to read first, by path.>

## Workspace

- Directory: <absolute path of the worktree>
- Branch: <branch>
- Base commit: <sha>
- Start from: <sha: the base commit on a first attempt, the branch head on a fix cycle>. Before you change anything, if `git branch --show-current` does not print the branch above, run `git switch -C <branch> <start sha>`. A plain checkout of the commit would leave you on no branch.
- Commits: <commit on the branch | leave your changes uncommitted>
- Files you may change: <globs>. Everything else is read-only.
- Artifacts directory: <absolute path>
- Target (e2e only): <the integrated build: its commit, and the URL or the command that starts it>

## Checks

- Setup: `<command>`
- <label>: `<command>`

## For a review

- Diff: `git diff <base>...<head>`
- Recorded evidence: <the table from xf evidence show>

## For a fix cycle

Findings to fix:

1. <severity, location, the required change>

Improvements to apply:

1. <location, the replacement>

## Report

Reply with the report your role defines, and nothing else.
