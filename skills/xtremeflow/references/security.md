# Security

For high and critical risk, for `security` tickets, and for the security lens of any review. Think like the attacker: for each control, ask how you would get around it.

## Threat model

Owed in the design, or in the ticket where there is no `design.md`, whenever the change adds an entry point, a trust boundary, a privilege or a store of sensitive data. Write it yourself, or dispatch `xf-security` with the draft design and a contract that asks for it. It writes nothing, so you put its report there.

1. **Assets**: what an attacker wants. Data, money, access, availability.
2. **Actors**: anonymous, authenticated user, another tenant, insider, a compromised dependency.
3. **Entry points and trust boundaries**: every place where input crosses from less trusted to more trusted.
4. **Abuse cases**: for each entry point and actor, can they pretend to be someone else, change what they should not, read what they should not, deny service, or gain privilege?
5. **Mitigations**: the control for each abuse case, and the ticket that builds it.

Done when every entry point has an answer for every actor.

## Checklist

Trace the real code path for each item that applies. A reassuring name is not a control.

**Input and output**

- Input is validated for type, length, range and format where it enters.
- Queries are parameterised. Nothing user-controlled reaches a shell, a path, a template or a regular expression unescaped.
- Output is encoded for the context it lands in.
- Uploads are limited by type and size, stored outside the served tree, under names the server chooses.
- Outbound requests to user-supplied URLs go through an allowlist that excludes internal addresses.
- Untrusted data is never deserialised into code or objects with behaviour.

**Authentication and sessions**

- The platform's mechanism is used. No home-made cryptography.
- Passwords are hashed with a modern, slow KDF. Tokens expire and rotate.
- A session changes its identifier at login and dies at logout.

**Authorization**

- Checked on the server for every operation, for this user and this object.
- Default deny. Tenant isolation holds in every query.
- Administrative paths are no weaker than the rest.

**Secrets and data**

- Secrets come from the secret store or the environment. None in code, logs, tickets, prompts or test fixtures.
- Sensitive data is classified, minimised, encrypted in transit and at rest, and absent from logs and error messages.
- Retention and deletion are defined.

**Dependencies and supply chain**

- Each new dependency is necessary, maintained and licensed for this use. Adding one is a `one-way-door` gate.
- Versions are pinned through the lockfile.
- The audit for the ecosystem is run and recorded: `npm audit`, `pip-audit`, `cargo audit`, `osv-scanner`.

**Web and API**

- CSRF protection on state-changing requests. CORS by allowlist.
- Cookies are `HttpOnly`, `Secure` and `SameSite`. Security headers are set.
- Rate limits and pagination limits exist, and expensive operations are bounded (below). Errors reveal nothing internal.
- Requests bind only the fields the client is allowed to set.

**Pipeline and infrastructure**

- Tokens and roles have the least privilege that works.
- Secrets never reach CI logs. Third-party actions are pinned.
- Infrastructure changes are reviewed from their plan output.

**Agents and models**, where the product uses them

- Retrieved and user-supplied content is data, never instruction.
- Each tool has the least permission that works. Destructive tools need a human.
- Model output is validated before anything executes or stores it.

## Expensive operations

An operation that costs far more than its request (password hashing, file processing, a model call, a large export), where many callers or an untrusted one can start it, has:

- a limit on how many run at once;
- a limit on how many wait, and on how long each waits;
- a share per caller, so one cannot use up the rest;
- no work for a caller who has gone.

A test sends a burst past the limits and shows the excess refused and other requests still served. Background: [Amazon, load shedding](https://builder.aws.com/content/3Eun1EEyX6p2e3VYNyRLSJzLuMV/using-load-shedding-to-avoid-overload).

## Recording

The orchestrator records what ran: `xf-run --ticket <id> --label audit --cwd <worktree> -- <command>`, and a secret scan where the repository has one. `xf-security` is read-only: an exploit it reproduced goes into its report as the exact input or sequence, and the ticket that fixes it starts from that as a failing test.

## Findings and risk

Severity is in `references/review.md`. An open CRITICAL or HIGH finding blocks the ticket until it is fixed. Only the human may accept one, through a `security` gate that records the reason and when the acceptance expires.

## An exposed secret

When a secret turns up in code, history, a log or a ticket:

1. Stop. Do not copy it anywhere, the report included. Refer to it by location.
2. Raise a `security` gate at once, holding everything that touches it.
3. Rotation belongs to the human. Removing it from history is a `one-way-door` gate.
