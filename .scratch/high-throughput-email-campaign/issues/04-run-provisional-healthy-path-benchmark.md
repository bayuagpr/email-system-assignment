# Run a provisional healthy-path benchmark

Status: ready-for-agent
Blocked by: 02, 03

## What to build

Measure the performance-critical path early using generated, valid, fully named recipients, fixed mock latency, and zero injected failures. The result should confirm or reject the batching, connection-pooling, concurrency, and local serialization assumptions before correctness hardening continues.

This is explicitly a provisional architecture benchmark, not the final Campaign acceptance result.

Expose it through a dedicated developer-facing `benchmark:provisional` script. The harness starts the loopback mock, constructs the fixed healthy-path configuration in code, invokes internal generator and submission APIs directly, measures the pipeline, prints provisional metrics, and closes its resources. It must not depend on or partially implement the final operator Campaign CLI.

## Acceptance criteria

- [ ] The benchmark runs generated Recipient Sets large enough to exercise sustained concurrency without requiring the final million-recipient acceptance run.
- [ ] Runs compare multiple concurrency values, including the RFC default.
- [ ] Each run reports recipient count, elapsed time, and derived recipients per second.
- [ ] The observed concurrency never exceeds the configured limit.
- [ ] Every admitted healthy-path recipient receives one Provider Acceptance outcome.
- [ ] Results identify throughput plateaus, rising latency, or connection errors.
- [ ] Compilation, fixture generation, and mock startup are excluded from the measured interval.
- [ ] The benchmark is runnable through `npm run benchmark:provisional`.
- [ ] The harness calls internal application APIs directly and does not depend on the operator Campaign CLI.
- [ ] The harness owns loopback mock and provider-adapter startup and cleanup without adding general-purpose CLI argument handling.
- [ ] Its output is developer-facing provisional metrics rather than the formal operator Campaign Result contract.
- [ ] Output labels the result provisional and does not claim production-provider or inbox-delivery performance.
- [ ] Any architectural throughput blocker discovered is resolved or recorded before resilient lifecycle work proceeds.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`perf(01-04): add provisional healthy-path benchmark`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
