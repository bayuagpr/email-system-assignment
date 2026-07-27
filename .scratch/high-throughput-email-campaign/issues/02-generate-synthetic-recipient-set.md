# Generate a synthetic Recipient Set

Status: ready-for-agent
Blocked by: 01

## What to build

Provide a streaming generator that creates reproducible Recipient Sets for performance work without retaining the complete fixture in memory. Generated recipients are unique and explicitly restricted to the local mock provider.

## TDD approach

Use red–green cycles through the public generator API and its observable CSV output. Add one behavior at a time—header, requested row count, zero-padded values, uniqueness, and backpressure-safe completion—using small fixtures with literal expected rows. Do not assert private buffering or internal stream calls.

## Acceptance criteria

- [ ] The generator accepts a recipient count and output destination.
- [ ] Output contains the `email,name` header and the requested number of unique, zero-padded recipients.
- [ ] Generation honors writable backpressure and uses bounded active memory.
- [ ] Generated addresses use the `@maildrop.cc` domain and are clearly identified as local-mock-only data.
- [ ] Generated Recipient Sets and build artifacts are excluded from source control.
- [ ] Tests verify row count, formatting, uniqueness, and bounded streaming behavior using a small fixture.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-02): generate synthetic Recipient Sets`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
