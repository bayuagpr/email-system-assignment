# Data Model

> Scope update (2026-07-28): detailed failed-recipient persistence and `CampaignResult.failurePath` described in legacy detail below are deferred to `OPTIMIZATIONS.md`. The current `CampaignResult` is `{ attempted, accepted, failed, elapsedMs }`, with no retained per-recipient failure records.

## Why

The Campaign sender is a bounded streaming pipeline, not a persistent campaign-management system. Its data model therefore needs only the shapes that enter the process, cross component boundaries, cross the provider boundary, or produce required accounting and output.

The model must support streaming CSV input, name Personalization, ordered provider-result mapping, batch-level timeout handling, constant-space aggregate counting, the minimal Campaign Result, mock-provider controls, and synthetic-recipient generation. It must not introduce database records, durable jobs, retry state, provider history, or other structures excluded by the PRD.

## How

### Proportionality

Only necessary data is modeled. Implementation control flow such as an active-request collection is not a domain entity. The Campaign Template identifier remains a string field. A failed-address record remains one string in a plain-text file. Runtime provider selection is absent because the current deliverable always starts the bundled local mock; the future real-provider integration remains an architectural seam.

### Internal and provider shapes

`RecipientInput` represents exactly what the CSV source supplies. `PreparedRecipient` contains exactly what the provider contract needs: email and resolved name. No row metadata, fallback flag, or internal identifier leaks across the adapter boundary.

Missing-name fallback usage increments `CampaignAccumulatorState.usedNameFallback` during preparation. The prepared recipient does not retain a duplicate boolean after that count is updated.

`ProviderBatchResult` relies on ordered position to map completed outcomes to submitted recipients. Repeating email addresses in the response model was rejected because it adds payload and creates another consistency condition.

A timeout is represented once at batch level as `status: "timed-out"`. It is not a per-recipient `uncertain` status. Every submitted recipient in that batch is counted and recorded as failed locally. The operational documentation must still acknowledge that the remote provider outcome may be unknown after a client timeout.

### Storage decisions

There is no database, cache, or durable queue.

- Recipient input is persisted upstream as a local CSV file and streamed into memory.
- Failed email strings are appended incrementally to a local plain-text file.
- Configuration, prepared recipients, batches, provider results, counters, and the final result are ephemeral process values.
- The Campaign Result is printed rather than persisted by the sender.

### Complexity

For batch size `B`, concurrency `C`, recipient count `n`, and failed-recipient count `f`:

- Constructing one `RecipientInput` and one `PreparedRecipient` takes O(1) time and O(1) space.
- Adding one recipient to a bounded batch takes amortized O(1).
- Constructing and mapping one full batch takes O(B) time and O(B) space.
- Updating Campaign accumulator fields takes O(1) time per outcome and O(1) retained space.
- Constructing the final Campaign Result takes O(1).
- Writing failures takes O(f) total work and O(f) external file space.
- The complete Campaign takes O(n) work and O(B × C + fixed buffers) active memory.

The base case processes one recipient with constant local state. Adding one recipient adds constant preparation and counter work; every `B` recipients add one bounded batch operation. Once `C` batches are active, upstream reading pauses rather than retaining another batch. Consequently, total work remains linear in `n`, while active memory remains independent of `n`.

## What

### Entity catalog

| Entity | Owner | Origin and persistence | Fields |
|---|---|---|---|
| `CampaignConfig` | Campaign CLI | Client-only, ephemeral; derived from CLI arguments | `inputPath: string`; `templateId: string`; `batchSize: number`; `maxInFlight: number`; `requestTimeoutMs: number`; `providerLatencyMs: number`; `failureRate: number` |
| `RecipientInput` | Recipient Source | Local-file-originated persisted input; one record is ephemeral after reading | `email: string`; `name?: string` |
| `PreparedRecipient` | Recipient Preparation | Client-only, ephemeral, to be submitted externally | `email: string`; `resolvedName: string` |
| `ProviderBatch` | Batcher | Client-only, ephemeral, to be submitted externally | `templateId: string`; `recipients: PreparedRecipient[]` in input order |
| `ProviderBatchResult` | Provider Adapter | Server-originated, ephemeral | `{ status: "completed"; outcomes: ("accepted" \| "failed")[] }` or `{ status: "timed-out" }` |
| `CampaignAccumulatorState` | Campaign Accumulator | Client-only, derived, ephemeral | `attempted: number`; `accepted: number`; `failed: number`; `usedNameFallback: number` |
| `CampaignResult` | Campaign CLI | Client-only, derived, ephemeral; printed on completion | `attempted: number`; `accepted: number`; `failed: number`; `elapsedMs: number`; `failurePath: string` |
| `GeneratorConfig` | Synthetic Generator | Client-only, ephemeral; derived from CLI arguments | `count: number`; `outputPath: string` |

### Non-entity storage artifact

The Failure Writer owns an append-only plain-text file. Each record is exactly one failed email string followed by a newline. It is intentionally not modeled as a `FailureRecord` object because no additional field is required by the Campaign Result or retry behavior.

### Entity flow

```text
CampaignConfig
      │
      ▼
RecipientInput
      │ validate + resolve name
      ▼
PreparedRecipient
      │ group by configured batch size
      ▼
ProviderBatch
      │ submit through adapter
      ▼
ProviderBatchResult
      │ map ordered outcomes or whole-batch timeout
      ▼
CampaignAccumulatorState ──► CampaignResult
      │
      └── failed email strings ──► failed-recipient file
```

`GeneratorConfig` belongs to the independent synthetic-generator path:

```text
GeneratorConfig ──► streamed CSV records ──► recipient CSV file
```

### Explicitly absent data

- No Campaign database entity.
- No customer or recipient table.
- No standalone Campaign Template entity.
- No active-batch domain entity.
- No per-recipient timeout uncertainty field.
- No retry, checkpoint, resume, or idempotency state.
- No provider-response history or speculative provider metadata.
- No duplicated email field in ordered provider outcomes.
- No runtime real-provider selection configuration.
