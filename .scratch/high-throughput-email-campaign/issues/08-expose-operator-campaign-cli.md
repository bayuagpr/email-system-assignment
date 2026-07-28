# Expose the operator Campaign CLI

Status: ready-for-agent
Blocked by: 07

## What to build

Provide one operator command that validates configuration, starts the local mock, runs the resilient Campaign lifecycle, prints exactly one Campaign Result, and always stops the mock.

## TDD approach

Use red–green process tests through the compiled CLI as the public seam. Spawn the command and specify one behavior at a time: required arguments, option validation, RFC defaults, stdout and stderr separation, success and partial-failure exit codes, and mock cleanup. Do not import CLI internals or assert parser implementation details.

## Acceptance criteria

- [ ] The command requires an input CSV and Campaign Template identifier.
- [ ] Default batch size, concurrency, request timeout, mock latency, and failure rate match the RFC.
- [ ] Numeric and range-constrained options reject invalid values, and unknown options are rejected.
- [ ] Standard output contains exactly one JSON Campaign Result; diagnostics use standard error.
- [ ] Complete Provider Acceptance exits zero after cleanup.
- [ ] Any invalid input row, provider failure, timeout, or fatal source error exits nonzero after all possible work and result reporting complete.
- [ ] The loopback mock is stopped on both success and failure.
- [ ] Process-level tests verify argument handling, defaults, output channels, exit statuses, and mock shutdown.

The CLI does not expose failed-address-file configuration. Detailed failure export is deferred and must not complicate the focused operator command.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`feat(01-08): expose operator Campaign CLI`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
