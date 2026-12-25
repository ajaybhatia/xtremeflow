# What XtremeFlow costs, compared with plain Claude Code

A small trial. It can show large differences in cost. It cannot show that one setup gives better code than another, and it says nothing about a large project.

## Results for 1.8.0

25 December 2026, same setup: quieter test output for helpers, a changed-file list for reviewers, the delivery guide split.

| Task | Plain | 1.7.2 | 1.8.0 |
|---|---|---|---|
| `typo` | $0.06, 3/3 | $0.06, 3/3 | $0.06, 3/3 |
| `feature` | $0.24, 17/17 | $1.26, 17/17 | $1.07, 17/17 |
| `bug` | $0.11, 6/6 | $2.29, 6/6 | $1.65, 6/6 |
| `profile` | $0.14, 17/17 | $3.25, 17/17 | $3.10, 17/17 |
| `export` | $0.13, 16/16 | $3.52, 16/16 | $3.92, 16/16 |
| All five | $0.68 | $10.38 | $9.80 |

**This is not a proven saving.** The total is 6% lower, with one run per cell, and single tasks moved from 28% cheaper to 11% dearer. It is still 14 times plain Claude Code. Clearing between tickets and the usage warning are not measured here: each task is one ticket.

## Results for 1.7.2

Claude Code 2.1.354, main session on `claude-sonnet-5-6`, 25 December 2026. Cost is `total_cost_usd` as Claude Code reports it (list price, not a bill, not subscription usage). One run per cell; hidden checks passed after the cost.

| Task | Plain | 1.7.2 | Times plain |
|---|---|---|---|
| `typo`: one word in the README (trivial) | $0.06, 3/3 | $0.06, 3/3 | 1 |
| `feature`: CSV import (normal risk) | $0.24, 17/17 | $1.26, 17/17 | 5 |
| `bug`: rounding in prices (high risk) | $0.11, 6/6 | $2.29, 6/6 | 21 |
| `profile`: customers change their name (high risk) | $0.14, 17/17 | $3.25, 17/17 | 23 |
| `export`: CSV download with access rules (high risk) | $0.13, 16/16 | $3.52, 16/16 | 27 |
| All five | $0.68 | $10.38 | 15 |

What this shows:

- **Trivial work costs the same** as plain Claude Code. Everything else costs much more, most on high-risk work. "Close to plain Claude Code" is not met above trivial work.
- **The hidden checks found no difference in quality:** every run passed all of them.
- **They do not check everything.** The fixture of `export` and `profile` has an accidental crash on `GET //`, outside both tasks. Both plain results still crash. Both XtremeFlow results fixed it.
- **The cheaper models of 1.7.2 show no saving** against the build before 1.7.0 below: `feature` $1.26 and $1.12, `bug` $2.29 and $2.14, `export` $3.52 and $3.36. These are single runs on two days, and local ports were opened in between, so they cannot show a small difference either way.
- On the three high-risk tasks the strong tier, now used for the security review only, was $0.54 to $1.05 of the cost. The rest is the main session and the workhorse agents together.

## Earlier results

24 and 25 December 2026, same setup, but the sandbox blocked local ports.

| Task | Plain | 1.6.0 | Build before 1.7.0 |
|---|---|---|---|
| `bug` | $0.15, 6/6 | $5.59, 6/6 | $2.14, 6/6 |
| `feature` | $0.23, 17/17 | $2.15, 17/17 | $1.12, 17/17 |
| `export` | $0.17, 16/16 | $5.16, 16/16 | $3.36, 16/16 |

- Both of these XtremeFlow `export` runs ended waiting for the human, because their tests needed a local port.
- The 1.7.0 column is the build before the last review fixes, not the released tag.

**An experiment that was not released:** asking the agent to send several commands in one turn. `bug` cost $2.44 and `feature` $0.91, $3.35 together against $3.26. No difference to speak of, and the main session mostly ignored the instruction.

`results.jsonl` holds every row, including earlier rounds that used a spending limit the agent could see (`v101`, `v120` and the first `new` rows). Those agents cut their process to fit, so do not compare them with the table above.

## How it works

`run.mjs <task> <arm> <n>` copies the fixture into a fresh repository, installs the skill folder named by `CANDIDATE` (arm `plain` installs nothing), and runs Claude Code headless with the prompt from `prompts.json`, in a sandbox that may open local ports, with project settings only. While the agent waits for an approval it gets the same short yes, at most three times. Then `hidden/<task>.mjs` grades the repository. The agent never sees those checks.

```bash
TRIAL_DIR=<a folder outside the repository> CANDIDATE=<path to a skill folder> node bench/cost/run.mjs feature new 1
```

**It spends your money or usage:** an XtremeFlow run cost up to $6 here. No spending limit is passed to the agent, so watch the total yourself.

The author of XtremeFlow also wrote the tasks and the checks.
