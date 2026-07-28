# Provisional Healthy-Path Benchmark

Date: 2026-07-28  
Runtime: Node.js 22.22.0  
Environment: local Windows machine, loopback HTTP

## Purpose

This benchmark is an early architecture checkpoint for the Campaign sender. It
tests whether streaming input, batches of 50 recipients, one reusable HTTP
connection pool, and bounded concurrency can sustain useful throughput before
input validation, failure accounting, and lifecycle hardening are complete.

It measures Provider Acceptance from the bundled loopback mock. It does not
measure production-provider performance, inbox delivery, internet latency,
provider quotas, throttling, or sender reputation.

This 100,000-recipient run is the fast concurrency-sweep checkpoint. A separate
1,000,000-recipient healthy-path scale check uses the same provisional harness
to evaluate sustained behavior at the target volume. That larger run is still
not the post-hardening Campaign benchmark because the remaining
correctness and lifecycle tickets have not yet been completed.

See [Million-Recipient Healthy-Path Scale Check](million-recipient-healthy-path-benchmark.md)
for the larger run and a direct explanation of why both scales are useful.

## Method

The benchmark generated a valid, fully named Recipient Set of 100,000 unique
`@maildrop.cc` addresses. Those synthetic addresses are authorized only for the
local mock.

Each run held the following values constant:

- Recipient count: 100,000
- Batch size: 50
- Provider requests: 2,000
- Mock latency: 200 ms
- Injected failure rate: 0
- Request timeout: 30 seconds
- Campaign Template: `promotion-2026`

The same Recipient Set was submitted with `maxInFlight` values of 25, 50, 100,
200, and 400.

Compilation, Recipient Set generation, mock startup, adapter shutdown, and mock
shutdown were outside the measured interval. Timing began immediately before
streamed CSV consumption and ended after input completion and every admitted
batch outcome had settled.

The harness called the internal generator, Campaign batch source, provider
adapter, and bounded-submission APIs directly. It did not invoke the operator
Campaign CLI.

## Results

| `maxInFlight` | Elapsed | Recipients/s | Average request | Peak active | Attempted | Accepted | Failed | Request failures |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 17,669 ms | 5,660 | 220 ms | 25 | 100,000 | 100,000 | 0 | 0 |
| 50 | 9,186 ms | 10,886 | 228 ms | 50 | 100,000 | 100,000 | 0 | 0 |
| 100 | 4,759 ms | 21,011 | 230 ms | 100 | 100,000 | 100,000 | 0 | 0 |
| 200 | 2,576 ms | 38,825 | 242 ms | 200 | 100,000 | 100,000 | 0 | 0 |
| 400 | 1,629 ms | 61,370 | 252 ms | 400 | 100,000 | 100,000 | 0 | 0 |

Every run:

- reached but did not exceed its configured concurrency;
- accounted for all 100,000 recipients exactly once;
- received Provider Acceptance for every recipient;
- produced no timed-out or failed requests; and
- completed without observable connection errors.

## Analysis

Throughput continued to increase across the complete tested range:

| Change | Throughput gain |
|---|---:|
| 25 → 50 | 92.3% |
| 50 → 100 | 93.0% |
| 100 → 200 | 84.8% |
| 200 → 400 | 58.1% |

The harness defines a throughput plateau as an adjacent gain below 10%. No
tested step met that condition. Concurrency 400 therefore remained beneficial
in this local scenario.

The improvement was not perfectly linear. The 200-to-400 step doubled
concurrency but improved throughput by 58.1%, showing diminishing efficiency at
the upper end. This is expected as CSV parsing, JSON serialization, event-loop
work, socket scheduling, and mock-server processing become a larger share of
elapsed time.

Average request time rose from 220 ms at concurrency 25 to 252 ms at concurrency
400. No adjacent step crossed the benchmark's material-rise threshold of 25%.
The modest increase is consistent with added local scheduling contention rather
than a latency collapse.

## Decision

The provisional result supports the current architecture:

- bounded concurrent submission works at the configured limits;
- the reusable HTTP pool does not present an early throughput blocker;
- streaming and local serialization keep pace with the tested provider
  pipeline; and
- the RFC default of 100 concurrent requests is viable and conservative in
  this environment.

No architectural blocker needs resolution before correctness hardening
continues.

This does not establish 400 as a production setting or a universal optimum.
Production concurrency must be selected against the real provider's quotas,
throttling behavior, latency, and connection limits. The post-hardening
one-million-recipient benchmark remains gated on strict input handling,
complete Campaign accounting, resilient cleanup, and the final operator CLI.
Detailed failed-recipient export is deferred because it is a recovery artifact,
not part of the original dry-run performance problem.

## Reproduction

From the repository root:

```powershell
npm install
npm run typecheck
npm test
npm run benchmark:provisional
```

The benchmark command builds the TypeScript project before invoking the
developer-facing harness. The generated fixture is temporary and is removed
after the comparison completes.

The default count is 100,000. A different provisional scale can be selected
without adding operator CLI behavior:

```powershell
$env:PROVISIONAL_RECIPIENT_COUNT = "1000000"
npm run benchmark:provisional
Remove-Item Env:PROVISIONAL_RECIPIENT_COUNT
```
