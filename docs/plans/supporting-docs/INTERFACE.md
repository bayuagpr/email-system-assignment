# Interfaces

> Scope update (2026-07-28): detailed failed-recipient export and the `FailureWriter` contract described in legacy sections below are deferred to `OPTIMIZATIONS.md`. Tickets 06–09 implement only constant-space attempted/accepted/failed accounting. `CampaignResult` therefore contains `attempted`, `accepted`, `failed`, and `elapsedMs`; `failurePath`, `appendFailure`, and `closeFailures` are not current interfaces.

## Why

The sender needs crisp boundaries between the operator, the streaming recipient pipeline, provider-specific transport, outcome accounting, failure output, and the bundled mock. Those boundaries must preserve backpressure and bounded memory while allowing a future real provider adapter to replace the mock without changing campaign logic.

The system does not need pagination, real-time connections, service-to-service queues, or a public authenticated API. It has one operator, one local process, one outbound request-response dependency, and asynchronous streams over a finite input file.

## How

### Transport choices

The operator boundary uses CLI arguments because the product is a local developer-facing demonstration. Internal pipeline boundaries use TypeScript calls and `AsyncIterable` because async iteration provides a pull-based stream: a downstream consumer requests the next item only when it has capacity.

The provider boundary uses HTTP request-response through an adapter. This exercises serialization, connection reuse, response-body consumption, timeouts, and realistic external failure handling. A queue was rejected because retries, durable recovery, replay, and distributed workers are outside scope.

The failure boundary uses a promise-returning append call. The promise resolves only after any necessary writable-stream backpressure is honored, allowing disk pressure to propagate toward CSV input instead of producing unbounded memory.

### Error conventions

Expected isolated failures are data:

- A locally invalid recipient returns a preparation failure.
- A completed provider request returns ordered accepted or failed outcomes.
- A timed-out provider request returns a batch-level timed-out result.
- A non-2xx provider response maps the complete batch to local failure.

Fatal CSV structural errors and unexpected infrastructure errors stop new scheduling and enter best-effort drain and shutdown. Diagnostics go to stderr. The CLI prints a Campaign Result to stdout after a Campaign run and exits `0` only when all applicable outcomes succeed; otherwise it exits `1`.

A timeout is locally a failure but may represent an unknown remote outcome. The public result does not add an uncertainty category.

### Authentication and pagination

The bundled mock binds to loopback and has no authentication. A future real-provider adapter privately owns credentials and provider-specific authorization without changing the provider-independent batch contract.

Pagination does not apply. `AsyncIterable` boundaries divide an input stream by demand, while the Batcher applies the provider's configured batch size.

### Cost bounds

Preparing one recipient costs O(1) time and O(1) space. A provider request with `B` recipients costs O(B) time and O(B) payload space in both request construction and ordered result mapping.

The base case serializes and maps one recipient with constant work. Adding one recipient adds one fixed-shape payload item and one outcome, so the per-call bound remains linear in `B`. With at most `C` active calls, active interface payload memory is O(B × C). Across `n` recipients, total interface work is O(n).

The generator writes one fixed-shape row at a time: O(1) active row space and O(n) total work.

## What

## Operator interfaces

### Run Campaign

```text
npm run campaign -- --input <csv> --template <id>
  [--batch-size <positive-integer>]
  [--max-in-flight <positive-integer>]
  [--request-timeout-ms <positive-integer>]
  [--provider-latency-ms <nonnegative-integer>]
  [--failure-rate <number-from-0-to-1>]
```

Functionality: starts the loopback mock, processes one Campaign, prints its result, closes resources, and stops the mock.

Input maps to `CampaignConfig`:

```ts
type CampaignConfig = {
  inputPath: string
  templateId: string
  batchSize: number
  maxInFlight: number
  requestTimeoutMs: number
  providerLatencyMs: number
  failureRate: number
}
```

Stdout:

```json
{
  "attempted": 1000000,
  "accepted": 999998,
  "failed": 2,
  "elapsedMs": 42317,
  "failurePath": "failed-recipients.txt"
}
```

Exit convention:

- `0`: every applicable recipient received Provider Acceptance and no input row failed.
- `1`: partial provider failure, invalid input, fatal parser error, timeout, or infrastructure failure.

Usage or runtime diagnostics are written to stderr rather than mixed with the JSON result.

### Generate Recipient Set

```text
npm run generate-recipients -- --count <positive-integer> --output <csv>
```

Parameters:

```ts
type GeneratorConfig = {
  count: number
  outputPath: string
}
```

Return: process completion with exit `0`, or stderr diagnostics and exit `1`.

Cost: O(n) time, O(1) active row space, and O(n) external CSV space.

## Internal pipeline interfaces

### Coordinate Campaign

```ts
runCampaign(config: CampaignConfig): Promise<CampaignResult>
```

Owner: Campaign CLI.

Functionality: initializes resources, connects every pipeline boundary, drains work, closes failure output, and returns the final result.

### Stream recipient input

```ts
readRecipients(inputPath: string): AsyncIterable<RecipientInput>
```

Boundary: Campaign CLI → Recipient Source → Recipient Preparation.

Return values are pulled one bounded record at a time:

```ts
type RecipientInput = {
  email: string
  name?: string
}
```

Recoverable row validation is downstream data. An unrecoverable structural parse error throws from the iterator, stopping further reads and scheduling.

### Prepare recipient

```ts
type PreparationResult =
  | { status: "prepared"; recipient: PreparedRecipient; usedNameFallback: boolean }
  | { status: "invalid"; rawEmail: string }

prepareRecipient(input: RecipientInput): PreparationResult
```

Boundary: Recipient Preparation → Batcher, Campaign Accumulator, and Failure Writer.

The fallback boolean exists only at this boundary so the accumulator can count it; it is not retained in `PreparedRecipient` or transmitted to the provider.

### Form provider batches

```ts
batchRecipients(
  recipients: AsyncIterable<PreparedRecipient>,
  batchSize: number
): AsyncIterable<ProviderBatch>
```

Boundary: Recipient Preparation → Batcher → Concurrency Gate.

Return: full ordered batches and one possible final partial batch.

### Submit bounded batches

```ts
submitBatches(
  batches: AsyncIterable<ProviderBatch>,
  maxInFlight: number
): AsyncIterable<{
  batch: ProviderBatch
  result: ProviderBatchResult
}>
```

Boundary: Batcher → Concurrency Gate → Provider Adapter.

The original batch accompanies its result so ordered outcomes and whole-batch failures map back to recipient addresses without duplicated emails in the provider response.

### Submit one provider batch

```ts
submitBatch(
  batch: ProviderBatch,
  options: { timeoutMs: number }
): Promise<ProviderBatchResult>
```

Boundary: Concurrency Gate → Provider Adapter → HTTP Pool.

The adapter owns provider-specific URL, authentication, serialization, HTTP behavior, and response mapping.

### Accumulate outcomes

```ts
recordPreparation(result: PreparationResult): void

recordBatch(
  batch: ProviderBatch,
  result: ProviderBatchResult
): void

toCampaignResult(
  elapsedMs: number,
  failurePath: string
): CampaignResult
```

Boundary: Recipient Preparation and Provider Adapter → Campaign Accumulator → Campaign CLI.

Cost: O(1) per preparation result; O(B) per batch result; O(1) final result assembly.

### Record failures

```ts
appendFailure(email: string): Promise<void>
closeFailures(): Promise<void>
```

Boundary: Recipient Preparation and Provider Adapter → Failure Writer → local file.

`appendFailure` honors writable-stream backpressure. `closeFailures` resolves only after buffered output has flushed and the file has closed.

### Manage local mock lifecycle

```ts
type MockConfig = {
  templateId: string
  latencyMs: number
  failureRate: number
}

type MockHandle = {
  endpoint: string
}

startMock(config: MockConfig): Promise<MockHandle>
stopMock(handle: MockHandle): Promise<void>
```

Boundary: Campaign CLI → Local Mock Provider.

The mock binds to loopback on an available port. Its handle supplies the adapter endpoint.

### Generate recipients

```ts
generateRecipients(config: GeneratorConfig): Promise<void>
```

Boundary: generator CLI → Synthetic Generator → local CSV file.

## Mock HTTP interface

### Submit batch

```http
POST /v1/batches
Content-Type: application/json
```

Request:

```json
{
  "templateId": "promotion-2026",
  "recipients": [
    {
      "email": "customer0000001@maildrop.cc",
      "resolvedName": "Customer 0000001"
    }
  ]
}
```

Successful response:

```http
HTTP/1.1 200 OK
Content-Type: application/json
```

```json
{
  "outcomes": ["accepted"]
}
```

The `outcomes` array must have the same length and order as the request's `recipients` array.

Error responses:

| Status | Meaning | Sender behavior |
|---:|---|---|
| `400` | Malformed or invalid request shape | Fail the complete batch |
| `404` | Unknown Campaign Template identifier | Fail the complete batch |
| `503` | Injected provider failure | Fail the complete batch |
| Other non-2xx | Provider or transport failure | Fail the complete batch |
| Client timeout | No valid response within configured total timeout | Return batch-level `timed-out`; fail the complete batch locally |

## Boundary coverage

| Architecture arrow | Named interface |
|---|---|
| Campaign CLI → Recipient Source | `readRecipients` |
| Recipient Source → Recipient Preparation | `AsyncIterable<RecipientInput>` |
| Recipient Preparation → Batcher | `prepareRecipient`, `batchRecipients` |
| Batcher → Concurrency Gate | `AsyncIterable<ProviderBatch>` |
| Concurrency Gate → Provider Adapter | `submitBatches`, `submitBatch` |
| Provider Adapter → HTTP Pool | Adapter-private HTTP request |
| HTTP Pool → Provider or mock | `POST /v1/batches` |
| Preparation and provider results → Campaign Accumulator | `recordPreparation`, `recordBatch` |
| Preparation and provider failures → Failure Writer | `appendFailure` |
| Failure Writer → Campaign CLI | `closeFailures` |
| Campaign Accumulator → Campaign CLI | `toCampaignResult` |
| Campaign CLI → Local Mock Provider | `startMock`, `stopMock` |
| Generator CLI → Synthetic Generator | `generateRecipients` |
