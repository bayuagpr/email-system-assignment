# Optimizations

## Why

The focused design includes the mechanisms required to prove correct bounded high-throughput behavior for the original assignment: streaming input, bounded concurrency, connection reuse, response consumption, finite timeouts, deterministic draining, constant-space accounting, and a controlled benchmark. Those are baseline requirements and architecture, not optional optimizations.

This document is reserved for later changes whose value depends on evidence unavailable from the local mock. The relevant triggers are real-provider behavior, materially longer Campaigns, measured single-process saturation, failure volumes that exceed local storage, multiple simultaneous Campaigns, or stricter recovery and availability requirements.

Keeping these changes deferred preserves proportionality. It avoids adding durable infrastructure, adaptive control, distributed coordination, or provider redundancy before the product has a requirement for them.

## How

### Evidence classification

The following numbers are derived from the configured model, not production measurements:

```text
recipientCount = 1,000,000
batchSize = 50
requestCount = 20,000
assumedLatency = 200 ms
```

| Concurrency | Derived ideal request rate | Derived ideal recipient rate | Derived ideal duration |
|---:|---:|---:|---:|
| 100 | 500 requests/second | 25,000 recipients/second | 40 seconds |
| 200 | 1,000 requests/second | 50,000 recipients/second | 20 seconds |
| 400 | 2,000 requests/second | 100,000 recipients/second | 10 seconds |

Confidence:

- **Derived:** request counts and ideal rates follow directly from the configured batch size, concurrency, and latency.
- **Simulation assumption:** latency remains 200 ms and failure rate remains zero.
- **Hypothetical, unverified:** a real provider accepts these rates without throttling.
- **Unknown until measured:** local CSV, validation, serialization, HTTP-pool, network, and mock-server ceilings.

Production optimization decisions must use measurements from the real dependency rather than treating simulation assumptions as evidence.

### Real-provider capacity control

**Trigger:** A real provider adapter exposes actual quotas, throttle responses, latency distribution, SDK behavior, and achieved Provider Acceptance rate.

**Options considered:**

1. Retain manually selected fixed concurrency.
2. Add quota-aware token-bucket rate limiting.
3. Add adaptive concurrency based on throttling and latency signals.

**Decision:** Start with fixed concurrency and measure. Add rate limiting when a documented quota constrains requests or recipients per second. Add adaptive control only when capacity varies enough that a fixed value causes material under-utilization or throttling.

**Consequences:** Fixed concurrency is easiest to understand and reproduce but cannot react to changing provider capacity. A token bucket adds predictable quota compliance. Adaptive control can improve utilization but adds feedback-loop instability, telemetry requirements, and harder failure analysis.

The provider adapter owns these mechanisms. The streaming pipeline and `submitBatch` contract remain unchanged.

For fixed batch size `B`, concurrency `C`, and average latency `L`, the provider-bound ideal rate is `BC/L`. Raising `C` improves the bound only until another capacity limit dominates. Total Campaign work remains O(n); active memory rises from O(B × C) to O(B × C′) when concurrency changes from `C` to `C′`.

### Durable recovery, retry, and idempotency

**Trigger:** The business requires recovery after process loss, or retries after rejected and uncertain batch attempts.

**Options considered:**

1. Retain the current attempt-once, no-resume behavior.
2. Add provider idempotency plus bounded retries.
3. Add durable batch checkpoints.
4. Add a durable queue and worker lifecycle.

**Decision:** Defer all durable recovery. Introduce retry only with provider idempotency or an explicitly accepted duplicate-delivery policy. Add checkpoints before a durable queue unless multiple workers or simultaneous Campaigns require queue ownership.

**Consequences:** The current design is simple and fast but loses progress after process or machine failure. Retrying a timeout without idempotency may deliver duplicates because the remote outcome is unknown. Checkpointing introduces durable Campaign, batch, and outcome identities. A queue further introduces delivery semantics, replay, poison-message handling, and reconciliation.

Without recovery, working state is O(B × C). Durable checkpointing adds O(n/B) persistent batch state or O(n) per-recipient outcome state, depending on recovery granularity. This storage growth is acceptable only when the recovery requirement justifies it.

### Measured local scale-out

**Trigger:** Benchmarks show the Node.js process cannot parse, prepare, serialize, or submit recipients fast enough to saturate an otherwise capable provider.

**Options considered:**

1. Optimize the measured hot path inside one process.
2. Move CPU-heavy parsing or preparation to worker threads.
3. Partition input across `p` processes.
4. Introduce distributed workers.

**Decision:** Optimize the measured single-process bottleneck first. Add worker threads only for demonstrated CPU work that benefits after message-transfer overhead. Add processes or distributed workers only when one process remains the limiting resource.

**Consequences:** Parallelism may reduce CPU-bound wall time toward O(n/p), but total work remains O(n), active memory grows toward O(p × B × C), and aggregation becomes more complex. Partitioning also creates new requirements for unique ownership, duplicate prevention, shutdown coordination, and Campaign Result reconciliation.

The base case performs constant work for one recipient. Adding one recipient adds constant local work. Partitioning distributes those additions across `p` workers but does not remove them; therefore the total-work bound remains linear.

### Detailed failed-recipient export

**Trigger:** An operator or downstream recovery workflow needs the identities of failed recipients rather than aggregate failed counts alone.

**Options considered:**

1. Add one backpressured local file.
2. Partition output across bounded local files.
3. Stream failures to object storage.
4. Emit durable failure events.

**Decision:** Defer failed-address export. The original problem asks for a fast dry-run Campaign and complete counts, not a retry artifact. If identity export becomes a requirement, begin with one truncated-at-start, backpressured local file and preserve every failed address rather than dropping records.

**Consequences:** The focused Campaign Result remains O(1) and the hot path has no secondary disk pipeline. Adding a local failure artifact introduces O(f) external space for `f` failures, bounded writer buffers, truncation and flush semantics, write-error handling, and a new outage-path bottleneck. Partitioning or external storage adds credentials, lifecycle management, partial-upload recovery, retention policy, and cost.

### Production observability

**Trigger:** A real provider adapter is introduced.

**Decision:** Measure request rate, recipient acceptance rate, throttle rate, timeout rate, response-code distribution, connection-pool saturation, and request-latency percentiles outside the minimal Campaign Result.

**Consequences:** These signals provide the evidence required for rate limiting and concurrency decisions. They also add instrumentation and operational cost, so they remain absent from the focused mock demonstration.

The Campaign Result stays constant-size O(1). Telemetry volume grows with aggregation interval rather than recipient count when metrics are aggregated; per-recipient telemetry is rejected because it adds O(n) event volume to the hot path.

### Optional provider redundancy

**Trigger:** A defined availability requirement cannot tolerate one provider as a single point of failure.

**Options considered:**

1. Retain one provider.
2. Manually switch adapters between Campaigns.
3. Automatically fail over batches between providers.

**Decision:** Retain one provider until an availability requirement justifies failover. Prefer manual adapter replacement before automatic per-batch failover.

**Consequences:** Automatic failover requires Campaign Template portability, credentials for multiple providers, quota coordination, response normalization, sender-reputation management, and duplicate-risk reconciliation for uncertain outcomes. The adapter boundary lowers replacement cost, but it does not make provider semantics identical.

## What

### Deferred optimization plan

| Optimization | Evidence trigger | Expected effect | Added cost |
|---|---|---|---|
| Quota-aware rate limiter | Real documented quota or observed throttling | Prevent avoidable provider rejection | Rate-state management and provider-specific configuration |
| Adaptive concurrency | Material capacity variation under real-provider measurements | Improve utilization while limiting overload | Feedback control, telemetry, and tuning risk |
| Provider SDK or HTTP/2 transport | Measured adapter/transport bottleneck or provider requirement | Improve connection utilization or compatibility | Provider coupling and migration cost |
| Idempotent retry | Retry requirement plus provider idempotency | Recover transient rejected attempts | Duplicate policy, attempt state, and backoff |
| Durable checkpoints | Campaign interruption risk exceeds accepted loss | Resume without restarting all work | O(n/B) or O(n) durable state and reconciliation |
| Durable queue/workers | Multiple Campaigns, horizontal execution, or independent recovery | Distribute and recover work | Delivery semantics, worker ownership, and operations |
| Worker threads/processes | Measured local CPU saturation | Increase local preparation capacity | O(p × B × C) active memory and coordination |
| Backpressured failed-address file | Operator or recovery workflow requires failed identities | Produce a retry/inspection artifact | Secondary I/O pipeline, flush/error semantics, O(f) external space |
| External failure storage | Local disk capacity or throughput exceeded | Scale failure retention | Credentials, upload recovery, retention, and cost |
| Production metrics | Real-provider adapter | Supply tuning and incident evidence | Instrumentation and operational overhead |
| Provider failover | Explicit multi-provider availability target | Reduce dependency outage exposure | Portability, reconciliation, duplicate risk, and reputation complexity |

### Failure domains

| Failure domain | Current behavior | Current limitation | Later mitigation trigger |
|---|---|---|---|
| Invalid recipient row | Record and continue | No network validation | Upstream eligibility contract changes |
| Fatal CSV corruption/read error | Stop scheduling and drain active work | No resume point | Durable recovery requirement |
| Provider non-2xx/malformed response | Fail affected batch and continue | No retry | Idempotent retry requirement |
| Provider timeout | Fail batch locally and count recipients | Remote outcome may be unknown; identities are not exported | Provider idempotency, reconciliation, or failed-address export requirement |
| Provider throttling/outage | Fail affected work; external single point of failure | Throughput or Campaign success degrades | Real-provider rate evidence or availability target |
| Detailed failure identity needed | Aggregate count only | No retry-ready address artifact | Operator or recovery workflow requires failed identities |
| Process or machine loss | Campaign stops | No resumability | Accepted interruption risk is exceeded |
| Local mock crash | Transport failures and nonzero completion | Benchmark run fails | Fix mock; no production redundancy needed |

### Revisit sequence

1. Integrate the real provider behind the existing adapter.
2. Measure quotas, throttling, latency, connection behavior, and achieved acceptance rate.
3. Tune fixed concurrency and add quota-aware limiting if required.
4. Add production metrics only to answer demonstrated capacity or reliability questions.
5. Introduce idempotency and checkpoints when recovery becomes a product requirement.
6. Scale beyond one process only after local CPU or event-loop saturation is measured.
7. Add external failure storage or provider redundancy only when their explicit capacity or availability triggers are met.
