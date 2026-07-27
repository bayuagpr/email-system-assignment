# Validate and personalize streamed Recipient Sets

Status: ready-for-agent
Blocked by: 01

## What to build

Allow an operator to supply a strict streaming CSV Recipient Set whose rows are validated and personalized independently. Valid recipients continue through fixed-size batches, missing names use the canonical `there` Personalization, isolated invalid rows do not block later work, and structurally unsafe CSV stops further scheduling.

## TDD approach

Use red–green cycles through the public recipient-preparation, CSV-source, and batching APIs. Drive each rule with a focused example using independent literal expectations: valid preparation, `there` Personalization, invalid email rejection, quoted CSV, fatal corruption, full batches, and a final partial batch. Do not test parser configuration or local arrays directly.

## Acceptance criteria

- [ ] CSV input supports an `email` column, an optional `name` column, quoted fields, UTF-8 BOMs, empty lines, and a valid final line.
- [ ] Input is processed as an asynchronous stream with bounded active memory.
- [ ] Obvious malformed email addresses and oversized fields are rejected locally.
- [ ] Every structurally parsed row is counted as attempted, including locally invalid rows.
- [ ] Empty or whitespace-only names resolve to `there` and are not classified as failures.
- [ ] Valid recipients are emitted exactly once in batches no larger than the configured batch size.
- [ ] Recipient order is preserved within each batch, including the final partial batch.
- [ ] Malformed quoting, inconsistent columns, or an oversized CSV record terminates the source instead of sending untrustworthy data.
- [ ] Focused tests cover validation, Personalization fallback, strict CSV behavior, and final partial batching.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-05): validate and personalize Recipient Sets`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
