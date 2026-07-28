# Run and document the post-hardening million-recipient benchmark

Status: ready-for-agent
Blocked by: 04, 08

## What to build

Rerun the million-recipient healthy path after input, accounting, lifecycle, and operator hardening. Compare it with the recorded pre-hardening baseline, measure client resource usage, compare tuning candidates, verify complete Provider Acceptance accounting, and document the exact timing boundary and limitations of the local scenario.

This is final acceptance for the original local dry-run assignment. It is not production-provider capacity evidence.

## Acceptance criteria

- [ ] Routine verification type-checks, builds, and runs the complete automated test suite without executing the million-recipient benchmark.
- [ ] A small smoke Campaign completes with all recipients attempted and accepted, zero failures, and a zero exit status.
- [ ] The benchmark generates one million synthetic recipients when needed without committing the generated file.
- [ ] Benchmark runs compare concurrency values 25, 50, 100, 200, and 400.
- [ ] Each run captures the JSON Campaign Result and derives recipients per second from its measured elapsed time.
- [ ] Healthy runs preserve `attempted = accepted = 1,000,000` and `failed = 0`.
- [ ] Each run records peak RSS, peak heap used, process CPU time, event-loop delay, and peak active provider requests.
- [ ] The report records Node.js version, operating system, CPU model/core count, and total memory.
- [ ] The fixed 200 ms scenario is repeated enough to distinguish a stable result from a one-off run; aggregate comparisons use a documented median or best-of rule.
- [ ] Results compare the post-hardening run with the recorded pre-hardening 100,000 and 1,000,000 healthy-path baselines.
- [ ] A separate deterministic latency-variation scenario checks scheduler behavior under a reproducible slow tail without claiming to model a real provider.
- [ ] Excessive concurrency is rejected when throughput plateaus, latency rises sharply, or connection errors appear.
- [ ] Documentation gives exact setup, validation, generation, Campaign, and benchmark commands.
- [ ] Documentation distinguishes the earlier provisional benchmarks from this post-hardening local acceptance run.
- [ ] Documentation states that the mock is not an AWS SES or inbox-delivery performance claim and that generated recipients must never reach a real provider.
- [ ] Final review confirms bounded memory and concurrency, connection reuse, complete accounting, no retries, and no unrelated platform scope.

## Commit

After all acceptance criteria pass, create exactly one ticket-scoped commit:

`perf(01-09): verify million-recipient Campaign`

Do not include work owned by another ticket.

## Source

Derived from the High-Throughput Email Campaign Sender PRD and implementation RFC.

## Comments
