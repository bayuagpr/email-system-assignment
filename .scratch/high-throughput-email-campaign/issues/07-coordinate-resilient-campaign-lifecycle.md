# Coordinate the resilient Campaign lifecycle

Status: ready-for-agent
Blocked by: 03, 06

## What to build

Compose input streaming, recipient preparation, batching, bounded provider submission, Campaign accounting, and failure recording into one resilient lifecycle. Healthy stages overlap for throughput, isolated failures do not stop unrelated work, and fatal input corruption stops new scheduling while preserving outcomes already in flight.

## TDD approach

Use integration-first red–green cycles through the public `runCampaign` seam against the real loopback mock and temporary Recipient Sets. Add one end-to-end behavior per cycle: mixed outcomes continue, Personalization fallback reaches the provider, timeouts remain isolated, fatal CSV corruption drains active work, failure output flushes, and cleanup preserves the primary error. Prefer observable Campaign Results, received batches, and failure-file contents over mocks of internal modules.

## Acceptance criteria

- [ ] Failure output is opened and replaced before Campaign timing begins.
- [ ] Timing starts immediately before Recipient Set consumption and ends after active requests settle and failure output flushes.
- [ ] Parsing, preparation, batching, submission, and result consumption overlap without accumulating the full Recipient Set or all batch promises.
- [ ] Every parsed row reaches exactly one terminal accepted or failed state.
- [ ] Isolated validation and provider failures allow later valid recipients to continue.
- [ ] Non-success HTTP responses, transport failures, malformed responses, and outcome-length mismatches fail only the affected batch.
- [ ] A fatal CSV error stops admission of new work while already-active provider requests settle.
- [ ] A timed-out batch fails locally while unrelated batches can succeed.
- [ ] Cleanup closes the provider adapter and failure writer while preserving the originating fatal error.
- [ ] Integration tests cover mixed outcomes, fatal CSV draining, timeout isolation, failure-file completeness, and resource cleanup.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-07): coordinate resilient Campaign lifecycle`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
