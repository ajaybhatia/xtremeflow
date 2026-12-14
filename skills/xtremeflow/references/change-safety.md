# Change safety: schemas, migrations, APIs and other contracts

A contract is anything another program depends on: a table, an endpoint, an event, a file format, a configuration key. Code can be rolled back in a minute. Data and consumers cannot.

The rule: **expand, migrate, contract.** Every step must work with the version before it and the version after it.

## Database changes

Ship them in this order, each step deployable on its own:

1. **Expand**: add the new column, table or index, nullable or with a default.
2. **Write both**: the code writes old and new.
3. **Backfill** in batches that can be rerun.
4. **Switch reads** to the new shape.
5. **Enforce**: add the constraint.
6. **Contract**: drop the old shape, in a later release, once nothing reads it.

Never in one step: renaming a column or a table, changing a type, adding `NOT NULL` without a default to a populated table, dropping something that running code still reads.

For every migration:

- Know the lock it takes and for how long. Build indexes concurrently where the engine allows.
- Rehearse it on a copy with production-like volume, and record the timing and the row counts before and after.
- Provide the way back: a down migration, or the forward fix written out.
- Test it against the real engine, not a substitute.
- State the deploy order: migration before the code, or after.

A migration that destroys data is a `one-way-door` gate, and the request includes a verified backup.

## API changes

Safe, because they are additive: a new endpoint, a new optional field, a new optional parameter.

Breaking: removing or renaming a field, changing a type or a meaning, tightening validation, changing error codes, pagination or authentication. A breaking change needs:

1. its consumers found: code search, gateway logs, contract tests;
2. a path for them: a new version, or a deprecation period with both shapes served;
3. a `one-way-door` gate.

Keep the existing conventions for errors, pagination and idempotency. Where the repository has a schema, an OpenAPI or protobuf file, change it in the same ticket and run its breaking-change check.

## Events and messages

Add optional fields only. Consumers must tolerate fields they do not know. A breaking change gets a new version of the event or the topic, and both are published until the last consumer has moved.

## Configuration and flags

- A risky path ships behind a flag that defaults to off, with a ticket to remove the flag.
- New configuration is validated at startup, and its default is safe.

## Rollback

For each step, state which it is:

- **Code only**: redeploy the previous version.
- **Needs a data fix**: with the script, rehearsed.
- **None**: a one-way door, with the human's approval on record.

## Evidence

A ticket that changes a contract records: the migration run on a copy, with timing; the contract or schema check; the test that an old client still works.
