# Post-Hardening Million-Recipient Benchmark

## Result

The post-hardening local acceptance benchmark passed on 2026-07-28.

Every measured run:

- attempted exactly 1,000,000 recipients;
- received Provider Acceptance for exactly 1,000,000 recipients;
- recorded zero failed recipients and zero request failures;
- respected its configured maximum active requests; and
- completed without retries.

This is final acceptance for the local dry-run assignment. It is not evidence
of AWS SES capacity, internet-path performance, inbox delivery, or production
provider quotas.

## Environment

| Item | Value |
|---|---|
| Node.js | v22.22.0 |
| Operating system | Windows 10.0.26200 x64 |
| CPU | AMD Ryzen 5 4600H with Radeon Graphics |
| Logical cores | 12 |
| Total memory | 16,505,966,592 bytes (16.51 GB) |

The sender and loopback mock ran in the same Node.js process. The benchmark
disabled the mock's integration-test batch history so test observability could
not retain all recipients and contaminate the memory measurement.

## Configuration and Method

The harness generated one temporary CSV containing 1,000,000 unique,
fully-named `@maildrop.cc` recipients. The file was outside the repository and
was deleted after the harness completed.

Fixed-latency configuration:

```text
recipientCount = 1,000,000
batchSize = 50
mockLatencyMs = 200
requestTimeoutMs = 30,000
failureRate = 0
maxInFlight = 25, 50, 100, 200, 400
```

Each concurrency had one unreported warm-up followed by three measured runs.
The comparison value is the median; the best run is retained separately.

The timer started immediately before `runCampaign` consumed the CSV. It
included strict parsing, validation, Personalization, batching, concurrency
waiting, loopback HTTP serialization, mock latency, response handling, and
complete Campaign accounting. Compilation, fixture generation, mock startup,
provider/mock shutdown, and temporary-file deletion were excluded.

Resource sampling occurred every 25 ms around `runCampaign`. It therefore
includes provider-adapter close immediately after the Campaign timer stopped,
but still excludes mock startup and shutdown. CPU values are process CPU time,
not host utilization.

## Fixed 200 ms Results

All counts were `attempted=accepted=1,000,000`, `failed=0`.

| Max in flight | Median elapsed | Best elapsed | Median recipients/s | Best recipients/s | Peak RSS | Peak heap | Peak active | Request failures |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 25 | 176,594 ms | 176,592 ms | 5,663 | 5,663 | 135.8 MB | 36.3 MB | 25 | 0 |
| 50 | 90,222 ms | 90,134 ms | 11,084 | 11,095 | 136.2 MB | 39.8 MB | 50 | 0 |
| 100 | 47,483 ms | 47,341 ms | 21,060 | 21,123 | 146.4 MB | 50.9 MB | 100 | 0 |
| 200 | 24,743 ms | 24,683 ms | 40,415 | 40,514 | 213.4 MB | 111.2 MB | 200 | 0 |
| 400 | 13,807 ms | 13,760 ms | 72,427 | 72,674 | 279.9 MB | 169.5 MB | 400 | 0 |

MB values use one million bytes.

Median resource and scheduler telemetry:

| Max in flight | Avg request | CPU user | CPU system | Event-loop mean | Event-loop p99 | Event-loop max |
|---:|---:|---:|---:|---:|---:|---:|
| 25 | 220.56 ms | 10,594 ms | 1,782 ms | 31.12 ms | 33.06 ms | 35.91 ms |
| 50 | 224.73 ms | 10,297 ms | 1,609 ms | 30.05 ms | 34.83 ms | 42.04 ms |
| 100 | 233.56 ms | 11,469 ms | 1,766 ms | 29.43 ms | 36.31 ms | 42.37 ms |
| 200 | 241.02 ms | 12,469 ms | 1,610 ms | 29.34 ms | 42.37 ms | 47.45 ms |
| 400 | 252.70 ms | 16,079 ms | 1,704 ms | 32.05 ms | 47.32 ms | 55.15 ms |

## Comparison With Provisional Baselines

The pre-hardening million-recipient result was a single provisional run per
concurrency. The post-hardening column uses the three-run median.

| Max in flight | Provisional 1M elapsed | Final median elapsed | Elapsed change | Provisional 1M recipients/s | Final median recipients/s | Throughput change |
|---:|---:|---:|---:|---:|---:|---:|
| 25 | 175,975 ms | 176,594 ms | +0.35% | 5,683 | 5,663 | -0.35% |
| 50 | 88,464 ms | 90,222 ms | +1.99% | 11,304 | 11,084 | -1.95% |
| 100 | 47,071 ms | 47,483 ms | +0.88% | 21,244 | 21,060 | -0.87% |
| 200 | 24,160 ms | 24,743 ms | +2.41% | 41,391 | 40,415 | -2.36% |
| 400 | 13,322 ms | 13,807 ms | +3.64% | 75,064 | 72,427 | -3.51% |

The final medians remain close to the provisional million-recipient results
despite adding strict CSV handling, validation, Personalization, complete
accounting, fatal-input coordination, and resilient cleanup.

Compared with the provisional 100,000-recipient throughput values, the final
million-recipient medians changed by approximately +0.05%, +1.82%, +0.23%,
+4.10%, and +18.02% at concurrency 25 through 400. The larger input sustains
the highest concurrency longer, so the 100,000-row checkpoint understates
steady-state throughput at 400.

## Deterministic Slow Tail

The separate scheduler scenario used concurrency 100, 200 ms for 95% of mock
requests, and 1,000 ms for every twentieth request. The pattern is
deterministic and only exercises out-of-order completion and slot reuse; it
does not model a named provider.

| Median elapsed | Best elapsed | Median recipients/s | Peak RSS | Peak heap | Peak active | Failures |
|---:|---:|---:|---:|---:|---:|---:|
| 54,896 ms | 54,888 ms | 18,216 | 270.6 MB | 49.8 MB | 100 | 0 |

Median average request latency was 268.60 ms. Median process CPU was 12,812 ms
user and 1,625 ms system. Median event-loop delay was 29.20 ms mean, 35.88 ms
p99, and 44.01 ms maximum.

The slow tail reduced median throughput by about 13.5% versus the fixed 200 ms
concurrency-100 run, but unrelated batches continued completing and every
recipient remained accounted for.

The slow-tail RSS reflects a same-process run executed after the
concurrency-400 sweep; Node retained previously allocated heap pages. Its peak
heap used was only 49.8 MB, which is the more useful active-JavaScript-state
comparison for this scenario.

## Concurrency Decision

No tested level showed a throughput plateau, sharp average-request-latency
rise, connection error, or accounting failure. Therefore the benchmark does
not reject concurrency 400 on this machine.

Concurrency 400 delivered the highest throughput, but its 279.9 MB peak RSS
and 169.5 MB peak heap are materially higher than concurrency 100. The operator
default remains 100: it is a more conservative local resource point and this
loopback result is not authority to configure a real provider at 400.

The resource increase follows bounded active work: peak active requests always
equaled the configured limit and memory increased with concurrency, not with
the one-million-row input length. During the corrected concurrency-25 warm-up,
working set remained near 132–136 MB rather than growing with processed rows.

## Exact Commands

Routine verification, which does not run the million-recipient benchmark:

```powershell
npm install
npm run typecheck
npm run build
npm test
```

Small operator-CLI smoke:

```powershell
node --input-type=module -e "import { generateRecipients } from './dist/src/generator/generate-recipients.js'; await generateRecipients({ count: 1000, outputPath: 'recipients-smoke.csv' })"
npm run campaign -- --input recipients-smoke.csv --template promotion-2026 --provider-latency-ms 0
```

Final benchmark with raw output retained in ignored logs:

```powershell
New-Item -ItemType Directory -Path logs -Force | Out-Null
npm run build
node dist/src/benchmark/final.js `
  2> logs/final-million-benchmark.stderr.log |
  Tee-Object -FilePath logs/final-million-benchmark.jsonl
```

For a small harness check without changing the final defaults:

```powershell
$env:FINAL_BENCHMARK_RECIPIENT_COUNT = "1000"
$env:FINAL_BENCHMARK_REPETITIONS = "1"
$env:FINAL_BENCHMARK_CONCURRENCIES = "25"
npm run benchmark:final
```

Clear those environment variables before a final run.

Generated `@maildrop.cc` recipients are synthetic and authorized only for the
bundled loopback mock. They must never be submitted to a real email provider.

## Limitations

- The provider is an in-process loopback mock, not AWS SES or another external
  provider.
- There is no TLS, internet latency, provider throttling, quota enforcement,
  authentication, or remote queue behavior.
- Provider Acceptance means the mock acknowledged queueing; it does not mean
  inbox delivery.
- The fixed and slow-tail latency distributions are configured test inputs,
  not measurements of production behavior.
- RSS includes the sender, HTTP client, and loopback mock in one Node process.
- The benchmark confirms bounded local memory and concurrency, connection
  reuse, complete aggregate accounting, cleanup, and no retries for this local
  dry-run boundary only.
