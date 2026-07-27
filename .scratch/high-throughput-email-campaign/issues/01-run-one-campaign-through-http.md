# Run one Campaign through the real HTTP seam

Status: ready-for-agent
Blocked by: None

## What to build

Establish the thinnest complete Campaign path. An operator can run a Node.js 22 TypeScript command against a small valid Recipient Set, submit one batch to the loopback mock through the provider-independent HTTP boundary, and receive a correct Campaign Result.

The implementation should establish the project's integration-test seam and baseline tooling without introducing production-provider credentials or unrelated platform infrastructure.

## TDD approach

Use red–green cycles through the public Campaign runner against the real loopback HTTP mock. Start with one failing integration example in which a small valid Recipient Set produces Provider Acceptance and a successful Campaign Result, then implement only enough of the end-to-end path to pass. Do not test internal module calls or private resource state.

## Acceptance criteria

- [ ] The project type-checks, builds, and runs on Node.js 22 with automated tests.
- [ ] A small valid `email,name` Recipient Set is consumed without loading the complete input into memory.
- [ ] One batch referencing a Campaign Template is submitted over HTTP to a mock bound only to loopback.
- [ ] The provider response preserves recipient order and is interpreted as Provider Acceptance.
- [ ] A successful run reports matching attempted and accepted counts, zero failed recipients, elapsed time, and a failure-file reference.
- [ ] The mock and outbound HTTP resources close without open-handle warnings.
- [ ] At least one integration test exercises the complete CSV-to-HTTP-to-Campaign-Result path.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-01): establish thin HTTP Campaign path`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
