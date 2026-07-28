# Campaign Benchmark

## Purpose

This benchmark validates that the current implementation correctly applies bounded high-throughput processing to one million recipients. It is part of the delivery evidence, not a speculative optimization exercise.

The benchmark measures the complete timed Campaign path while preserving the correctness boundary: all valid recipients are attempted, every provider response settles, and all outcomes are accounted for.

The recorded 2026-07-28 post-hardening acceptance results, environment,
resource telemetry, provisional comparisons, and exact commands are in
[Post-Hardening Million-Recipient Benchmark](../../final-million-recipient-benchmark.md).

## Timed boundary

Exclude these setup and teardown activities:

- TypeScript compilation and type checking.
- Synthetic Recipient Set generation.
- Local mock startup.
- Local mock shutdown.

Start the timer immediately before the first CSV read.

Include:

- CSV reading and parsing.
- Record-limit checks and email validation.
- Missing-name fallback and Personalization.
- Batch construction.
- Concurrency waiting and provider submission.
- HTTP serialization, provider latency, and response handling.
- Campaign outcome accounting.
- Constant-space Campaign outcome accounting.

Stop the timer only after:

1. recipient input has ended; and
2. every active provider request has settled.

## Default benchmark

Use:

```text
recipientCount = 1,000,000
batchSize = 50
maxInFlight = 100
providerLatencyMs = 200
failureRate = 0
```

The idealized provider-bound result is:

```text
requestCount = 1,000,000 / 50 = 20,000
requestRate = 100 / 0.2 = 500 requests/second
recipientRate = 500 × 50 = 25,000 recipients/second
idealDuration = 1,000,000 / 25,000 = 40 seconds
```

Forty seconds is a theoretical lower bound under these assumptions, not a pass/fail threshold.

## Manual concurrency experiment

Run the same Recipient Set at:

```text
maxInFlight = 25, 50, 100, 200, 400
```

Hold these variables constant:

- input file;
- batch size;
- mock latency;
- failure rate;
- request timeout;
- machine and runtime environment.

The idealized capacity table at 50 recipients per batch and 200 ms latency is:

| Maximum in flight | Ideal requests/second | Ideal recipients/second | Ideal duration |
|---:|---:|---:|---:|
| 25 | 125 | 6,250 | 160 seconds |
| 50 | 250 | 12,500 | 80 seconds |
| 100 | 500 | 25,000 | 40 seconds |
| 200 | 1,000 | 50,000 | 20 seconds |
| 400 | 2,000 | 100,000 | 10 seconds |

For each run, record:

- elapsed milliseconds;
- derived recipients per second;
- attempted, accepted, and failed counts;
- peak RSS and heap usage;
- process user and system CPU time;
- event-loop delay;
- peak active provider requests; and
- any observable connection errors.

Use:

```text
measuredRecipientRate = attempted / (elapsedMs / 1000)
```

Record the Node.js version, operating system, CPU model, logical core count, and available memory with the result. Run each measured configuration at least three times after one untimed warm-up. Report the median as the comparison value and retain the best observed run to show attainable local throughput.

The 100,000-recipient provisional run is a cheap architectural checkpoint. The provisional 1,000,000-recipient run verifies the same healthy path at target scale. The post-hardening 1,000,000-recipient run repeats that workload after strict input, accounting, timeout, draining, cleanup, and CLI behavior exist. Compare post-hardening results with both provisional baselines; do not merge them into one claim.

In addition to the fixed 200 ms healthy baseline, run one deterministic latency-variation scenario with most responses near the baseline and a repeatable slow tail. This exercises out-of-order completion and concurrency-slot behavior. It is not a simulation of a particular provider.

## Interpretation

The implementation is correct only if Campaign accounting remains correct at every tested concurrency. A shorter elapsed time does not compensate for skipped recipients, unbounded memory, saturated event-loop behavior, or transport errors.

Select the lowest tested concurrency after which additional concurrency produces little meaningful throughput improvement or begins producing connection errors. This selection is manual and environment-specific.

Benchmark-only resource telemetry and deterministic latency variation are required because they reveal whether local throughput is purchased with unsafe resource pressure. Automatic concurrency calibration, real-provider throttling analysis, TLS and internet-path characterization, delivery behavior, and production quota tuning remain deferred until a real provider exists.

## Complexity check

For recipient count `n`, batch size `B`, concurrency `C`, and average provider latency `L`:

```text
idealProviderTime = nL / (B × C)
totalLocalWork = O(n)
activeMemory = O(B × C + fixed stream buffers)
```

The base case processes one recipient with constant local work. Each additional recipient adds constant parsing, validation, Personalization, and accounting work; each group of `B` adds one bounded provider request. Once `C` requests are active, upstream production waits. Increasing `n` therefore grows total work linearly without growing active memory.
