# Operations: pipelines, infrastructure, reliability

For `ops` tickets, and for any change to how the system is built, deployed or run. Follow the platform the repository already uses. Assume no provider.

## What an agent may do

You prepare. Who applies is decided at the `production` gate, and it is usually a person. Production changes go through the pipeline. A console edit, an apply against production from a session, or a fix made by hand on a server bypasses it: each one needs its own `production` gate.

## Pipeline

A pipeline that an `ops` ticket adds or changes is held to this list as far as the ticket's criteria reach. A gap outside them is a finding for a new `ops` ticket, not extra diff:

- the build is reproducible: dependencies locked, tool versions pinned;
- every pull request runs format, lint, types, unit and integration tests, and the E2E journeys that matter;
- the scans the repository has are run: secrets, dependencies, container and infrastructure code;
- the pipeline's token has only the permissions its jobs need, and cloud access uses short-lived identity instead of stored keys;
- third-party actions and images are pinned to a version or a digest;
- one artifact is built once and promoted through the environments;
- every deploy step has a health check and a rollback.

The evidence is the pipeline run on the branch, linked.

## Infrastructure

- Infrastructure is code, and the evidence for a change is its plan output, read before anyone applies it.
- Read the plan for every `destroy` and `replace`. One that touches a stateful resource (a database, a volume, a bucket) is a `one-way-door` gate.
- A change reaches production only after the same change ran in a lower environment.
- Access is denied by default. Roles and network rules grant the minimum that works.
- Secrets live in the platform's secret manager.
- Stateful resources have backups, and a restore has been tested.
- A change that adds real cost is a `spend` gate, with the estimate.

## Checks that start containers

- Give each worktree its own Compose project: `-p <name>` on every call, never without it, and with the same `-f`, `--profile` and `--env-file` as the check. The name is `<slug>-<ticket>` in lower case; Compose refuses capitals.
- `-p` does not separate a volume with a fixed `name:`, an external one, or a bind mount that holds data and lies outside the worktree made for this work: the check would run on the developer's data, and `--volumes` can delete it. So look before the first start:

  ```text
  docker compose -p <name> config --volumes
  docker compose -p <name> config | grep -E '^( {4}(name|external)| {6}(- type|device)| {8}source):'     the whole output would show secrets
  ```

  A volume whose name does not begin with `<name>_`, or that has a `device:`, is fixed. Where you find one of the three, do not run the check on it and do not use `--volumes`: override the name for the check, or ask. Single-quote a value in `.env` that contains a `$`: Compose prints part of it in a warning.
- A check removes what it created, also when it fails: `docker compose -p <name> down --volumes --rmi local`. `--volumes` deletes data: use it only on a project the check itself created.
- The build cache outlives this. Suggest a size limit for it to the human, once: it is a setting of their Docker (`builder.gc.defaultKeepStorage`).

## Observability

A new service or a new failure mode ships with the means to see it, using what the repository already has. Where it has no logging, metrics or alerting to extend, report that: adding one is a new pattern, and the orchestrator's call. What to aim for:

- structured logs with a correlation id, free of secrets and personal data;
- rate, error and latency metrics for each new entry point;
- a health check, a readiness check and a graceful shutdown;
- an alert on what users feel, with a runbook entry that says what to do about it.

## Reliability

- Every call across the network has a timeout and bounded retries with jitter, and is idempotent before it is retried.
- Expensive operations are bounded (`references/security.md`, Expensive operations).
- A risky change ships behind a flag and rolls out in stages.
- The rollback is written down, and rehearsed on high risk.

## Before the first deployment

What only a deployment can settle (verified TLS to the database, the real proxy addresses, a rate limit at the network edge) goes on one list as reviews find it: **Before the first deployment** in `launch.md`, or in `report.md` where there is no launch file. The completion report shows it, each item with its `ops` ticket or "ticket owed". That ticket is done before the first deployment.
