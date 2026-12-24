# Plan: tickets, the DAG, the launch package

The plan turns the design into tickets that workers can build without you in the room, ordered so that as many as possible run at once.

## Tickets

Cut the work into **vertical slices**: each ticket delivers behaviour that can be verified on its own. A ticket fits one worker in one sitting and one reviewer in fifteen minutes; past roughly 400 changed lines, split it.

| Type | Delivers | Worker |
|---|---|---|
| `build` | Behaviour, with the tests that prove its criteria | `xf-implementer` |
| `qa` | An independent proof: a test suite derived from the criteria | `xf-qa` |
| `e2e` | The critical journeys through the integrated system | `xf-e2e` |
| `security` | A security review, or a hardening change | `xf-security` for the review, `xf-implementer` for the change |
| `ops` | Pipeline, infrastructure, migration tooling, observability | `xf-implementer` |
| `docs` | The documents the change made false, and the ADRs | `xf-implementer`, fast tier |

Write each ticket from `assets/templates/ticket.md` into `tickets/<id>.md`. Ids are `T-01`, `T-02`, in planned order.

A ticket is **ready** when:

- its acceptance criteria are checkable and trace to the PRD;
- its dependencies are named;
- its files are claimed, as globs. A ticket with no claim is taken to touch everything, and runs alone;
- its verification plan names the commands and the evidence it owes (`references/verification.md`);
- no question about it is still open;
- its risk is set;
- each mitigation it builds is one of its criteria (`references/spec.md`, Risk).

## Claims that hold

Ask of each ticket, and claim what you find:

- Where is it wired in: the entry point, where the server is put together, a middleware list?
- What configuration does it add: the example environment file, the container setup?
- What does it generate or rebuild: the build file, the lockfile, generated code, which may embed a whole contract?
- Which shared lists or snapshots does it change: a test that names every table or route?

When several tickets must edit one file, let an early ticket make room for each to add its own (a registry, a folder of routes, configuration per module), or put a dependency between them, so that one waits. Reserve numbered things, such as migration numbers, in the tickets now.

## The DAG

- Add a dependency only where a ticket needs another's code or contract. Every false dependency costs parallel width.
- **Contracts first.** A ticket that fixes an interface or a schema lets everything behind it run in parallel.
- A **tracer bullet** first, where the path is uncertain: the thinnest slice that runs end to end. It proves the design before the plan widens.
- Parallel tickets claim disjoint files.
- Several people (`references/team.md`): propose an `--owner` per ticket. Tickets in a chain, or on the same files, go to one person, so that nobody waits.

A Full-track plan also carries:

- a **system verification** ticket, `e2e` or `qa`, that depends on every build ticket but the test case document's (below);
- a `docs` ticket when behaviour visible to users or operators changes;
- on high risk, a `security` ticket for the review after the code it covers. The threat model is not a ticket: it is part of the design (`references/security.md`), and each of its mitigations is a row of the risk table;
- an `ops` ticket for any migration, pipeline or infrastructure change.

When somebody outside the team tests or signs off, plan the test case document (`assets/templates/test-cases.md`): a `build` ticket for it and its check, after every ticket that adds tests, system verification included. Name its repository path (`.xtremeflow/` is ignored), and name the document and the slug in every task contract.

Register the plan and check it:

```text
xf ticket add T-01 --title "..." --type build --risk normal --model ".." --effort ".." --files "src/api/**,tests/api/**"
xf ticket add T-02 --title "..." --type build --deps T-01 --model ".." --effort ".." --files "src/ui/**"
xf check
xf next
```

## Increments

When the whole would make a pull request nobody can review, past roughly 800 changed lines outside generated files or more than about ten tickets, split it into increments. Each one is shippable, has its own Ship gate, and is its own initiative (`xf init <slug>-2 ...` once the one before it is done). Plan the first in detail and outline the rest.

## The launch package

Fill `assets/templates/launch-package.md` into `launch.md`:

- the goal, in two lines;
- the tickets in order, with what runs in parallel;
- how each will be proven;
- the risks and the one-way doors;
- the gaps in the CI pipeline (`references/operations.md`, Pipeline), each with an `ops` ticket proposed;
- with more than one ticket, the **writer limit**, worked out and not left at the default of 3. On the `single` branch model it is 1. Otherwise start from the widest wave: the most tickets that could be at work together, with no dependency between them and disjoint files. (The first wave is what `xf next` shows as free to start, plus what is at `writer limit reached`. Several people: count your own tickets, `xf next --owner <name>`.) Lower it to what the machine can carry: every writer runs its ticket's checks, so allow no more writers than full checks can run side by side. Checks that start containers or browsers are usually the real limit. Name the wave and what lowered the number, and pass it to the gate as `--max-writers`;
- the branch model, and where tickets and documents will be published;
- the **mandate** you ask for, sized to the plan: `commit` for any branch work, `push` and `open-pr` for a pull request, `tracker-write` to keep the tickets current, `merge` only on `trunk`, `companion-agents` only where the human has shown they want them;
- what the host's own permission prompts will still interrupt.

Done when every criterion in the PRD is delivered by exactly one ticket (a `qa` or `e2e` ticket may prove it a second time), every ticket is ready, `xf check` passes, and `xf next` shows the first wave you expect.
