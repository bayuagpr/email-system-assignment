# Campaign Benchmark

## Purpose

This benchmark validates that the current implementation correctly applies bounded high-throughput processing to one million recipients. It is part of the delivery evidence, not a speculative optimization exercise.

The benchmark measures the complete timed Campaign path while preserving the correctness boundary: all valid recipients are attempted, every provider response settles, failures remain accounted for, and buffered failure output flushes.

## Timed boundary

Exclude these setup and teardown activities:

- TypeScript compilation and type checking.
- Synthetic Recipient Set generation.
- Local mock startup.
- Failure-file creation and initialization.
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
- Failure-writer backpressure and final flush.

Stop the timer only after:

1. recipient input has ended;
2. every active provider request has settled; and
3. the failure writer has flushed and closed.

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
- any observable connection errors.

Use:

```text
measuredRecipientRate = attempted / (elapsedMs / 1000)
```

## Interpretation

The implementation is correct only if Campaign accounting remains correct at every tested concurrency. A shorter elapsed time does not compensate for skipped recipients, unflushed failure output, unbounded memory, or transport errors.

Select the lowest tested concurrency after which additional concurrency produces little meaningful throughput improvement or begins producing connection errors. This selection is manual and environment-specific.

Detailed latency percentiles, event-loop telemetry, automatic concurrency calibration, real-provider throttling analysis, and production quota tuning are deferred until a real provider or greater measured scale justifies them.

## Complexity check

For recipient count `n`, batch size `B`, concurrency `C`, and average provider latency `L`:

```text
idealProviderTime = nL / (B × C)
totalLocalWork = O(n)
activeMemory = O(B × C + fixed stream buffers)
```

The base case processes one recipient with constant local work. Each additional recipient adds constant parsing, validation, Personalization, and accounting work; each group of `B` adds one bounded provider request. Once `C` requests are active, upstream production waits. Increasing `n` therefore grows total work linearly without growing active memory.
