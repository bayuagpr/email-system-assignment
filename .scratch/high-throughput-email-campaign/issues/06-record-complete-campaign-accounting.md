# Record complete failure and Provider Acceptance accounting

Status: ready-for-agent
Blocked by: 05

## What to build

Give the operator complete, observable accounting for every parsed recipient. Invalid addresses and provider failures are appended to a live plain-text failure file without unbounded buffering, while the final Campaign Result distinguishes Provider Acceptance from failure and is returned only after output is flushed.

## TDD approach

Use red–green cycles through the public Campaign accounting API and observable failure-file behavior. Specify aggregate results with literal counts, then exercise truncation, ordered appends, backpressure-safe completion, flush-before-return, and surfaced write errors through temporary files. Do not assert private stream events or implementation-specific call order.

## Acceptance criteria

- [ ] Campaign accounting maintains `attempted = accepted + failed`.
- [ ] Locally invalid rows count as attempted and failed.
- [ ] Provider-accepted recipients count as accepted; rejected or locally failed recipients count as failed.
- [ ] Failed email addresses are appended one per line without per-recipient console output.
- [ ] The failure file is replaced at Campaign start and contains only the current run.
- [ ] Failure-file backpressure is honored so an outage cannot cause unbounded memory growth.
- [ ] Closing the failure output waits for all buffered data to flush.
- [ ] Failure-output errors are surfaced and cannot leave append or close operations hanging.
- [ ] The Campaign Result contains only attempted, accepted, failed, elapsed time, and the failure-file location.
- [ ] Tests exercise aggregate invariants, append ordering, truncation, backpressure, flushing, and write errors.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-06): record Campaign outcomes and failures`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
