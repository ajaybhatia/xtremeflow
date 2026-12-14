# Specify and Design

Two documents, written for someone who was not in the conversation: the PRD says what and why, the design says how. On the Standard track both shrink to the short plan in `SKILL.md`.

## The PRD

Write `.xtremeflow/<slug>/prd.md` from `assets/templates/prd.md`.

Requirements are numbered, `R-1`, `R-2`, and each has acceptance criteria, `AC-1.1`, `AC-1.2`. A criterion:

- states one observable behaviour: "When X, the user sees Y";
- names no implementation;
- can be checked by a test at a named layer;
- covers the failure as well as the success: what the user gets when it goes wrong.

Non-functional requirements carry numbers: the latency budget, the load, the availability, the accessibility level. "Fast" and "secure" are not requirements.

Done when every requirement has criteria a test can check and the non-goals are listed.

## The design

Write `.xtremeflow/<slug>/design.md` from `assets/templates/design.md`, filling every heading in its order.

Design choices that hold up:

- **The boring option first.** Use the pattern the codebase already uses, unless a requirement rules it out. Say which requirement.
- **Design for the requirements you have.** Extension points arrive with the second use.
- **Data model before code.** Most of the design follows from it.
- **Small interfaces, deep modules.** Hide what will change behind what will not.
- **Contracts first.** An interface agreed early lets the tickets behind it run in parallel.
- **Few one-way doors, all of them named.** Each gets an ADR and a line in the launch package.

Record at least one real alternative and why it lost. A design with no alternative has not been examined.

Done when every heading of the template is filled or marked not applicable, every requirement has a row in the test strategy, and every risk in its table has a mitigation. The ticket column is filled at Plan.

## Risk

Set risk (`SKILL.md`, Triage) per initiative and per ticket (`--risk`). It decides how much proof the work owes.

| Risk | The work owes |
|---|---|
| `normal` | An independent review |
| `high` | Also independent QA, a security review, a threat model in the design, and a rehearsal of any migration |
| `critical` | Also the human's approval of each irreversible step, a rehearsed rollback, and one writer at a time on the critical path |

The design's risk table has one row per risk: what could go wrong, how likely, the impact, the mitigation, and the ticket that carries it.

## ADRs

Write an ADR, from `assets/templates/adr.md`, for every one-way door and for any decision a future maintainer will question: the context, the decision, its consequences, the alternatives.

Draft ADRs in `.xtremeflow/<slug>/adr/` during Design. The docs ticket moves them into the repository's ADR folder. Where the repository has none, the launch package proposes a location.

Smaller decisions made along the way go to `xf decide "<decision>" --why "<reason>"`.
