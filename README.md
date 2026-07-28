# High-Throughput Personalized Email Campaign

## TL;DR

This repository contains a Node.js 22 and TypeScript CLI that streams,
personalizes, batches, and submits one million recipients without loading the
complete Recipient Set into memory.

With the default `batchSize=50` and `maxInFlight=100`, the local dry-run
benchmark attempted and accepted all 1,000,000 synthetic recipients in a
47.5-second median at about 21,060 recipients per second. Peak RSS was
146.4 MB, peak heap was 50.9 MB, and no recipient or provider request failed.

The sender exercises a real pooled HTTP boundary against a bundled loopback
mock. It does not send real email, and the benchmark is not proof of AWS SES
capacity or inbox delivery.

## Problem Statement

> Imagine we have a list of 1,000,000 customer email addresses, and we want to
> send them a single promotional message—the same email to everyone,
> personalized with each recipient's name. Build a script (or a small page)
> that sends this Campaign, and make it finish as fast as reasonably possible.

For this solution, “complete” means every trustworthy CSV row reaches one
terminal local outcome: Provider Acceptance or failure. One recipient's
validation, timeout, or provider failure must not prevent unrelated recipients
from being attempted.

The assignment is executed as a safe dry run. Synthetic recipients go only to
the bundled local mock provider; no real recipient or provider credential is
used.

## Why This Design

The scale changes the problem. A sender that loads one million rows, opens one
connection per recipient, or creates every request promise up front can exhaust
memory and sockets before useful work completes. A sequential sender avoids
that pressure but leaves most provider capacity idle.

The design therefore needs to:

- overlap parsing, Personalization, and provider submission;
- batch recipients to reduce request count;
- bound active requests and sockets;
- reuse HTTP connections;
- apply backpressure to the input stream;
- continue after isolated failures; and
- prove complete accounting before reporting success.

The defaults use an Amazon SES-style planning profile: 50 personalized
destinations per assumed bulk request, 100 concurrent requests as a tunable
starting point, and a synthetic 200 ms provider latency. For recipient count
`n`, batch size `B`, concurrency `C`, and provider latency `L`, the ideal
provider-bound duration is approximately:

```text
n × L / (B × C)
```

At one million recipients, `B=50`, `C=100`, and `L=200 ms`, that model gives a
40-second theoretical floor. It is a capacity hypothesis used to shape the
client—not a claim about real SES latency, quota, or throttling.

### Why the Solution Complexity Matches the Problem

The implementation is a single-process modular pipeline, not a distributed
email platform. Its complexity comes directly from four requirements that
cannot be removed without changing the problem:

1. One million rows require streaming so memory does not grow with the full
   input.
2. Remote provider latency requires concurrency so the Campaign does not run
   sequentially.
3. Finite sockets and memory require a concurrency bound and backpressure.
4. Partial failures require terminal accounting so speed cannot hide skipped
   recipients.

Each mechanism addresses exactly one of those constraints:

| Problem pressure | Smallest mechanism used |
|---|---|
| Input is larger than desirable active memory | One CSV read stream |
| Per-recipient Personalization | One validation/transformation pass |
| Request overhead | Fixed-size batches |
| Provider latency | A bounded set of active promises |
| Socket reuse | One Undici connection pool |
| Out-of-order completion | `Promise.race` over at most `C` active requests |
| Complete outcome reporting | Three aggregate counters |
| Safe dry run | One in-process loopback HTTP mock |

For `n` recipients, batch size `B`, and concurrency `C`, the implementation
has:

```text
total local work       = O(n)
provider requests      = ceil(n / B)
active recipient state = O(B × C + fixed stream buffers)
active requests        = O(C)
aggregate result state = O(1)
```

That is proportional to the work the assignment asks the sender to perform.
There is no second copy of the Recipient Set, promise per recipient,
per-recipient success history, worker-thread topology, or coordination service.

A simpler sequential loop would reduce code but fail the throughput objective.
An unbounded `Promise.all` would look fast in small tests but move complexity
into uncontrolled memory and socket pressure. The bounded async pipeline is
the smallest design that satisfies both throughput and resource safety.

The project deliberately does **not** introduce a database, durable queue,
distributed workers, scheduler, web service, retry engine, campaign history,
automatic concurrency tuning, or provider-specific domain model. Those become
justified only when requirements such as crash recovery, multiple concurrent
Campaigns, real-provider throttling, or durable audit history are added. Until
then, they would make the solution more complex than the problem.

## How It Works

Open the [interactive architecture visualization](architecture.html) for the
component map and end-to-end pipeline simulation.

```text
CSV file
  → strict streaming parser
  → email validation and name Personalization
  → fixed-size batches
  → bounded concurrency gate
  → reusable Undici HTTP connection pool
  → loopback mock provider
  → constant-space Campaign accounting
  → one JSON Campaign Result
```

The sender does not load the complete Recipient Set or create one promise per
recipient. Active recipient state is bounded by approximately:

```text
batchSize × maxInFlight + fixed stream buffers
```

With the defaults, at most about `50 × 100 = 5,000` recipients are represented
by active provider batches at once. Total processing work grows linearly with
the number of CSV rows, while active pipeline memory remains independent of
the complete Recipient Set size.

The lifecycle also preserves correctness under failure: batches may settle out
of order, but every admitted batch reaches one terminal result; fatal CSV input
stops new admission and drains active work; timeouts fail locally without an
unsafe retry; and the final invariant is always:

```text
attempted = accepted + failed
```

## What Was Built and Proven

The project includes:

- an operator Campaign CLI with strict option validation and machine-readable
  output;
- a strict streaming CSV reader with email validation and name fallback;
- fixed-size batching and bounded out-of-order submission;
- a reusable Undici HTTP connection pool;
- a configurable loopback mock behind the same provider boundary;
- constant-space Campaign accounting and resilient cleanup;
- a bounded-memory synthetic Recipient Set generator;
- process-level and integration tests for success and failure behavior; and
- provisional and post-hardening million-recipient benchmark harnesses.

The post-hardening benchmark produced this Campaign Result at the default
concurrency:

```json
{
  "attempted": 1000000,
  "accepted": 1000000,
  "failed": 0,
  "elapsedMs": 47483
}
```

Higher concurrency improved local loopback throughput at a memory cost:

| Maximum in flight | Median time | Recipients/second | Peak RSS |
|---:|---:|---:|---:|
| 25 | 176.6 s | 5,663 | 135.8 MB |
| 50 | 90.2 s | 11,084 | 136.2 MB |
| 100 | 47.5 s | 21,060 | 146.4 MB |
| 200 | 24.7 s | 40,415 | 213.4 MB |
| 400 | 13.8 s | 72,427 | 279.9 MB |

Every measured run attempted and accepted exactly 1,000,000 recipients, had
zero failures, and respected its configured concurrency. The
[complete benchmark report](docs/final-million-recipient-benchmark.md) records
the environment, repetitions, CPU, heap, event-loop telemetry, slow-tail
scenario, and provisional comparisons.

These remain local mock results. They are not AWS SES, SendGrid,
inbox-delivery, quota, or internet-performance claims.

## Input

Provide a UTF-8 CSV with an `email` column and an optional `name` column:

```csv
email,name
ada@example.com,Ada
grace@example.com,Grace
nameless@example.com,
```

An empty name uses the canonical Personalization fallback `there`.

The parser is deliberately strict. Malformed CSV is fatal because row
boundaries are no longer trustworthy. A structurally valid row with an
obviously malformed email is counted as a failed recipient while unrelated
rows continue.

The Recipient Set is assumed to be trusted, unique, consented, and already
filtered for suppression and eligibility. Those responsibilities are outside
this focused sender.

## Quick Start

Requirements:

- Node.js 22 or newer
- npm

Install, verify, and build:

```powershell
npm install
npm run typecheck
npm run build
npm test
```

Run a Campaign:

```powershell
npm run campaign -- `
  --input recipients.csv `
  --template promotion-2026
```

Successful standard output contains exactly one JSON Campaign Result:

```json
{"attempted":3,"accepted":3,"failed":0,"elapsedMs":241}
```

Diagnostics are written to standard error. The command exits:

- `0` when every recipient receives Provider Acceptance;
- `1` when any row is invalid, any provider batch fails or times out, or a
  fatal input/infrastructure error occurs.

Even on fatal input, the sender drains already-admitted work and prints the
accounting for everything that reached a terminal outcome before exiting.

## Project Layout

```text
src/
├── benchmark/   final and provisional benchmark harnesses
├── campaign/    lifecycle coordination and aggregate accounting
├── cli/         operator Campaign command
├── generator/   streaming synthetic Recipient Set generation
├── provider/    HTTP adapter, mock provider, bounded submission
└── recipient/   strict CSV reading, validation, Personalization, batching

test/
└── ...          focused and process-level Vitest coverage

docs/
└── ...          benchmark evidence, assumptions, RFC, and design documents
```

## Command Options

| Option | Required | Default | Constraint |
|---|---:|---:|---|
| `--input` | Yes | — | Path to the recipient CSV |
| `--template` | Yes | — | Campaign Template identifier |
| `--batch-size` | No | `50` | Positive safe integer |
| `--max-in-flight` | No | `100` | Positive safe integer |
| `--request-timeout-ms` | No | `30000` | Positive safe integer |
| `--provider-latency-ms` | No | `200` | Nonnegative safe integer |
| `--failure-rate` | No | `0` | Number from `0` through `1` |

Unknown options and invalid values are rejected before a Campaign starts.

The latency and failure-rate options configure only the bundled mock provider.
They are useful for exercising timeout and failure behavior without contacting
an external service.

### Why These Defaults Use an SES-Style Profile

The [campaign assumptions](docs/campaign-sender-assumptions.md) use Amazon SES
as the likely future provider profile:

- `batchSize=50` follows the project's assumption about the maximum number of
  personalized destinations in one SES-style bulk request;
- `maxInFlight=100` is a client-side starting hypothesis, not an SES limit;
- `providerLatencyMs=200` is a synthetic latency assumption used to estimate
  required concurrency, not measured SES latency; and
- `requestTimeoutMs=30000` is a conservative local client deadline that avoids
  retrying an uncertain remote outcome.

Under those assumptions, 100 concurrent requests at 200 ms average latency
would theoretically sustain about 500 bulk requests per second, or 25,000
recipients per second at 50 recipients per request. The measured local result
was about 21,060 recipients per second.

That calculation assumes an SES account is out of the sandbox and has daily
and per-second quotas high enough for the Campaign. This repository has not
provisioned or tested those quotas, measured SES network latency, implemented
SES throttling behavior, or integrated SES credentials. A real SES adapter
must re-benchmark concurrency against the account's actual quotas and observed
latency before sending to customers.

## Generate Safe Synthetic Recipients

The generator creates unique `@maildrop.cc` recipients using bounded active
memory. Generate a one-million-row local fixture with:

```powershell
npm run build
node --input-type=module -e "import { generateRecipients } from './dist/src/generator/generate-recipients.js'; await generateRecipients({ count: 1000000, outputPath: 'recipients.csv' })"
```

Generated recipient CSV files are ignored by Git.

`@maildrop.cc` addresses generated by this project are authorized only for the
bundled loopback mock. Never submit them—or any benchmark fixture—to a real
email provider.

## Reproduce the Final Benchmark

The million-recipient benchmark is intentionally excluded from `npm test`.
It generates and deletes its own temporary fixture, performs one warm-up and
three measured runs at concurrency 25, 50, 100, 200, and 400, then runs a
deterministic slow-tail scenario.

Expect the complete benchmark to take several minutes:

```powershell
npm run benchmark:final
```

For a small harness check:

```powershell
$env:FINAL_BENCHMARK_RECIPIENT_COUNT = "1000"
$env:FINAL_BENCHMARK_REPETITIONS = "1"
$env:FINAL_BENCHMARK_CONCURRENCIES = "25"
npm run benchmark:final
```

Clear those variables before running the final million-recipient defaults.

## Correctness and Failure Behavior

The Campaign lifecycle guarantees:

- every structurally parsed row increments `attempted`;
- `attempted` always equals `accepted + failed`;
- every valid recipient enters exactly one provider batch;
- batches may complete out of order without losing recipients;
- active HTTP submissions never exceed `maxInFlight`;
- a timeout fails the affected batch locally and is not retried;
- isolated validation and provider failures do not block unrelated work;
- fatal CSV input stops new admission but drains admitted work;
- every response body is consumed so pooled connections can be reused; and
- provider and mock resources close on success and failure.

The automated suite exercises parsing, validation, Personalization, batching,
accounting, concurrency, HTTP behavior, timeouts, fatal-input draining,
cleanup, and the compiled operator CLI.

## Production Readiness

This repository contains a production-shaped, performance-validated sender
core. It is not yet a production email platform.

Before sending to real customers, integrate and validate:

- a real provider adapter and provider sandbox;
- provider quotas, throttling, and rate-limit behavior;
- authentication and secret management;
- idempotency and safe retry policy;
- durable Campaign state, restart, and resume;
- consent, suppression, unsubscribe, bounce, and complaint handling;
- production metrics, alerting, audit records, and operational controls; and
- privacy, security, and deployment reviews.

The local benchmark proves that this client can stream, personalize, batch,
submit, and account for one million synthetic recipients efficiently. It does
not prove that an external provider will accept the same rate or that messages
will reach inboxes.

## Project Documents

Start with these documents to understand what was requested and how the
solution was designed:

- [Product Requirements Document](.scratch/high-throughput-email-campaign/PRD.md) —
  original problem, scope, acceptance requirements, and non-goals.
- [Implementation RFC](docs/plans/RFC.md) — architecture, contracts, failure
  semantics, benchmark method, and implementation sequence.
- [Interactive Architecture Visualization](architecture.html) — visual
  component map and Campaign pipeline simulation.
- [Campaign Sender Assumptions](docs/campaign-sender-assumptions.md) — trusted
  Recipient Set, SES-style planning profile, timeout policy, and scope
  assumptions.
- [Domain Context](CONTEXT.md) — canonical language for Campaign, Recipient
  Set, Personalization, Provider Acceptance, and Campaign Result.
- [Implementation Tickets](.scratch/high-throughput-email-campaign/issues/) —
  the incremental work items used to build and verify the sender.

Detailed supporting design:

- [Requirements](docs/plans/supporting-docs/REQUIREMENTS.md)
- [Architecture](docs/plans/supporting-docs/ARCHITECTURE.md)
- [Interface Contracts](docs/plans/supporting-docs/INTERFACE.md)
- [Data Model](docs/plans/supporting-docs/DATA-MODEL.md)
- [Benchmark Contract](docs/plans/supporting-docs/BENCHMARK.md)
- [Optimization Boundaries](docs/plans/supporting-docs/OPTIMIZATIONS.md)
- [Decision Brainstorm](docs/plans/supporting-docs/BRAINSTORM.md)

Recorded performance evidence:

- [Provisional 100,000-Recipient Benchmark](docs/provisional-healthy-path-benchmark.md)
- [Provisional 1,000,000-Recipient Scale Check](docs/million-recipient-healthy-path-benchmark.md)
- [Post-Hardening 1,000,000-Recipient Benchmark](docs/final-million-recipient-benchmark.md)
