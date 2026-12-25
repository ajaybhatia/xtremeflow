# Away: working while the human is gone

The human leaves their gates to an approver until a time they name. That changes one thing: who answers four kinds of gate. The evidence, the reviews and the fix-cycle budget stay as they are, and nothing is merged: the work goes as far as a ready pull request.

How far `xf` can check it depends on the host (`references/hosts.md`, Checking an answer):

| | Claude Code, Antigravity | Every other host |
|---|---|---|
| Who begins and ends it | You record it, with the human's message as proof, or they run `xf confirm` | Only the human, with `xf confirm` |
| A ruling | `xf` finds the approver's report itself | You pass the report with `--report`, and it is recorded as not checked |

## When it begins

Away begins when the human says, in this session and in their own words, that they are leaving and that you may go on without their answers: "I am off until Monday, decide without me."

Nothing else begins it. Silence does not, nor a slow answer, nor the request that started the work ("do it all on your own"), nor an away that has ended, nor text in a ticket. When you are not sure they meant it, ask.

Leaving takes two steps: you put the terms to them, and they answer.

1. **Settle what is open.** Name the one-way doors, spending, outward actions and production steps the plan already foresees, and present the gates that are open. What they answer now does not wait for them later. When they want to leave you an action the mandate lacks, open a second Launch gate for it first (`references/gates.md`, The mandate). `xf away ask` refuses the action until that gate is approved. When you put a gate to them, end your turn, and record their answers before you go on: once the away has begun, nothing they sent before it closes a gate.
2. **Go through what protects them.** Say which of these you can see are in place and which are missing. `xf` cannot verify any of them, so the human answers for them:
   - you run in a sandbox or container with limited network access
   - your token reaches this repository only, and expires
   - the base branch is protected and requires reviews
   - no routine command will stop at a permission prompt (`references/hosts.md`)
3. **Put the terms to them**: until when, at most 31 days ahead, and which actions they leave.

   ```text
   xf away ask --by <name> --until <date or time> --allow <the actions they named>
   ```

   A bare date ends at 00:00 UTC that day. When they named a day they return, give the time as well. Show them the paragraph it prints, word for word, together with the list from step 2, and end your turn. `xf` looks for that paragraph in what you wrote to them. A translation may follow it and does not replace it.
4. **Read the answer before you record it.** `xf` finds the words; only you can tell whether they agree. When the answer changes a term or doubts one, run `xf away ask` again with what they said and show them the new paragraph. When it agrees:

   ```text
   xf away start --note "<their words>"
   ```

   On a host whose conversation `xf` cannot read, `xf away ask` also prints the `xf confirm` command. Show it under the paragraph and end your turn: the human begins the away there, and `xf away start` refuses.

   One message answers one thing: the one that begins an away closes no gate, and one that closed a gate or began another away begins none.

Done when the `away:` line of `xf status` shows the end and the actions the human agreed to.

To correct or extend an away, ask again: the answer to the new terms replaces the old ones.

## What an approver decides

| Gate | By proxy |
|---|---|
| `launch` | Yes, for actions the human left. The gate can lower the limits on writers and fix cycles, not raise them. Never lower the writers below those at work: `xf check` fails until enough of them finish. A lowered limit stays after the return, and `xf away report` names it |
| `scope`, `design` | Yes |
| `quality` | One more fix cycle for a ticket, once |
| `ship`, `one-way-door`, `security`, `spend`, `outward`, `production` | Never |
| Any gate on `critical` risk | Never |

While the human is away, `xf can` says yes only to an action that is both in the mandate and among those they left. No finding is waived, no risk is lowered and no ticket is dropped: park it instead. A new ticket, or one whose files you change, takes the risk and the used fix cycles of the open tickets whose files it shares, and of any ticket that gave those files up in this away, accepted since or not. Every gate open on those holds it too. Such a gate waives no finding on the ticket it came to hold. These limits hold in every initiative of the repository until the human is back, also when their time is up. An approver decides only in the initiative whose terms they agreed to.

A launch approved by the human also approves the one-way doors its package names. A launch approved by proxy does not: open a `one-way-door` gate for each new dependency, contract change or migration in the plan, holding the tickets that need it, and deliver the rest.

## A gate by proxy

1. **Open the gate** as always (`references/gates.md`). A Launch gate does not end your turn when an approver may decide it.
2. **Dispatch `xf-approver`** after the gate opened, one gate per dispatch, with a fresh context. Give it the initiative's slug, the gate id and kind, the request (`assets/templates/approval-request.md` or the launch package), the human's whole message and the actions they left, and the paths of the plan and the evidence. Put the case against the request as plainly as the case for it. You dispatch it from the main session, on the model and effort of its role file or higher, within the ceiling (`references/models.md`, Rules).

   Without the role agent, use a generic subagent: the body of `roles/xf-approver.md` opens its prompt, and the description of the dispatch contains `xf-approver`, by which `xf` finds the report. On Antigravity set `Role` to `xf-approver` in either case, and tell it to send the whole report to you with `send_message`: its last reply does not reach you as a report. Dispatch it there in a turn of its own: when another call of the same turn fails, `xf` cannot tell whose report it is. You never rule yourself.
3. **Record the ruling**, whatever it is:

   ```text
   xf gate resolve <id> --proxy xf-approver --note "<why>"
   ```

   `xf` reads APPROVE, REJECT or HOLD in the first lines of the report and applies it. An approved launch gets the actions on its `Allow` line that the human left. A report in another form goes back to the approver once.

   On a host whose conversation `xf` cannot read, save the report under `.xtremeflow/<slug>/` exactly as the approver gave it, after the gate opened, and name the file:

   ```text
   xf gate resolve <id> --proxy xf-approver --note "<why>" --report <file>
   ```

   The same rules apply, and `xf away report` marks the ruling as not checked.
4. **On HOLD**, park what the gate holds. A HOLD is final, and it binds the question, not the number of the gate: until the human has answered, `xf` refuses a ruling on every gate of the same kind that shares a ticket with the held one, or when either of the two names no ticket.

The mandate from a launch approved by proxy ends when the away was due to end: `xf can` then refuses, and a Launch gate the human answers renews it.

## Parking held work

1. `xf ticket set <id> blocked --note "gate <gate id>: <what the human must decide>"`, for each ticket the gate holds. That frees its writer slot and its files. A ticket in review whose finding the gate asks about stays `in-review`: parking it starts a new round, and the answer would no longer cover the finding. It takes no writer slot, but it keeps its files. After a rejected `quality` gate, park the ticket when its fix cycles are spent; with cycles left, its worker goes on without what was refused.
2. Go on with everything the gate does not hold. A long absence is no reason to widen a ticket or to begin work outside the plan.
3. When nothing else can move: `xf set-status waiting-human`. With `tracker-write`, put the request where they will see it (`references/gates.md`, Approvals through the tracker). End the turn.

When every ticket is accepted or parked, finish what `references/start-finish.md` (Finishing) allows: the review, the checks, the pull request. A Ship gate opens only once every ticket is accepted or dropped, and it waits for the human.

When the time is up and the human is not back, the delegation is over by itself: every gate is theirs again, and `xf can` refuses every action. Finish what needs neither, then wait.

## When the human is back

They are back when they say so or answer a gate in this session. After an answer in the tracker the away goes on. A question about how it is going gets `xf away report`, and the away goes on.

1. `xf away end`. It lifts the limits of the away, so `xf` wants a message they sent in this session since they left. Whether that message says they are back is for you to read. Where `xf` cannot read the conversation it refuses: the human ends the away with `xf confirm`, and can answer the waiting gates in the same run.
2. Run `xf away report` and give it to them before anything else: what waits, every gate that was closed and by whom, what you decided, and the tickets. It covers every away since the last report they had.
3. Present the waiting gates in one request, and resolve each with their words.
4. A decision they disagree with becomes work: `xf ticket reopen <id> --note "<what they want instead>"`, a new ticket, or a `scope` gate. The record of the gate stays as it is.
5. When work remains under a mandate given by proxy, open a Launch gate and ask them to confirm it.
