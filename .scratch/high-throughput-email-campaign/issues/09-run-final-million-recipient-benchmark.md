# Run and document the final million-recipient benchmark

Status: ready-for-agent
Blocked by: 04, 08

## What to build

Run the authoritative million-recipient Campaign benchmark only after the resilient lifecycle and operator command are complete. Compare tuning candidates, verify complete Provider Acceptance accounting, and document the exact timing boundary, operation, and limitations of the local scenario.

## Acceptance criteria

- [ ] Routine verification type-checks, builds, and runs the complete automated test suite without executing the million-recipient benchmark.
- [ ] A small smoke Campaign completes with all recipients attempted and accepted, zero failures, a zero exit status, and an empty failure file.
- [ ] The benchmark generates one million synthetic recipients when needed without committing the generated file.
- [ ] Benchmark runs compare concurrency values 25, 50, 100, 200, and 400.
- [ ] Each run captures the JSON Campaign Result and derives recipients per second from its measured elapsed time.
- [ ] Healthy runs preserve `attempted = accepted = 1,000,000` and `failed = 0`.
- [ ] Excessive concurrency is rejected when throughput plateaus, latency rises sharply, or connection errors appear.
- [ ] Documentation gives exact setup, validation, generation, Campaign, and benchmark commands.
- [ ] Documentation distinguishes the earlier provisional benchmark from this authoritative acceptance run.
- [ ] Documentation states that the mock is not an AWS SES or inbox-delivery performance claim and that generated recipients must never reach a real provider.
- [ ] Final review confirms bounded memory and concurrency, connection reuse, complete failure output, no retries, and no unrelated platform scope.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`perf(01-09): verify million-recipient Campaign`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
