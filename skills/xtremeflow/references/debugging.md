# Debugging: from symptom to proven fix

A fix without a reproduction is a guess. The order is fixed: reproduce, isolate, find the root cause, choose the track, fix, prove, prevent.

## 1. Reproduce

Get one command that fails: a test, a script, a request. Make it **tight**: fast and deterministic, the smallest input that still fails.

Without a reproduction, gather what exists (logs, versions, inputs, the time it happened), state what you tried, and ask the human for what is missing.

## 2. Isolate

- Read the actual error and the whole stack trace.
- For a regression, `git bisect` between the last good and the first bad commit.
- Compare a case that works with one that does not, and halve the difference.
- `git log -p -S "<symbol>"` shows when the code in question changed.

## 3. Find the root cause

Work by hypothesis, one at a time: state the cause you suspect, predict what an experiment would show, run it. Instrument the code; do not reason about what it probably does.

Keep the list of causes you have ruled out. After three failed hypotheses, stop and reread the evidence from the top: one of your assumptions is wrong.

Done when you can explain why it fails, and why nothing caught it.

## 4. Choose the track

Steps 1 to 3 change nothing in the repository and need no state. Now triage (`SKILL.md`, Triage):

- **Quick**, when the fix stays within a function or two at normal risk: run the reproduction before and after, and report both results. Where Quick asks for a test, the reproduction becomes it. The rest of this file does not apply.
- **Standard**, when the fix is larger or the risk is high: usually one ticket, by `references/one-ticket.md`. Its first criterion is that the reproduction passes, and its approach is the root cause and the fix. Record the failing end before you open the Launch gate; `xf-run` works while the state is still `shaping`:

  ```text
  xf-run --ticket T-01 --label repro -- <command>     fails, before the fix
  ```

- **Full**, when the root cause is a design problem or the risk is critical: say so, and shape it as a Full-track initiative.

## 5. Fix, inside the loop

Whoever builds the ticket works from the root cause and the reproduction (a worker gets both in its contract):

1. Turn the reproduction into a test that fails.
2. Make the smallest change that removes the cause. A retry, a sleep, a broader `catch` or a null check that only silences the symptom is not a fix.
3. The test passes. Then the whole suite.

At Verify, record the other end under the same label, so that the evidence shows the check going from red to green:

```text
xf-run --ticket T-01 --label repro --cwd <worktree> -- <command>     passes, after the fix
xf evidence show --ticket T-01 --all
```

## 6. Prevent

Search for the same mistake elsewhere. Fix what is inside the ticket's scope and open a ticket for the rest.

## Performance

Measure before changing anything: a number for the baseline, a profile for the cause. Fix the hot spot the profile shows. Record the number before and after.
