# What XtremeFlow costs, compared with plain Claude Code

A small trial. It can show large differences in cost. It cannot show that one setup gives better code than another, and it says nothing about a large project.

## Results

Claude Code 2.1.354, main session on `claude-sonnet-5-6`, 24 and 25 December 2026. Cost is `total_cost_usd` as Claude Code reports it (list price, not a bill, not subscription usage). One run per cell.

| Task | Plain | 1.6.0 | Build before 1.7.0 |
|---|---|---|---|
| `bug`: rounding in prices (high risk) | $0.15, 6/6 | $5.59, 6/6 | $2.14, 6/6 |
| `feature`: CSV import (normal risk) | $0.23, 17/17 | $2.15, 17/17 | $1.12, 17/17 |
| `export`: CSV download with access rules (high risk) | $0.17, 16/16 | $5.16, 16/16 | $3.36, 16/16 |

- Every run passed every hidden check, so the checks show no difference in quality.
- The fixture of `export` has an accidental crash on `GET //`, outside the task. Plain Claude Code left it. Both XtremeFlow runs found it.
- Both XtremeFlow `export` runs ended waiting for the human: the sandbox blocked the local ports that their tests needed.
- The 1.7.0 column is the build before the last review fixes, not the released tag.

**An experiment that was not released:** asking the agent to send several commands in one turn. `bug` cost $2.44 and `feature` $0.91, $3.35 together against $3.26. No difference to speak of, and the main session mostly ignored the instruction.

`results.jsonl` holds every row, including earlier rounds that used a spending limit the agent could see (`v101`, `v120` and the first `new` rows). Those agents cut their process to fit, so do not compare them with the table above.

## How it works

`run.mjs <task> <arm> <n>` copies the fixture into a fresh repository, installs the skill folder named by `CANDIDATE` (arm `plain` installs nothing), and runs Claude Code headless with the prompt from `prompts.json`, in a sandbox, with project settings only. While the agent waits for an approval it gets the same short yes, at most three times. Then `hidden/<task>.mjs` grades the repository. The agent never sees those checks.

```bash
TRIAL_DIR=<a folder outside the repository> CANDIDATE=<path to a skill folder> node bench/cost/run.mjs feature new 1
```

**It spends your money or usage:** an XtremeFlow run cost $1 to $6 here. No spending limit is passed to the agent, so watch the total yourself.

The author of XtremeFlow also wrote the tasks and the checks.
