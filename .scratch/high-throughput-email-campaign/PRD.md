# High-Throughput Email Campaign Sender

Status: ready-for-agent

## Problem Statement

The user needs to submit one promotional Campaign for a trusted Recipient Set of 1,000,000 customers as quickly as reasonably possible. Every customer receives the same provider-stored Campaign Template with name Personalization. The solution must demonstrate realistic batching, bounded concurrency, HTTP connection reuse, bounded memory, and non-blocking failure handling without requiring credentials for a real email provider.

Elapsed time matters, but a fast run is only meaningful if every valid recipient is attempted and the Campaign Result distinguishes Provider Acceptance from failure. The demonstration must remain small enough to understand and run locally rather than expanding into a production campaign platform.

## Solution

Build a Node.js 22 TypeScript CLI that starts a local HTTP mock provider, streams a CSV Recipient Set, validates and personalizes each row, groups recipients into SES-style batches, and submits batches through a bounded concurrent HTTP pipeline. The CLI uses a provider-independent stored-template contract while defaulting to an SES-style profile of 50 recipients per batch and 100 requests in flight.

The main benchmark assumes a sufficiently high SES daily quota and send rate, 200 ms provider latency, and no provider failures. These are explicit simulation assumptions rather than claims about real SES performance. All healthy work continues when individual recipients or batches fail. Failed addresses are written through a buffered asynchronous stream to a live plain-text file, and the final Campaign Result reports attempted, accepted, and failed recipients, elapsed time, and the failure-file location.

The project also provides a streaming synthetic Recipient Set generator for one million unique `@maildrop.cc` addresses. Generated recipients are authorized only for the local mock and must never be sent through a real provider.

Delivery uses two benchmark stages. An early provisional benchmark runs after the synthetic generator, batching, connection reuse, and bounded concurrency exist. It uses only valid, fully named recipients, fixed mock latency, and zero failures to test whether the performance architecture is viable. The authoritative one-million-recipient benchmark remains gated on strict input handling, complete Campaign accounting, failure backpressure, resilient lifecycle cleanup, and the operator CLI.

## User Stories

1. As a campaign operator, I want to submit one promotional Campaign to 1,000,000 customers, so that the entire Recipient Set is attempted quickly.
2. As a campaign operator, I want every valid recipient row attempted once, so that concurrency does not silently skip customers.
3. As a campaign operator, I want the sender to distinguish Provider Acceptance from inbox delivery, so that completion has a measurable boundary.
4. As a campaign operator, I want to provide recipients as an `email,name` CSV, so that I can use a simple, portable input format.
5. As a campaign operator, I want CSV rows streamed instead of loaded all at once, so that memory remains bounded for one million recipients.
6. As a campaign operator, I want CSV parsing, batching, and sending to overlap, so that local preparation does not unnecessarily delay Provider Acceptance.
7. As a campaign operator, I want each recipient's name applied as Personalization, so that the shared promotion greets customers individually.
8. As a campaign operator, I want an empty name to resolve to “there,” so that a missing name does not prevent sending.
9. As a campaign operator, I want missing-name recipients counted without being treated as failures, so that valid sends remain successful.
10. As a campaign operator, I want obviously malformed email addresses rejected locally, so that one invalid destination does not contaminate a provider batch.
11. As a campaign operator, I want invalid rows recorded while later valid rows continue, so that isolated input problems do not block throughput.
12. As a campaign operator, I want an unrecoverably corrupted CSV to terminate safely, so that misparsed data is not sent.
13. As a campaign operator, I want already-started provider requests to settle after a fatal parser error, so that their outcomes are not discarded.
14. As a campaign operator, I want a stored Campaign Template referenced by identifier, so that the sender avoids transmitting a complete message body for every customer.
15. As a campaign operator, I want recipient variables sent separately from the Campaign Template, so that the contract maps naturally to bulk templated providers.
16. As a campaign operator, I want batches of 50 recipients by default, so that the demonstration matches the SES personalized bulk limit.
17. As a campaign operator, I want at most 100 provider requests in flight by default, so that the sender achieves high concurrency without creating unbounded promises or sockets.
18. As a campaign operator, I want batch size and concurrency configurable, so that I can benchmark provider and environment capacity without redesigning the sender.
19. As a campaign operator, I want a single reusable HTTP connection pool, so that repeated TCP and TLS setup does not dominate submission time.
20. As a campaign operator, I want response bodies properly consumed, so that provider connections return to the pool.
21. As a campaign operator, I want concurrent batches to complete out of CSV order, so that a slow request does not block unrelated work.
22. As a campaign operator, I want recipient order preserved within each batch, so that provider results can be mapped back to their inputs.
23. As a campaign operator, I want provider errors recorded without stopping unrelated batches, so that failures do not destroy campaign throughput.
24. As a campaign operator, I want timed-out requests treated as failed after 30 seconds, so that one hung request cannot keep the Campaign open forever.
25. As a campaign operator, I want no automatic retries, so that the focused demonstration avoids uncertain duplicate delivery and durable recovery complexity.
26. As a campaign operator, I want every failed email address appended to a live plain-text file, so that I can inspect failures before the Campaign finishes.
27. As a campaign operator, I want failure logging buffered and asynchronous, so that rare failures do not materially reduce healthy-path throughput.
28. As a campaign operator, I want failure-file backpressure honored, so that a provider outage cannot cause unbounded memory growth.
29. As a campaign operator, I want the failure file replaced at the beginning of a run, so that its contents match only the current Campaign Result.
30. As a campaign operator, I want no per-recipient console logging, so that terminal output does not become a throughput bottleneck.
31. As a campaign operator, I want a concise Campaign Result, so that I can quickly see attempted, accepted, and failed counts and elapsed time.
32. As a campaign operator, I want the CLI to exit nonzero after any partial failure, so that automation does not confuse partial acceptance with complete success.
33. As a campaign operator, I want a zero exit code when every valid recipient is accepted and no input row fails, so that successful automation is unambiguous.


## Implementation Decisions

- Implement the sender in TypeScript on Node.js 22. Type-check and compile before the timed Campaign run.
- Expose the demonstration as a single CLI lifecycle that starts the local HTTP mock, sends the Campaign, prints the Campaign Result, and shuts the mock down.
- Accept a streaming CSV with `email` and optional `name` columns. Present recipients to the sending engine as an asynchronous stream so other input adapters could be added without changing the pipeline.
- Treat the Recipient Set as trusted, fixed, consented, and unique. Consent, suppression, bounce, complaint, unsubscribe, DNS, mailbox, and deduplication checks occur upstream.
- Perform only minimal local email syntax validation. Continue after isolated invalid rows, but stop scheduling new batches on an unrecoverable CSV parser error.
- Resolve an empty name to “there” and count fallback usage internally without classifying it as failure.
- Define a provider-independent batch interface containing one stored Campaign Template identifier and per-recipient email and resolved name values.
- Keep Campaign Template provisioning outside the sender and outside the timed run. The mock recognizes configured identifiers; a future provider adapter maps the identifier to its stored-template API.
- Use an SES-style default profile with a batch size of 50 and maximum in-flight request count of 100. Both are CLI-configurable.
- Treat 100 as a tunable starting value, not a universal optimum. With 200 ms average latency it yields a theoretical ceiling of about 500 batch requests or 25,000 recipients per second.
- Determine a real environment's best concurrency by benchmarking increasing values and selecting the lowest value where throughput plateaus, latency rises sharply, connection errors appear, or provider throttling begins.
- Assume the SES account is outside the sandbox and has daily and per-second quotas high enough not to constrain the demonstration. Quota provisioning and sender warm-up are outside scope.
- Use one reusable outbound HTTP connection pool and bounded concurrency. Fully consume or discard every provider response body before returning its connection to the pool.
- Allow concurrent batches to complete independently and out of global CSV order. Preserve order within a batch for result mapping.
- Continue scheduling unrelated work after recipient or provider failures. Do not retry failed or uncertain requests.
- Apply a configurable 30-second total timeout to each provider request. On timeout, record every recipient in that batch as failed and release the concurrency slot.
- Use 30 seconds rather than no timeout because the Campaign must terminate. Reject 5 and 10 seconds as overly aggressive, 60 seconds as unnecessarily slow to drain, and split or adaptive timeouts as excess configuration and complexity.
- Treat a client timeout as an uncertain provider outcome. Without idempotency, the sender cannot prove that a timed-out request was not accepted later.
- Append failed addresses, one per line, to a single asynchronous buffered plain-text stream. Do not print per-recipient errors to the terminal.
- Honor failure-stream backpressure. In a large outage, preserving all failed addresses may slow the sender; dropping records and unbounded memory growth are explicitly rejected.
- Truncate the failure file at Campaign start and wait for it to flush before returning the Campaign Result.
- Do not use a worker thread for failure logging. Asynchronous filesystem streams already keep normal writes off the hot path, and a worker cannot remove the underlying disk-throughput constraint.
- Report only attempted recipients, provider-accepted recipients, failed recipients, total elapsed time, and the failure-file path.
- Exit zero only for full success. Complete all possible work and print the Campaign Result before exiting nonzero for any invalid input row or failed recipient.
- Default the local HTTP mock to 200 ms latency and zero failures. Make latency and failure rate configurable.
- Clearly label mock latency as a benchmark scenario rather than an SES performance claim. The mock does not model internet distance, production TLS overhead, account throttling, or internal provider queues.
- Provide a single Campaign command whose required arguments are the input CSV and Campaign Template identifier. Use the settled batch size, concurrency, and latency as overridable defaults.
- Provide a streaming synthetic-recipient generator with count and output options. Generate unique `customerNNNNNNN@maildrop.cc` addresses and corresponding names.
- Restrict generated `@maildrop.cc` data to the local mock provider. It is not authorized recipient data for a real provider.
- Implement the synthetic generator immediately after the thin HTTP Campaign path so realistic performance input is available early.
- Run a provisional healthy-path benchmark after bounded concurrent submission exists. Use valid, fully named generated recipients, fixed mock latency, and zero injected failures.
- Treat the provisional benchmark as an architecture checkpoint only. It may confirm or reject throughput assumptions, but it cannot establish final Campaign correctness.
- Run the authoritative one-million-recipient benchmark only after strict CSV handling, complete accounting, backpressured failure output, fatal-error draining, cleanup, and operator CLI behavior are verified.

## Testing Decisions

- Prefer one highest-level integration seam: invoke the Campaign pipeline against the real local HTTP mock using a small temporary CSV, then assert the process outcome, Campaign Result, received batches, and failure-file contents.
- Test externally observable behavior rather than internal functions, promise scheduling, stream implementation, or private queue state.
- The primary integration scenario verifies streaming input, default-name Personalization, minimal validation, batching including a final partial batch, bounded concurrent HTTP submission, mixed provider outcomes, continued processing, aggregate counts, failure output, flushing, and exit code.
- Add a fatal-input integration scenario that supplies structurally unrecoverable CSV, verifies no new work is scheduled after the parser failure, allows in-flight work to settle, flushes output, and exits nonzero.
- Add only small focused unit tests where the integration seam would make diagnosis unnecessarily indirect: email syntax validation, missing-name fallback, and final partial-batch construction.
- Test request timeout behavior with a deliberately delayed mock response and verify the affected batch is marked failed while unrelated batches continue.
- Test failure-stream behavior with enough injected failures to exercise backpressure without using one million recipients.
- Keep the one-million-recipient Campaign as an explicit benchmark, not an automated test.
- Keep the provisional benchmark outside routine tests as well; use a smaller generated Recipient Set that is large enough to sustain the configured concurrency.
- Require the final benchmark to preserve `attempted = accepted = 1,000,000` and `failed = 0`; the provisional benchmark does not replace this acceptance condition.
- No prior implementation or test patterns exist in the repository; the new CLI integration seam becomes the project’s prior art.

## Out of Scope

- Real AWS SES, SendGrid, SMTP, or other cloud-provider credentials and adapters.
- Campaign Template creation, editing, validation, or provider provisioning.
- Consent acquisition, suppression lists, unsubscribes, complaints, bounces, and legal compliance enforcement.
- Runtime deduplication of recipient addresses.
- DNS lookup, mailbox verification, or network-based email validation.
- Automatic retries, exponential backoff, idempotency, exactly-once delivery, and durable recovery.
- Resuming an interrupted Campaign.
- Proving actual inbox delivery or tracking opens, clicks, bounces, and complaints.
- Provider quota provisioning, quota discovery, rate limiting, warm-up, and sender-reputation management.
- Automatic concurrency calibration.
- Multiple simultaneous Campaigns or historical failure-file retention.
- A web interface, authentication, database, distributed queue, or multi-process worker architecture.
- Per-recipient success logs, detailed latency telemetry, percentile reporting, dashboards, and production observability.
- Routine automated processing of the one-million-row fixture.
- Sending generated `@maildrop.cc` addresses through a real provider.

## Further Notes

- Provider Acceptance means the provider has acknowledged queueing a personalized message; it does not mean inbox delivery.
- The mock's theoretical throughput with 50 recipients per batch, 100 requests in flight, and 200 ms latency is about 25,000 recipients per second, yielding an idealized Campaign duration near 40 seconds. This is a client-side benchmark expectation, not a provider guarantee.
- A provisional benchmark result describes only the healthy performance path available at that stage. Final claims require the complete resilient Campaign lifecycle and authoritative benchmark.
- A SendGrid-style provider could accept up to 1,000 recipients per request, while the selected SES-style profile uses 50. The engine remains provider-independent so a future adapter can supply a different batch ceiling without redesigning the pipeline.
- The failure file is observable during execution, but buffered writes are not guaranteed durable on disk immediately after each error.
- Domain vocabulary is defined by the repository glossary; implementation constraints and benchmark assumptions are maintained separately from that glossary.

## Comments

- The grilling session concluded with explicit user confirmation that shared understanding had been reached.
- The user approved the highest-level integration testing seam and asked that integration tests receive priority because they provide greater return on investment.
