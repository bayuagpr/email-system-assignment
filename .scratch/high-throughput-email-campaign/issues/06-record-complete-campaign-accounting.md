# Record complete Campaign accounting

Status: ready-for-agent
Blocked by: 05

## What to build

Give the operator complete, constant-space accounting for every parsed recipient. The final Campaign Result distinguishes Provider Acceptance from failure without retaining per-recipient outcomes or adding a second failure-output pipeline.

## TDD approach

Use red–green cycles through the public Campaign accounting API. Specify preparation, Provider Acceptance, batch failure, and final aggregate results with independent literal counts. Do not assert private accumulator state or implementation-specific call order.

## Acceptance criteria

- [ ] Campaign accounting maintains `attempted = accepted + failed`.
- [ ] Locally invalid rows count as attempted and failed.
- [ ] Provider-accepted recipients count as accepted; rejected or locally failed recipients count as failed.
- [ ] Timed-out and whole-batch failures count every affected recipient exactly once.
- [ ] Accounting uses O(1) retained state regardless of Recipient Set size.
- [ ] No per-recipient success or failure logging is added to the hot path.
- [ ] The Campaign Result contains only attempted, accepted, failed, and elapsed time.
- [ ] Tests exercise aggregate invariants and mixed preparation/provider outcomes.

Detailed failed-address export is deferred to `docs/plans/supporting-docs/OPTIMIZATIONS.md`. It is not required to prove the original one-million-recipient dry-run problem.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-06): record complete Campaign accounting`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
