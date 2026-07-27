# Requirements

## Why

One technical campaign operator needs to attempt a single promotional Campaign for a trusted Recipient Set of 1,000,000 customers as quickly as reasonably possible. The message is shared, while each recipient receives name Personalization. Completion is measured at Provider Acceptance because inbox delivery occurs beyond the sender's boundary and cannot be proven by this system.

The design must demonstrate the throughput techniques that matter at this scale without becoming a production campaign platform. Correct accounting, bounded resource use, and continued progress after isolated failures take precedence over achieving an artificial benchmark time.

The scope deliberately excludes eligibility and lifecycle responsibilities already owned upstream or by the provider. Adding compliance enforcement, durable recovery, analytics, or distributed execution would obscure the focused sending pipeline and introduce requirements that this demonstration does not need.

## How

The requirements were proposed from the existing campaign context and then explicitly confirmed by the user. No unresolved requirements remain in this letter.

The default performance scenario uses:

- 1,000,000 recipients;
- 50 recipients per provider request;
- 100 concurrent provider requests; and
- 200 ms simulated provider latency.

This creates 20,000 requests in 200 idealized concurrency waves:

```text
requests = 1,000,000 / 50 = 20,000
waves = 20,000 / 100 = 200
ideal duration = 200 × 0.2 seconds = 40 seconds
ideal throughput = (100 / 0.2) × 50 = 25,000 recipients/second
```

Forty seconds is therefore a theoretical lower-bound expectation for the local simulation, not a hard acceptance threshold. Actual elapsed time includes parsing, serialization, scheduling, connection, mock-processing, and pipeline-drain overhead.

Forty seconds is also not an architectural ceiling. If the provider and local environment sustain higher rates, the sender may use greater bounded concurrency:

| Idealized duration | Maximum in-flight requests | Required request rate | Required recipient rate |
|---:|---:|---:|---:|
| 40 seconds | 100 | 500 requests/second | 25,000 recipients/second |
| 30 seconds | 134 | about 667 requests/second | about 33,333 recipients/second |
| 20 seconds | 200 | 1,000 requests/second | 50,000 recipients/second |
| 10 seconds | 400 | 2,000 requests/second | 100,000 recipients/second |

These values retain a batch size of 50 and average response latency of 200 ms. They are capacity scenarios, not guaranteed service levels.

For `n` recipients, fixed batch size `B`, and maximum in-flight request count `C`, total parsing and personalization work is Θ(n), provider request count is Θ(n/B), and ideal provider-wait duration is Θ((n/B/C) × latency). The base case processes one recipient with constant local work. Adding one recipient adds constant parsing and personalization work and, after each group of `B`, at most one further request; bounded concurrency changes wall-clock overlap but not total linear work. Thus the linear bound survives as the Recipient Set grows.

Working memory must be O(B × C + fixed stream buffers), independent of `n`. Increasing the Recipient Set therefore increases elapsed time and external file storage, not retained working state. This guarantee assumes configured maximum sizes for each CSV record and relevant field; otherwise one malformed row could consume unbounded memory.

The design should be revisited if campaigns become long-running enough that interruption risk makes resumability necessary, or if real-provider quotas, throttling, and idempotency become part of the product boundary.

## What

### Users and platform

- One technical campaign operator.
- Local Node.js 22 TypeScript CLI.
- Local filesystem access and HTTP access to the bundled mock provider are required.
- Offline operation is not applicable.

### Core functional requirements

1. Accept one trusted, unique Recipient Set as streaming CSV input.
2. Enforce configured maximum CSV record and field sizes.
3. Minimally validate recipient addresses and continue after isolated invalid rows.
4. Apply the canonical missing-name fallback for Personalization.
5. Reference a stored Campaign Template rather than transmitting a full message per recipient.
6. Group recipients into provider batches while preserving order within each batch.
7. Submit batches with bounded concurrency through reusable HTTP connections.
8. Apply a finite timeout to each provider request.
9. Allow concurrent batches to complete independently.
10. Continue unrelated work after isolated recipient or provider failures.
11. Record failed recipients through a bounded, backpressured asynchronous output.
12. Wait for all schedulable requests and failure output to settle.
13. Produce a Campaign Result containing accepted and failed outcomes.
14. Exit deterministically according to complete or partial success.
15. Provide a local HTTP mock provider that exercises the real transport path.
16. Provide a streaming synthetic-recipient generator.

Provider Acceptance is the success boundary. Every valid recipient is attempted once by the sender, but exactly-once delivery is not guaranteed.

### Core non-functional requirements

- Support a Recipient Set of 1,000,000 and preserve bounded working memory for larger sets.
- Keep working memory at O(B × C + fixed stream buffers), independent of total recipient count.
- Keep total processing work Θ(n) over recipient count.
- Overlap parsing, batching, and provider submission.
- Report measured elapsed time.
- Use the 40-second result only as the idealized lower bound for the default local simulation.
- Permit faster bounded-concurrency configurations when both provider and local pipeline benchmarks sustain their required rates.
- Select the lowest concurrency before throughput plateaus or latency, connection errors, or throttling materially worsen.
- Preserve correct recipient accounting and failure records under concurrency.
- Avoid per-recipient console output on the throughput path.

### Included good-to-have controls

- Configurable batch size.
- Configurable maximum in-flight requests.
- Configurable provider latency.
- Configurable provider failure injection.
- Configurable request timeout.

These controls support tuning and testing but do not define the core Campaign behavior.

### Out of scope

- Real-provider integration or credentials.
- Campaign Template provisioning.
- Consent, suppression, unsubscribe, complaint, bounce, or legal-compliance enforcement.
- Runtime deduplication.
- DNS lookup or mailbox verification.
- Automatic retries.
- Resumability or durable recovery.
- Exactly-once delivery.
- Provider quota provisioning or automatic concurrency calibration.
- Browser UI, hosted service, authentication, or multi-user access.
- Database or distributed workers.
- Multiple concurrent Campaigns.
- Historical failure retention.
- Inbox-delivery proof or open, click, bounce, and complaint tracking.
