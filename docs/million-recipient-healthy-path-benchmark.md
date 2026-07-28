# Million-Recipient Healthy-Path Scale Check

Date: 2026-07-28  
Runtime: Node.js 22.22.0  
Environment: local Windows machine, loopback HTTP

## Status

This is a provisional healthy-path scale check at the target volume of
1,000,000 recipients.

It is not the post-hardening Campaign benchmark. The run occurred before
strict input validation, complete accounting, fatal-error draining, resilient
lifecycle verification, and the final operator CLI were complete.

The result demonstrates sustained behavior for valid input and successful
Provider Acceptance through the local mock. It does not prove production
provider performance, inbox delivery, or correctness under failure.

## Why Run Both 100,000 and 1,000,000 Recipients?

The two healthy-path runs answer different questions.

### 100,000 recipients: fast concurrency sweep

The 100,000-recipient benchmark creates 2,000 batches of 50. Even at
`maxInFlight=400`, it provides five complete waves of requests. That is enough
to:

- exercise every configured concurrency level;
- find an early throughput plateau or connection problem;
- compare configuration changes quickly; and
- keep the architecture feedback loop short.

It is the routine provisional checkpoint because repeating five runs takes
about 36 seconds rather than several minutes.

### 1,000,000 recipients: sustained target-volume scale check

The 1,000,000-recipient benchmark creates 20,000 batches of 50. It tests whether
the same healthy-path behavior remains stable over ten times as much input and
many more scheduling, parsing, serialization, HTTP, and response-mapping
cycles.

It answers questions the shorter run cannot answer as strongly:

- Does throughput remain stable during sustained work?
- Does every configured concurrency remain bounded at target volume?
- Does accounting remain complete across 20,000 batch outcomes?
- Do connection failures or timeouts emerge only during a longer run?
- Does total elapsed time scale roughly linearly with recipient count?

The million-recipient run is more expensive, so it is useful as a deliberate
scale checkpoint rather than the default development loop.

### Why this is still not final acceptance

Both runs use fully valid, fully named generated recipients, fixed 200 ms mock
latency, and zero injected failures. Increasing the count does not add the
missing correctness behaviors.

The post-hardening benchmark must be rerun after the remaining tickets
establish:

- strict streamed input handling and Personalization;
- complete attempted, accepted, and failed accounting;
- timeout and fatal-input draining;
- resilient resource cleanup; and
- final operator CLI behavior.

Only that later run may support the final local dry-run acceptance claim.
Detailed failed-recipient export is a separate recovery feature and is deferred
to `docs/plans/supporting-docs/OPTIMIZATIONS.md`.

## Method

The scale check used the same harness and measurement boundary as the
100,000-recipient provisional benchmark:

- Recipient count: 1,000,000
- Batch size: 50
- Provider requests per run: 20,000
- Mock latency: 200 ms
- Injected failure rate: 0
- Request timeout: 30 seconds
- Campaign Template: `promotion-2026`
- Concurrency values: 25, 50, 100, 200, and 400

Compilation, fixture generation, mock startup, adapter shutdown, mock shutdown,
and fixture cleanup were excluded from elapsed time. Timing covered streamed
CSV consumption through settlement of every admitted batch outcome.

The harness invoked internal application APIs directly and did not use the
operator Campaign CLI.

## Results

| `maxInFlight` | Elapsed | Recipients/s | Average request | Peak active | Attempted | Accepted | Failed | Request failures |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 175,975 ms | 5,683 | 220 ms | 25 | 1,000,000 | 1,000,000 | 0 | 0 |
| 50 | 88,464 ms | 11,304 | 221 ms | 50 | 1,000,000 | 1,000,000 | 0 | 0 |
| 100 | 47,071 ms | 21,244 | 231 ms | 100 | 1,000,000 | 1,000,000 | 0 | 0 |
| 200 | 24,160 ms | 41,391 | 235 ms | 200 | 1,000,000 | 1,000,000 | 0 | 0 |
| 400 | 13,322 ms | 75,064 | 249 ms | 400 | 1,000,000 | 1,000,000 | 0 | 0 |

Every run:

- reached but never exceeded its configured concurrency;
- attempted all 1,000,000 recipients exactly once;
- received Provider Acceptance for all 1,000,000 recipients;
- reported zero failed recipients;
- reported zero timed-out or failed requests; and
- completed without observable connection errors.

## Scaling Analysis

Throughput continued to improve at every concurrency step:

| Change | Throughput gain |
|---|---:|
| 25 → 50 | 98.9% |
| 50 → 100 | 87.9% |
| 100 → 200 | 94.8% |
| 200 → 400 | 81.4% |

No adjacent gain fell below the harness's 10% plateau threshold.

Average request time stayed between 220 ms and 249 ms. No adjacent concurrency
step crossed the defined material-rise threshold of 25%. The additional
request time above the configured 200 ms remained modest despite sustaining up
to 400 active requests.

Compared with the 100,000-recipient run, elapsed time at each concurrency grew
by approximately 8.2–10.0 times for ten times as many recipients. This is
consistent with the expected O(n) total-work model. The longer run achieved
somewhat higher throughput at high concurrency because fixed startup and
warm-up costs were amortized across more batches.

The default `maxInFlight=100` processed the million-recipient healthy path in
47.071 seconds at 21,244 recipients per second. This is close to, but slower
than, the idealized 40-second provider-only model because the measured path
also includes CSV parsing, batch construction, JSON serialization, local HTTP
work, response parsing, and accounting.

## Conclusion

The million-recipient healthy path did not reveal an architectural throughput
blocker:

- active requests remained bounded;
- all 20,000 batches received terminal outcomes;
- accounting was complete;
- no request or connection failures appeared;
- average request time remained stable; and
- total work scaled approximately linearly.

The result strengthens confidence that the architecture can sustain the target
volume under ideal local conditions. It does not remove the requirement to
complete correctness hardening and rerun the post-hardening benchmark.

## Reproduction

From PowerShell at the repository root:

```powershell
$env:PROVISIONAL_RECIPIENT_COUNT = "1000000"
npm run benchmark:provisional
Remove-Item Env:PROVISIONAL_RECIPIENT_COUNT
```

The environment override changes only the developer benchmark fixture size. It
does not add general-purpose options to the operator Campaign CLI. Omitting the
variable retains the default 100,000-recipient provisional sweep.
