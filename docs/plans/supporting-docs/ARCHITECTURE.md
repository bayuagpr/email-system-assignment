# Architecture

> Scope update (2026-07-28): the Failure Writer and failed-recipient file shown in legacy detail below are deferred to `OPTIMIZATIONS.md`. The current architecture sends preparation and provider outcomes directly to the Campaign Accumulator, retains O(1) aggregate accounting, and completes after input ends and admitted provider work settles.

## Why

The system must process a Recipient Set of 1,000,000 customers while keeping working memory independent of total recipient count. It must overlap input processing with provider submission, preserve complete outcome accounting, continue after isolated failures, and exercise a realistic HTTP boundary without requiring real-provider credentials.

These forces call for a streaming modular monolith with explicit flow control. They do not justify a database, durable queue, distributed workers, browser client, or internal server API. Those components would add deployment and recovery concerns without satisfying an in-scope requirement.

The primary architecture depicts an external email provider because that is the expected operational topology. The bundled local HTTP mock is a development-time substitute at the same adapter boundary, not the center of the design and not a claim about production provider behavior.

## How

### Deployment decision

The campaign sender is one local Node.js CLI process. A modular monolith was selected over microservices or distributed workers because only one operator, one Campaign, and one machine are in scope. The internal modules have explicit responsibilities, but they share a process and lifecycle.

The external email provider is a separate failure domain. A provider adapter isolates its stored-template request shape, credentials, errors, and response mapping from the campaign pipeline. The local mock replaces the external provider during development through the same HTTP-facing boundary.

This decision should be revisited if multiple simultaneous Campaigns, durable recovery, horizontal scaling, or independent deployment of workers becomes necessary.

### Computation placement

The CLI performs CSV parsing, record-size enforcement, minimal email validation, missing-name fallback, batching, failure classification, and aggregate counting. These operations require one constant amount of work per recipient and need no global view of the Recipient Set.

The provider receives prepared batches and owns only Provider Acceptance. Sorting, runtime deduplication, consent filtering, and eligibility filtering are absent because the input contract says the Recipient Set is trusted, unique, and fixed.

For `n` recipients and batch size `B`, local processing takes Θ(n) total work and produces Θ(n/B) provider requests. The base case prepares one recipient in constant time. Adding one recipient adds constant parsing, validation, and Personalization work; every `B` additions create one extra constant-shaped request. Therefore the total-work bound remains linear.

Moving preparation to the provider would enlarge the external contract and weaken local failure classification without reducing the necessary Θ(n) work. Retaining recipients for global computation would violate the bounded-memory requirement.

### Flow-control decision

The system uses one pull-driven asynchronous pipeline. The Concurrency Gate admits at most `C` provider requests, each containing at most `B` recipients. When all slots are occupied, downstream pressure pauses further batch admission and eventually pauses CSV consumption. Failure Writer backpressure participates in the same flow.

Working memory is O(B × C + fixed stream buffers). For the smallest input, at most one partial batch is retained. Adding recipients fills existing bounded batches; after `C` requests are active, further input waits for a slot. Thus increasing `n` cannot increase active recipient state beyond the configured bound.

Creating one promise per recipient or all Θ(n/B) batch promises up front was rejected because it would make retained scheduling state grow with the Recipient Set.

The default concurrency is not an architectural ceiling. Ideal provider-pipeline time is approximately:

```text
Tprovider = nL / (B × C)
```

For 1,000,000 recipients, `B=50`, and `L=0.2 seconds`, concurrency values of 100, 134, 200, and 400 produce idealized durations of approximately 40, 30, 20, and 10 seconds. At `C=400`, the pipeline retains approximately 20,000 active recipient records, still O(B × C) and independent of total recipient count.

Actual duration is bounded below by the slowest pipeline capacity:

```text
Tactual ≥ max(Tprovider, Tparse, Tprepare, Tserialize/network)
```

Concurrency should therefore increase only through measurement. Select the lowest value before throughput plateaus or latency, connection errors, or provider throttling materially worsen.

### Failure and shutdown decision

Isolated validation and provider failures become recorded Campaign outcomes. They do not throw through and cancel unrelated work.

A fatal structural CSV error stops new scheduling because subsequent row boundaries are no longer trustworthy. Already-active provider requests settle, failure output flushes, aggregate state becomes a Campaign Result, the local mock shuts down when present, and the CLI exits nonzero. Unexpected infrastructure failures use the same best-effort drain path.

This preserves known outcomes without claiming durable recovery or exactly-once delivery.

## What

### Primary topology

```mermaid
flowchart LR
    CSV[Recipient CSV] --> Source[Recipient Source]
    Source --> Prepare[Recipient Preparation]
    Prepare --> Batcher[Batcher]
    Batcher --> Gate[Concurrency Gate]
    Gate --> Adapter[Provider Adapter]
    Adapter --> Pool[HTTP Pool]
    Pool --> Provider[External Email Provider]
    Provider --> Pool
    Pool --> Accumulator[Campaign Accumulator]
    Pool --> FailureWriter[Failure Writer]
    Prepare --> FailureWriter
    Prepare --> Accumulator
    FailureWriter --> FailureFile[(Failed-recipient file)]
    Accumulator --> CLI[Campaign CLI]
    FailureWriter --> CLI
    CLI --> Result[Campaign Result and exit status]
```

### Local dry-run substitution

```mermaid
flowchart LR
    Pipeline[Campaign pipeline] --> Adapter[Provider Adapter]
    Adapter --> Pool[HTTP Pool]
    Pool --> Choice{Runtime target}
    Choice --> Production[External Email Provider]
    Choice --> Local[Bundled Local Mock Provider]
```

Only the final dependency changes. The local mock exercises HTTP serialization, connection reuse, timeouts, response consumption, and response mapping, but it does not reproduce production credentials, internet latency, TLS conditions, quotas, throttling, or internal provider queues.

### Component responsibilities and traceability

| Component | Responsibility | Requirements owned |
|---|---|---|
| Campaign CLI | Parse configuration, coordinate lifecycle, print the Campaign Result, and set exit status | Deterministic lifecycle, final result, complete or partial-success exit behavior |
| Recipient Source | Stream CSV records and enforce record and field limits | Bounded input, bounded memory, fatal structural-error boundary |
| Recipient Preparation | Validate email and resolve name Personalization | Minimal validation, isolated invalid rows, canonical fallback |
| Batcher | Form fixed-size batches while preserving within-batch order | Provider batching, final partial batch, ordered response mapping |
| Concurrency Gate | Bound active requests and wait for their settlement | Bounded concurrency, overlapping work, safe draining |
| Provider Adapter | Expose provider-independent stored-template batches and translate provider-specific HTTP | Provider independence, stored Campaign Template boundary |
| HTTP Pool | Reuse bounded connections, enforce request timeouts, and consume response bodies | Connection reuse, finite completion, correct pool operation |
| Failure Writer | Append failed addresses asynchronously while honoring backpressure | Complete failure preservation, bounded memory, flush-before-result |
| Campaign Accumulator | Maintain attempted, accepted, failed, and elapsed-time state | Complete accounting and Campaign Result |
| External Email Provider | Return production Provider Acceptance or failure | Real success boundary and external failure domain |
| Local Mock Provider | Simulate template recognition, latency, acceptance, and failure over HTTP | Credential-free integration testing and local benchmarking |
| Synthetic Generator | Stream unique synthetic recipients to CSV | Reproducible large input without O(n) generator memory |

### Data flow

1. The Campaign CLI initializes configuration, result state, the Failure Writer, and the selected provider target.
2. Recipient Source pulls bounded CSV records.
3. Recipient Preparation validates each record and resolves Personalization.
4. Invalid recipients flow to Failure Writer and Campaign Accumulator; valid recipients flow to Batcher.
5. Batcher emits an ordered full or final partial batch.
6. Concurrency Gate waits for capacity before admitting the batch.
7. Provider Adapter and HTTP Pool submit the batch to the external provider or local substitute.
8. Provider responses flow to Campaign Accumulator; failed outcomes also flow to Failure Writer.
9. Downstream capacity and file backpressure propagate toward Recipient Source.
10. After input and active work settle, Failure Writer flushes and Campaign CLI emits the Campaign Result and exit status.

### Components intentionally absent

- No database: historical state and resumability are out of scope.
- No durable queue or distributed workers: one local Campaign and one process are sufficient.
- No cache: the pipeline does not repeat expensive reads or compute reusable results.
- No web client, API server, or authentication: one technical operator uses the CLI.
- No global recipient store: sorting, deduplication, and eligibility filtering are upstream responsibilities.
