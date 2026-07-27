# High-Throughput Email Campaign Sender Implementation Plan

**Goal:** Build a Node.js 22 TypeScript CLI that streams a one-million-recipient CSV through a bounded concurrent HTTP pipeline and reports complete Provider Acceptance accounting against a bundled mock provider.

**Architecture:** Implement a single-process modular pipeline: strict streaming CSV source → recipient preparation → fixed-size batching → bounded concurrent provider adapter → accumulator and backpressured failure writer. The provider boundary is HTTP and provider-independent; the bundled mock occupies that boundary for this deliverable, while a future real adapter can implement the same contract.

**Tech Stack:** Node.js 22, TypeScript, `csv-parse`, Undici `Pool`, Node built-in HTTP server and CLI parsing, Vitest.

---

## RFC metadata

- **Status:** Proposed
- **Date:** 2026-07-28
- **Owner model:** One operator and one AI implementer
- **Decision scope:** Local campaign sender and mock-provider demonstration
- **Source documents:** `REQUIREMENTS.md`, `ARCHITECTURE.md`, `DATA-MODEL.md`, `INTERFACE.md`, `OPTIMIZATIONS.md`, `BENCHMARK.md`, `.scratch/high-throughput-email-campaign/PRD.md`

## 1. Executive decision

Build a streaming modular monolith rather than a campaign platform. The sender will retain at most `batchSize × maxInFlight` recipient records plus fixed stream buffers, reuse one bounded Undici connection pool, and continue processing after isolated validation or provider failures.

The timed Campaign ends only after input is exhausted, all active provider requests settle, and failure output flushes. Provider Acceptance is success; inbox delivery is explicitly outside the system boundary.

The default local scenario uses:

```text
recipientCount = 1,000,000
batchSize = 50
maxInFlight = 100
providerLatency = 200 ms
failureRate = 0
```

This creates 20,000 requests and an idealized lower bound near 40 seconds:

```text
requests = 1,000,000 / 50 = 20,000
requestRate = 100 / 0.2 = 500 requests/second
recipientRate = 500 × 50 = 25,000 recipients/second
idealDuration = 1,000,000 / 25,000 = 40 seconds
```

Forty seconds is a model-derived lower bound, not an acceptance threshold or an AWS SES claim.

Performance risk is tested before the complete resilient lifecycle is finished, but no early result is treated as final acceptance. The delivery sequence first establishes a thin HTTP path, then independently builds the synthetic generator and bounded concurrent submission. Those branches converge in a provisional healthy-path benchmark before input, accounting, and lifecycle hardening complete.

## 2. Context and problem

One technical operator needs to attempt one promotional Campaign for a trusted, consented, unique Recipient Set. Every customer receives the same provider-stored Campaign Template with recipient-specific name Personalization.

The challenge is not email composition. It is maintaining high provider submission throughput without:

- loading one million recipients into memory;
- creating one promise or socket per recipient;
- reconnecting for every batch;
- skipping recipients when concurrent work completes out of order;
- blocking healthy work behind isolated failures; or
- returning before failure output is flushed.

## 3. Goals

1. Stream an `email,name` CSV without retaining the complete Recipient Set.
2. Validate obvious email malformations and use `there` for an empty name.
3. Preserve order within each provider batch while allowing batches to finish globally out of order.
4. Bound concurrent HTTP requests and reuse connections.
5. Consume every provider response body before reusing its connection.
6. Treat a request timeout as local batch failure with an unknown remote outcome.
7. Continue after isolated input or provider failures.
8. Write every known failed address to a live, backpressured plain-text file.
9. Produce deterministic aggregate accounting and exit status.
10. Exercise the real HTTP seam through a bundled configurable mock.
11. Generate a synthetic one-million-recipient CSV in O(1) active generator memory.
12. Provide a reproducible benchmark with an honest timed boundary.

## 4. Non-goals

- Real AWS SES, SendGrid, SMTP, or other provider credentials and adapters.
- Consent, suppression, unsubscribe, bounce, complaint, or legal enforcement.
- Runtime deduplication, DNS lookup, or mailbox verification.
- Automatic retries, idempotency, exactly-once delivery, or durable recovery.
- Campaign resume, multiple simultaneous Campaigns, or distributed workers.
- Database, durable queue, web UI, authentication, or hosted service.
- Template provisioning and management.
- Inbox-delivery proof, open/click tracking, dashboards, or per-recipient success logs.
- Automatic concurrency calibration or routine one-million-row automated tests.

## 5. Invariants

These invariants are implementation acceptance criteria:

```text
attempted = accepted + failed
active provider requests <= maxInFlight
recipients per provider request <= batchSize
active recipient state = O(batchSize × maxInFlight + fixed buffers)
total local work = O(recipient rows)
```

- `attempted` increments for every structurally parsed data row, including a locally invalid row.
- A structurally unparseable CSV fragment is not counted because no trustworthy recipient record exists.
- A valid recipient is admitted to exactly one batch.
- Every admitted batch produces exactly one local terminal result.
- A timed-out batch contributes all its recipients to `failed`, with no retry.
- The Campaign Result is created only after the failure writer closes successfully.
- `failed-recipients.txt` is truncated before timing begins and represents only the current run.

## 6. Architecture

```mermaid
flowchart LR
    CLI[Campaign CLI] --> Source[Strict CSV Source]
    Source --> Prep[Recipient Preparation]
    Prep --> Batch[Batcher]
    Batch --> Gate[Concurrency Gate]
    Gate --> Adapter[Provider Adapter]
    Adapter --> Pool[Undici Pool]
    Pool --> Provider[External Provider Boundary]
    Provider --> Pool
    Pool --> Acc[Campaign Accumulator]
    Prep --> Acc
    Pool --> Fail[Failure Writer]
    Prep --> Fail
    Fail --> File[(failed-recipients.txt)]
    Acc --> Result[Campaign Result]

    Mock[Bundled Mock Provider] -. development substitute .-> Provider
```

### 6.1 Deployment

Use one Node.js process for the CLI and one loopback HTTP server in that process for the mock lifecycle. Keep modules separate by responsibility, but do not introduce service boundaries.

### 6.2 Backpressure

The CSV source and batcher are async iterables. The concurrency gate pulls another batch only when fewer than `maxInFlight` requests are active. Completed results are consumed by the campaign coordinator, which awaits failure-file backpressure before pulling further completions.

This permits up to O(`B × C`) active recipient state. It must not create an array of all recipients or all 20,000 batch promises.

### 6.3 Real-provider seam

The sender depends on:

```ts
export interface ProviderAdapter {
  submitBatch(
    batch: ProviderBatch,
    options: { timeoutMs: number }
  ): Promise<ProviderBatchResult>

  close(): Promise<void>
}
```

The mock adapter uses HTTP through Undici. A future real adapter owns credentials, provider SDK/API translation, rate limiting, and response normalization.

## 7. Data and contracts

```ts
export type CampaignConfig = {
  inputPath: string
  templateId: string
  batchSize: number
  maxInFlight: number
  requestTimeoutMs: number
  providerLatencyMs: number
  failureRate: number
}

export type RecipientInput = {
  email: string
  name?: string
}

export type PreparedRecipient = {
  email: string
  resolvedName: string
}

export type PreparationResult =
  | {
      status: "prepared"
      recipient: PreparedRecipient
      usedNameFallback: boolean
    }
  | {
      status: "invalid"
      rawEmail: string
    }

export type ProviderBatch = {
  templateId: string
  recipients: PreparedRecipient[]
}

export type ProviderBatchResult =
  | {
      status: "completed"
      outcomes: Array<"accepted" | "failed">
    }
  | {
      status: "timed-out"
    }

export type CampaignResult = {
  attempted: number
  accepted: number
  failed: number
  elapsedMs: number
  failurePath: string
}
```

The mock contract is:

```http
POST /v1/batches
Content-Type: application/json
```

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

```json
{
  "outcomes": ["accepted"]
}
```

Response outcomes must match request length and order. A malformed success response fails the entire batch locally.

## 8. Input policy

Use `csv-parse` in strict streaming mode:

```ts
parse({
  columns: true,
  bom: true,
  skip_empty_lines: true,
  skip_records_with_error: false,
  relax_column_count: false,
  max_record_size: 4096,
  trim: true
})
```

Proposed defensive limits:

- CSV record: 4 KiB.
- Email field: 320 UTF-8 bytes.
- Name field: 1 KiB UTF-8 bytes.

A CSV grammar error is fatal because record boundaries may no longer be trustworthy. A structurally valid row with a missing or obviously malformed email is a recoverable local failure.

Minimal email validation is intentionally not RFC-complete:

```ts
const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
```

It rejects missing values, whitespace, missing `@`, and missing domain suffixes without DNS or mailbox access.

## 9. Failure semantics

| Failure | Scheduling behavior | Accounting | Exit |
|---|---|---|---:|
| Invalid email row | Continue | `attempted +1`, `failed +1`, append raw email | 1 |
| Empty name | Continue with `there` | `attempted +1`, fallback internal count +1 | Based on provider |
| Provider per-recipient failure | Continue | Failed outcome +1, append email | 1 |
| Provider non-2xx | Continue unrelated batches | Entire batch failed, append all emails | 1 |
| Malformed provider success body | Continue unrelated batches | Entire batch failed, append all emails | 1 |
| Request timeout | Continue unrelated batches | Entire batch failed; remote outcome unknown | 1 |
| Fatal CSV parse/read error | Stop new scheduling; drain active work | Count only trustworthy rows already emitted | 1 |
| Failure-file backpressure | Slow upstream | Preserve all failed addresses | Based on outcomes |
| Failure-file write/disk error | Stop and best-effort drain | Result cannot be considered complete | 1 |
| Unexpected process/machine loss | Stop | No recovery | Non-resumable |

No failure path may silently convert a failed recipient to accepted or omit a known failed address.

## 10. Benchmark contract

Exclude compilation, fixture generation, mock startup, failure-file truncation, and mock shutdown.

Use two distinct benchmark stages:

1. **Provisional healthy-path benchmark:** run after the synthetic generator and bounded concurrent HTTP submission exist. Use valid, fully named recipients, fixed mock latency, and zero failures. Its purpose is to confirm or reject batching, pool reuse, concurrency, serialization, and local-machine throughput assumptions. It is not evidence that malformed input, failures, timeouts, or cleanup are correct.
2. **Authoritative one-million-recipient benchmark:** run only after strict input behavior, complete accounting, backpressured failure output, resilient lifecycle cleanup, and the operator CLI pass acceptance. This is the only benchmark allowed to support the final Campaign claim.

The provisional stage uses a dedicated developer harness invoked with:

```powershell
npm run benchmark:provisional
```

The harness calls internal generator and bounded-submission APIs directly. It starts the loopback mock, constructs the fixed healthy-path configuration in code, measures only pipeline execution, prints provisional throughput metrics, and closes the adapter and mock. It does not depend on the operator Campaign CLI, implement general-purpose argument parsing, promise the formal Campaign Result output contract, or take ownership of final exit-status semantics.

Start immediately before the first CSV read. Stop after input completion, active-request settlement, and failure-writer flush.

Run the same one-million-row input at:

```text
maxInFlight = 25, 50, 100, 200, 400
```

Record:

- elapsed milliseconds;
- `attempted`, `accepted`, and `failed`;
- derived recipients per second; and
- observable connection errors.

Do not add percentile telemetry or automatic tuning to this deliverable.

## 11. Security, compliance, and dependency risk

- Generated `@maildrop.cc` addresses are authorized only for the bundled mock.
- The mock must bind to `127.0.0.1`, not all interfaces.
- No secrets are accepted or stored.
- CSV contents are untrusted for memory safety even though Recipient Set eligibility is trusted.
- Do not log recipient data per row.
- `csv-parse` is bought rather than reimplemented because correct quoted-field and streaming behavior is not core IP. Exit cost is limited to the Recipient Source adapter.
- Undici is isolated behind `ProviderAdapter`; response bodies must be consumed or dumped and the pool gracefully closed.
- A real provider remains a single point of failure. Multi-provider failover is deferred because it introduces template portability, credential, quota, and duplicate-delivery concerns.

## 12. Testing strategy

Prioritize external behavior:

1. One high-level integration test invokes the Campaign pipeline against the real loopback mock.
2. A fatal-CSV integration test verifies scheduling stops while active requests drain.
3. A timeout integration test verifies a delayed batch fails without blocking unrelated work.
4. A failure-writer integration test exercises backpressure and final flush.
5. Focused unit tests cover only email validation, missing-name fallback, and final partial batching.
6. The one-million-recipient run is a manual benchmark, not a routine test.

Do not test private promise-set size, internal stream calls, or implementation-specific scheduling order.

### 12.1 TDD execution policy

Use strict red–green cycles for tickets whose behavior has a stable public seam. Write one failing behavioral example, implement only enough to pass it, then continue with the next vertical slice. Expected values must come from this RFC or independent literal examples rather than recomputing the implementation's result.

The confirmed seams are:

| Ticket capability | Public seam under test | Primary test style |
| --- | --- | --- |
| Thin HTTP Campaign path | Campaign runner against the real loopback mock | Integration-first TDD |
| Synthetic Recipient Set generator | Generator API and observable CSV output | Focused behavior TDD |
| Bounded concurrent submission | HTTP `ProviderAdapter` and batch-result async stream | Contract and concurrency TDD |
| Validation and Personalization | Recipient preparation, strict CSV source, and batcher | Focused behavior TDD |
| Campaign accounting and failure output | Accounting API and observable failure file | Unit plus filesystem integration TDD |
| Resilient Campaign lifecycle | Public `runCampaign` behavior against the real loopback mock | Integration-first TDD |
| Operator Campaign CLI | Spawned compiled process, output channels, exit status, and cleanup | Process-level TDD |

Mock only the external provider boundary when deterministic control is required; otherwise use the real loopback mock, temporary files, and public APIs. Never mock internal Campaign modules or test private scheduling, buffering, parser configuration, or resource fields.

The provisional and authoritative benchmark tickets are measurement and acceptance work, not TDD targets. Their deterministic harness configuration, cleanup, and output shape may receive smoke coverage, but throughput must be measured and must not be encoded as a brittle automated timing assertion.

## 13. Delivery and rollback

This is a local CLI with no production deployment. Delivery consists of compiled source, passing tests, and a reproducible benchmark command.

Rollback is source-level: revert the latest atomic commit. No persistent schema or remote migration exists. The failure file is recreated per run and generated fixtures are disposable.

## 14. Open assumptions

- The 4 KiB record, 320-byte email, and 1 KiB name limits are proposed implementation defaults; revise only with a concrete input contract.
- Mock latency is stable enough to validate concurrency mechanics, not production latency.
- The local machine can parse and serialize at the target rate; the benchmark will confirm or reject this.
- Real-provider quotas are outside this implementation and must not be inferred from mock results.

---

## Implementation plan

### Execution sequence

The numbered implementation tasks below remain detailed capability references. Execute them through the local tracker in this risk-first order:

1. Establish the thin successful Campaign path.
2. Build the streaming synthetic Recipient Set generator.
3. Build pooled, bounded concurrent batch submission.
4. Run the provisional healthy-path benchmark and resolve any architectural throughput blocker.
5. Add strict streamed input validation and Personalization.
6. Add complete Campaign accounting and backpressured failure output.
7. Compose and verify the resilient Campaign lifecycle.
8. Expose the final operator Campaign CLI.
9. Run and document the authoritative million-recipient benchmark.

The generator portion of Task 8 therefore executes early as its own ticket and atomic commit; the operator CLI portion remains gated on the resilient lifecycle. Task 9 is likewise split into an early provisional benchmark and a final authoritative benchmark. The local issue files define the blocking graph and take precedence over the original numerical task order.

### Atomic commit contract

Each local tracker ticket is one atomic delivery unit and must produce exactly one commit after its acceptance criteria and required validation pass. Red–green cycles within a TDD ticket remain uncommitted until that ticket is green. Never combine work from multiple tickets in one commit, and never include unrelated worktree changes.

Before each commit:

1. Run the ticket's focused validation and the full routine suite required at that stage.
2. Review semantic changes with `sem diff --format json`, using `git diff` only as a fallback.
3. Confirm the staged changes belong only to the current ticket.
4. Create the mapped commit immediately; do not defer several completed tickets into a later batch.

| Ticket | Required commit |
| --- | --- |
| 01 — Thin HTTP Campaign path | `feat(01-01): establish thin HTTP Campaign path` |
| 02 — Synthetic Recipient Set generator | `feat(01-02): generate synthetic Recipient Sets` |
| 03 — Bounded concurrent submission | `feat(01-03): submit batches with bounded concurrency` |
| 04 — Provisional healthy-path benchmark | `perf(01-04): add provisional healthy-path benchmark` |
| 05 — Validation and Personalization | `feat(01-05): validate and personalize Recipient Sets` |
| 06 — Campaign accounting and failure output | `feat(01-06): record Campaign outcomes and failures` |
| 07 — Resilient Campaign lifecycle | `feat(01-07): coordinate resilient Campaign lifecycle` |
| 08 — Operator Campaign CLI | `feat(01-08): expose operator Campaign CLI` |
| 09 — Final million-recipient benchmark | `perf(01-09): verify million-recipient Campaign` |

### Prerequisite: establish version control

The current directory is not a Git repository, so the skill-required worktree and atomic commits are unavailable.

Before Task 1:

1. Initialize or attach the intended repository.
2. Commit the existing design documents.
3. Create a dedicated implementation worktree.

Example after confirming the intended remote and branch:

```powershell
git init
git add AGENTS.md CONTEXT.md REQUIREMENTS.md ARCHITECTURE.md DATA-MODEL.md INTERFACE.md OPTIMIZATIONS.md BENCHMARK.md BRAINSTORM.md docs .scratch
git commit -m "docs(00-01): establish campaign sender design"
git worktree add ..\email-system-implementation -b feat/high-throughput-campaign
```

Expected: the worktree has a clean status before implementation begins.

### Task 1: Bootstrap Node.js 22 TypeScript project

**Files:**

- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `src/domain/types.ts`
- Create: `test/smoke.test.ts`

**Step 1: Write the failing smoke test**

```ts
// test/smoke.test.ts
import { describe, expect, it } from "vitest"
import { DEFAULTS } from "../src/domain/types.js"

describe("campaign defaults", () => {
  it("uses the agreed benchmark profile", () => {
    expect(DEFAULTS).toEqual({
      batchSize: 50,
      maxInFlight: 100,
      requestTimeoutMs: 30_000,
      providerLatencyMs: 200,
      failureRate: 0,
    })
  })
})
```

**Step 2: Add project manifests**

```json
{
  "name": "high-throughput-email-campaign",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "campaign": "node dist/cli/campaign.js",
    "generate-recipients": "node dist/cli/generate-recipients.js"
  },
  "dependencies": {
    "csv-parse": "^6.0.0",
    "undici": "^7.0.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "typescript": "^5.0.0",
    "vitest": "^3.0.0"
  }
}
```

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": ".",
    "outDir": "dist",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "vitest.config.ts"]
}
```

**Step 3: Install dependencies and verify the test fails**

Run:

```powershell
npm install
npm test -- --run test/smoke.test.ts
```

Expected: FAIL because `src/domain/types.ts` or `DEFAULTS` does not exist.

**Step 4: Add the domain types and defaults**

Create the types from RFC section 7 and:

```ts
export const DEFAULTS = {
  batchSize: 50,
  maxInFlight: 100,
  requestTimeoutMs: 30_000,
  providerLatencyMs: 200,
  failureRate: 0,
} as const
```

**Step 5: Run validation**

```powershell
npm run typecheck
npm test -- --run test/smoke.test.ts
```

Expected: typecheck succeeds and one test passes.

**Step 6: Commit**

```powershell
git add package.json package-lock.json tsconfig.json vitest.config.ts .gitignore src/domain/types.ts test/smoke.test.ts
git commit -m "chore(01-01): bootstrap campaign sender project"
```

### Task 2: Implement recipient preparation with focused TDD

**Files:**

- Create: `src/recipient/prepare-recipient.ts`
- Create: `test/unit/prepare-recipient.test.ts`

**Step 1: Write failing tests**

Cover:

```ts
expect(prepareRecipient({ email: "a@example.com", name: "Ada" }))
  .toEqual({
    status: "prepared",
    recipient: { email: "a@example.com", resolvedName: "Ada" },
    usedNameFallback: false,
  })

expect(prepareRecipient({ email: "a@example.com", name: "" }))
  .toEqual({
    status: "prepared",
    recipient: { email: "a@example.com", resolvedName: "there" },
    usedNameFallback: true,
  })

expect(prepareRecipient({ email: "not-an-email", name: "A" }))
  .toEqual({ status: "invalid", rawEmail: "not-an-email" })
```

Also cover whitespace trimming and the proposed byte limits.

**Step 2: Run tests and verify failure**

```powershell
npm test -- --run test/unit/prepare-recipient.test.ts
```

Expected: FAIL because `prepareRecipient` is undefined.

**Step 3: Implement the minimal pure function**

```ts
const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_EMAIL_BYTES = 320
const MAX_NAME_BYTES = 1024

export function prepareRecipient(input: RecipientInput): PreparationResult {
  const email = input.email.trim()
  const name = input.name?.trim() ?? ""

  if (
    !SIMPLE_EMAIL.test(email) ||
    Buffer.byteLength(email, "utf8") > MAX_EMAIL_BYTES ||
    Buffer.byteLength(name, "utf8") > MAX_NAME_BYTES
  ) {
    return { status: "invalid", rawEmail: email }
  }

  return {
    status: "prepared",
    recipient: { email, resolvedName: name || "there" },
    usedNameFallback: name.length === 0,
  }
}
```

**Step 4: Run focused and full tests**

```powershell
npm test -- --run test/unit/prepare-recipient.test.ts
npm test
```

Expected: all tests pass.

**Step 5: Commit**

```powershell
git add src/recipient/prepare-recipient.ts test/unit/prepare-recipient.test.ts
git commit -m "feat(01-02): validate and personalize recipients"
```

### Task 3: Implement strict streaming CSV and batching

**Files:**

- Create: `src/recipient/read-recipients.ts`
- Create: `src/recipient/batch-recipients.ts`
- Create: `test/unit/batch-recipients.test.ts`
- Create: `test/integration/read-recipients.test.ts`

**Step 1: Write the final-partial-batch test**

```ts
const recipients = asyncItems(
  { email: "a@example.com", resolvedName: "A" },
  { email: "b@example.com", resolvedName: "B" },
  { email: "c@example.com", resolvedName: "C" },
)

expect(await collect(batchRecipients(recipients, 2, "promotion-2026")))
  .toEqual([
    {
      templateId: "promotion-2026",
      recipients: [
        { email: "a@example.com", resolvedName: "A" },
        { email: "b@example.com", resolvedName: "B" },
      ],
    },
    {
      templateId: "promotion-2026",
      recipients: [
        { email: "c@example.com", resolvedName: "C" },
      ],
    },
  ])
```

**Step 2: Write CSV integration tests**

Use temporary files to verify:

- header mapping;
- quoted names containing commas;
- UTF-8 BOM;
- a valid final line;
- a record larger than 4 KiB fails the iterator;
- malformed quoting is fatal.

**Step 3: Run tests and verify failure**

```powershell
npm test -- --run test/unit/batch-recipients.test.ts test/integration/read-recipients.test.ts
```

Expected: FAIL because the source and batcher do not exist.

**Step 4: Implement strict streaming input**

```ts
export async function* readRecipients(
  inputPath: string,
): AsyncIterable<RecipientInput> {
  const input = createReadStream(inputPath)
  const parser = input.pipe(parse({
    columns: true,
    bom: true,
    skip_empty_lines: true,
    skip_records_with_error: false,
    relax_column_count: false,
    max_record_size: 4096,
    trim: true,
  }))

  for await (const row of parser) {
    yield {
      email: String(row.email ?? ""),
      ...(row.name === undefined ? {} : { name: String(row.name) }),
    }
  }
}
```

Implement `batchRecipients` with one local array capped at `batchSize`; copy the array into the emitted batch and reset it immediately.

**Step 5: Run focused and full validation**

```powershell
npm run typecheck
npm test -- --run test/unit/batch-recipients.test.ts test/integration/read-recipients.test.ts
npm test
```

Expected: all tests pass.

**Step 6: Commit**

```powershell
git add src/recipient test/unit/batch-recipients.test.ts test/integration/read-recipients.test.ts
git commit -m "feat(01-03): stream and batch recipient CSV"
```

### Task 4: Implement failure output and Campaign accounting

**Files:**

- Create: `src/campaign/accumulator.ts`
- Create: `src/failure/failure-writer.ts`
- Create: `test/unit/accumulator.test.ts`
- Create: `test/integration/failure-writer.test.ts`

**Step 1: Write accumulator invariant tests**

Test:

```ts
const accumulator = new CampaignAccumulator()
accumulator.recordInvalidRecipient()
accumulator.recordAcceptedRecipient()
accumulator.recordFailedRecipient()

expect(accumulator.toResult(100, "failed-recipients.txt")).toEqual({
  attempted: 3,
  accepted: 1,
  failed: 2,
  elapsedMs: 100,
  failurePath: "failed-recipients.txt",
})
```

Assert internally that `attempted === accepted + failed`.

**Step 2: Write failure-writer integration tests**

Use a temporary path and a deliberately small `highWaterMark`. Verify:

- the file is truncated at construction;
- every appended email appears once and in append order;
- `close()` waits for flush;
- write errors reject rather than being swallowed.

**Step 3: Run and verify failure**

```powershell
npm test -- --run test/unit/accumulator.test.ts test/integration/failure-writer.test.ts
```

Expected: FAIL because both components are missing.

**Step 4: Implement backpressure-aware append**

```ts
export class FailureWriter {
  readonly #stream: WriteStream

  constructor(path: string, highWaterMark?: number) {
    this.#stream = createWriteStream(path, {
      flags: "w",
      ...(highWaterMark === undefined ? {} : { highWaterMark }),
    })
  }

  async append(email: string): Promise<void> {
    if (this.#stream.write(`${email}\n`)) return
    await once(this.#stream, "drain")
  }

  async close(): Promise<void> {
    this.#stream.end()
    await finished(this.#stream)
  }
}
```

Add explicit stream-error handling so `append` and `close` cannot hang after an error.

**Step 5: Run focused and full validation**

```powershell
npm run typecheck
npm test
```

Expected: all tests pass.

**Step 6: Commit**

```powershell
git add src/campaign/accumulator.ts src/failure/failure-writer.ts test/unit/accumulator.test.ts test/integration/failure-writer.test.ts
git commit -m "feat(01-04): account outcomes and persist failures"
```

### Task 5: Implement the loopback mock provider

**Files:**

- Create: `src/mock/mock-provider.ts`
- Create: `test/integration/mock-provider.test.ts`

**Step 1: Write HTTP contract tests**

Verify:

- the server binds to `127.0.0.1` on an available port;
- a known template returns an ordered outcome array;
- unknown templates return `404`;
- malformed bodies return `400`;
- configured latency delays the response;
- deterministic email hashing produces stable failure injection.

**Step 2: Run and verify failure**

```powershell
npm test -- --run test/integration/mock-provider.test.ts
```

Expected: FAIL because `startMock` is missing.

**Step 3: Implement the server**

Use `node:http`, enforce a bounded request-body size, validate:

```ts
type MockRequest = {
  templateId: string
  recipients: Array<{ email: string; resolvedName: string }>
}
```

Return outcomes with:

```ts
function stableFailure(email: string, failureRate: number): boolean {
  const digest = createHash("sha256").update(email).digest()
  const sample = digest.readUInt32BE(0) / 0x1_0000_0000
  return sample < failureRate
}
```

Do not use unseeded randomness; deterministic injection makes tests and benchmarks reproducible.

**Step 4: Run focused and full validation**

```powershell
npm run typecheck
npm test
```

Expected: all tests pass.

**Step 5: Commit**

```powershell
git add src/mock/mock-provider.ts test/integration/mock-provider.test.ts
git commit -m "feat(01-05): add deterministic HTTP mock provider"
```

### Task 6: Implement pooled provider submission and bounded concurrency

**Files:**

- Create: `src/provider/provider-adapter.ts`
- Create: `src/provider/http-provider-adapter.ts`
- Create: `src/provider/submit-batches.ts`
- Create: `test/integration/http-provider-adapter.test.ts`
- Create: `test/unit/submit-batches.test.ts`

**Step 1: Write adapter tests**

Against the real mock, verify:

- ordered successful outcomes;
- non-2xx maps every batch recipient to failed;
- malformed `200` response maps the batch to failed;
- a delayed response returns `timed-out`;
- `close()` waits for active pool work.

**Step 2: Write concurrency tests using a controlled fake adapter**

Track current and maximum active calls. Assert:

```ts
expect(observedMaximum).toBeLessThanOrEqual(maxInFlight)
expect(results).toHaveLength(inputBatchCount)
```

Make batches resolve out of order and verify every original batch appears once.

**Step 3: Run and verify failure**

```powershell
npm test -- --run test/integration/http-provider-adapter.test.ts test/unit/submit-batches.test.ts
```

Expected: FAIL because provider modules are missing.

**Step 4: Implement the HTTP adapter**

Construct one pool:

```ts
this.pool = new Pool(endpoint, {
  connections: maxInFlight,
  pipelining: 1,
})
```

For each request:

1. Create an `AbortSignal.timeout(timeoutMs)`.
2. `POST /v1/batches`.
3. Consume and parse the response body on success.
4. Call `body.dump()` for responses that are not parsed.
5. Validate outcome length and values.
6. Convert timeout aborts to `{ status: "timed-out" }`.
7. Convert expected transport and HTTP failures to an all-failed completed result.
8. Allow truly unexpected programmer errors to propagate as fatal.

**Step 5: Implement the bounded completion iterator**

Maintain only a `Set` of at most `maxInFlight` promises. Use `Promise.race` to yield whichever task settles first, remove exactly that task, then admit another batch. Drain the remaining set after input ends.

Do not call `Promise.all` over all campaign batches.

**Step 6: Run focused and full validation**

```powershell
npm run typecheck
npm test
```

Expected: all tests pass without open-handle warnings.

**Step 7: Commit**

```powershell
git add src/provider test/integration/http-provider-adapter.test.ts test/unit/submit-batches.test.ts
git commit -m "feat(01-06): submit batches through bounded HTTP pool"
```

### Task 7: Compose the Campaign lifecycle

**Files:**

- Create: `src/campaign/run-campaign.ts`
- Create: `test/integration/run-campaign.test.ts`
- Create: `test/integration/fatal-csv.test.ts`
- Create: `test/integration/timeout.test.ts`

**Step 1: Write the primary integration scenario**

Use a temporary CSV containing:

- valid named recipients;
- one missing name;
- one malformed email;
- enough valid recipients for full and partial batches.

Use deterministic mock failure injection. Assert:

- every structurally parsed row contributes to `attempted`;
- `attempted === accepted + failed`;
- the missing name reaches the mock as `there`;
- batch sizes never exceed the configured value;
- later work continues after failures;
- failure-file lines match failed recipients;
- the result is returned only after file flush.

**Step 2: Write fatal-input and timeout scenarios**

Fatal CSV:

- create valid early rows followed by unrecoverable quoting corruption;
- hold early provider requests open briefly;
- assert no new batch is scheduled after parser failure;
- assert active requests settle and output flushes.

Timeout:

- delay one batch past its configured timeout;
- allow another batch to finish;
- assert the timed-out batch fails locally and the unrelated batch succeeds.

**Step 3: Run and verify failure**

```powershell
npm test -- --run test/integration/run-campaign.test.ts test/integration/fatal-csv.test.ts test/integration/timeout.test.ts
```

Expected: FAIL because `runCampaign` does not exist.

**Step 4: Implement orchestration**

The coordinator must:

1. Open/truncate the failure file before timing.
2. Start timing immediately before consuming `readRecipients`.
3. Prepare each parsed row and record invalid input immediately.
4. Feed prepared recipients into the batcher.
5. Submit batches through the bounded completion iterator.
6. Await failure writes before consuming more completed results.
7. On fatal source error, stop input and retain the error.
8. Drain already-active requests.
9. Close the provider adapter.
10. Close and flush the failure writer.
11. Stop timing.
12. Return the Campaign Result plus fatal status to the CLI.

Use a `try/catch/finally` lifecycle with explicit primary-error preservation so cleanup errors do not silently replace the originating failure.

**Step 5: Run focused and full validation**

```powershell
npm run typecheck
npm test
```

Expected: all tests pass and no resource remains open.

**Step 6: Commit**

```powershell
git add src/campaign/run-campaign.ts test/integration/run-campaign.test.ts test/integration/fatal-csv.test.ts test/integration/timeout.test.ts
git commit -m "feat(01-07): coordinate complete campaign lifecycle"
```

### Task 8 capability reference: operator CLI and synthetic generator

Execute this capability as two vertical slices: the synthetic generator after the thin HTTP path, and the operator Campaign CLI after the resilient lifecycle.

**Files:**

- Create: `src/cli/campaign.ts`
- Create: `src/generator/generate-recipients.ts`
- Create: `src/cli/generate-recipients.ts`
- Create: `test/integration/campaign-cli.test.ts`
- Create: `test/integration/generator-cli.test.ts`
- Modify: `.gitignore`

**Step 1: Write CLI process tests**

Spawn the compiled CLI and verify:

- required arguments are enforced;
- defaults match the RFC;
- stdout contains exactly one JSON Campaign Result;
- diagnostics use stderr;
- full success exits `0`;
- invalid input or provider failure exits `1`;
- the mock shuts down.

Test the generator with a small count and verify header, uniqueness, zero-padded emails, and row count.

**Step 2: Run and verify failure**

```powershell
npm run build
npm test -- --run test/integration/campaign-cli.test.ts test/integration/generator-cli.test.ts
```

Expected: FAIL because CLI entry points are missing.

**Step 3: Implement CLI parsing**

Use `node:util.parseArgs`; reject unknown options, invalid numbers, nonpositive concurrency/batch/timeout, and failure rates outside `[0,1]`.

The Campaign CLI lifecycle is:

```ts
const mock = await startMock(mockConfig)
try {
  const outcome = await runCampaign(config, createAdapter(mock.endpoint))
  process.stdout.write(`${JSON.stringify(outcome.result)}\n`)
  process.exitCode = outcome.completeSuccess ? 0 : 1
} finally {
  await stopMock(mock)
}
```

**Step 4: Implement streaming generation**

Write:

```text
email,name
customer0000001@maildrop.cc,Customer 0000001
...
```

Honor writable backpressure and never build the complete fixture in memory.

Add to `.gitignore`:

```gitignore
dist/
node_modules/
recipients.csv
failed-recipients.txt
```

**Step 5: Run validation**

```powershell
npm run typecheck
npm run build
npm test
```

Expected: all checks pass.

**Step 6: Commit**

```powershell
git add src/cli src/generator test/integration/campaign-cli.test.ts test/integration/generator-cli.test.ts .gitignore package.json
git commit -m "feat(01-08): expose campaign and generator CLIs"
```

### Task 9 capability reference: verify benchmark behavior and document operation

Execute this capability as two checkpoints: a provisional healthy-path benchmark after bounded concurrent submission, and the authoritative one-million-recipient benchmark after the operator CLI is complete.

For the provisional checkpoint, create a developer-facing harness and `benchmark:provisional` package script that invoke internal APIs directly. Keep its fixed healthy-path configuration and provisional metrics separate from the operator CLI implemented later.

**Files:**

- Create: `README.md`
- Create: `scripts/benchmark.ps1`
- Modify: `BENCHMARK.md`
- Test: all tests

**Step 1: Add the benchmark script**

The script must:

1. typecheck and build before timing;
2. generate `recipients.csv` only when absent or explicitly requested;
3. run concurrency values `25, 50, 100, 200, 400`;
4. capture each JSON result;
5. derive recipients/second;
6. print a compact comparison table;
7. leave the one-million run outside `npm test`.

**Step 2: Document exact commands**

```powershell
npm install
npm run typecheck
npm run build
npm test
npm run generate-recipients -- --count 1000000 --output recipients.csv
npm run campaign -- --input recipients.csv --template promotion-2026
.\scripts\benchmark.ps1
```

Document that generated addresses must never be sent through a real provider.

**Step 3: Run routine verification**

```powershell
npm run typecheck
npm run build
npm test
```

Expected: all checks pass with no open handles.

**Step 4: Run a small smoke Campaign**

```powershell
npm run generate-recipients -- --count 1000 --output recipients.csv
npm run campaign -- --input recipients.csv --template promotion-2026
```

Expected:

- JSON result on stdout;
- `attempted = 1000`;
- `accepted = 1000`;
- `failed = 0`;
- exit code `0`;
- empty `failed-recipients.txt`.

**Step 5: Run the explicit one-million benchmark**

```powershell
npm run generate-recipients -- --count 1000000 --output recipients.csv
.\scripts\benchmark.ps1
```

Expected:

- each healthy run preserves `attempted = accepted = 1,000,000`;
- `failed = 0`;
- measured duration and throughput are reported without claiming provider performance;
- connection errors, if any, are reported and used to reject excessive concurrency.

**Step 6: Review semantic changes**

Prefer:

```powershell
sem diff --format json
```

Fallback if `sem` is unavailable:

```powershell
git diff --stat
git diff
```

Confirm no real-provider credentials, retry state, database, or unrelated platform work entered scope.

**Step 7: Commit**

```powershell
git add README.md scripts/benchmark.ps1 BENCHMARK.md
git commit -m "docs(01-09): document and benchmark campaign sender"
```

### Task 10: Final acceptance and metadata commit

**Files:**

- Modify only if verification reveals an issue.

**Step 1: Run the complete acceptance suite**

```powershell
npm run typecheck
npm run build
npm test
```

Expected: all commands succeed.

**Step 2: Inspect repository status**

```powershell
git status --short
```

Expected: only intentional benchmark output ignored by Git; no unexplained changes.

**Step 3: Confirm acceptance criteria**

- Every parsed row is accounted for.
- Invalid rows and provider failures do not block unrelated work.
- Fatal CSV corruption stops new scheduling and drains active work.
- Timeout behavior is locally failed and not retried.
- Failure output is complete before the result returns.
- Connections are reused and gracefully closed.
- Concurrency and active memory are bounded.
- The one-million benchmark is explicit, reproducible, and excluded from routine tests.

**Step 4: Create the final metadata commit**

```powershell
git add .
git commit -m "docs(01-10): complete campaign sender implementation"
```

Do not create this commit if `git status --short` shows unrelated or unexplained files.
