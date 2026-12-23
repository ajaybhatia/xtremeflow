# Discover: grill the request into a shared understanding

Discovery ends when you and the human could each write the same specification. You **grill**: walk the tree of decisions the request implies until none is left open.

## 1. Explore first

Read before you ask: the code the request touches, its tests, the docs, similar features, the linked tickets. Every question the repository can answer, answer yourself. For a wide survey, send a fast-tier worker and keep its summary.

## 2. Play it back

State the request in a short paragraph: what you believe they want, for whom, and why. Let the human correct it.

## 3. Grill

Ask only where the answer is unknown and would change the design or the plan.

| Area | What must be known |
|---|---|
| Goal | The problem, who has it, why now, what happens if nothing is built |
| Users and journeys | Who uses it, the main journey, the journeys that fail |
| Scope | What is in, what is explicitly out, what comes later |
| Success | The observable outcome that says it worked |
| Constraints | Deadline, platforms, compatibility, performance budgets, compliance |
| Data | What data, from where, how sensitive, how long kept, what happens to existing data |
| Interfaces | APIs, screens, events, integrations, contracts with other teams |
| Edges | Errors, empty states, limits, permissions, concurrency |
| Rollout | Flag, migration, backward compatibility, who must be told |
| Risk | The worst outcome, and what cannot be undone |

How to ask:

- Three to five questions a round, the most consequential first. Their answers prune the rest.
- Each question carries its options and your recommendation with a reason, researched first where the decision calls for it (`references/spec.md`, Research before deciding).
- Use the host's question tool when it has one.
- Decisions that are cheap to reverse are yours. Make them and move on.
- Where the human has delegated a kind of decision, decide it and state it.
- When an answer is not available, write the **assumption** you will proceed on. The human confirms the list at the end.

## 4. Confirm

Write the summary: goal, users, scope, non-goals, constraints, success measure, assumptions, open questions with an owner for each.

Done when the human has confirmed the summary and no open question could still change the design.

Then triage again. Discovery often moves the track or the risk: record a change with `xf set --track <track> --risk <risk>`.
