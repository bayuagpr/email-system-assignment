# Submit batches with bounded concurrency and connection reuse

Status: ready-for-agent
Blocked by: 01

## What to build

Submit many healthy Campaign batches through one reusable HTTP connection pool while bounding active requests and memory. Independent batches may complete out of input order, but every admitted batch receives exactly one local terminal outcome.

## TDD approach

Use red–green cycles at two public seams: the HTTP `ProviderAdapter` against the real loopback mock, and the bounded batch-result async stream against a controlled provider-boundary fake. Specify ordered outcomes, concurrency limits, out-of-order completion, timeouts, response handling, and closure as observable behavior. Do not inspect the private promise set or pool internals.

## Acceptance criteria

- [ ] The provider boundary accepts a Campaign Template identifier and ordered recipient Personalization values.
- [ ] No more than the configured `maxInFlight` provider requests are active at once.
- [ ] The scheduler retains only bounded active promises rather than all Campaign batches.
- [ ] One reusable connection pool is used, with capacity aligned to bounded concurrency.
- [ ] Every provider response body is parsed, consumed, or discarded before its connection is reused.
- [ ] Completed batches can be observed out of global input order without losing or duplicating a batch.
- [ ] A request exceeding the configured timeout releases its concurrency slot and is not retried.
- [ ] Closing the adapter waits for active work and releases pool resources.
- [ ] Tests verify the concurrency ceiling, out-of-order completion, complete batch accounting, timeout mechanics, and clean shutdown.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-03): submit batches with bounded concurrency`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
