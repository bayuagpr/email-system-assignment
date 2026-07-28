import { describe, expect, it } from "vitest"
import type { ProviderBatch } from "../../src/domain/types.js"
import { HttpProvider } from "../../src/provider/http-provider.js"
import {
  startMock,
  stopMock,
} from "../../src/provider/mock-provider.js"

describe("HTTP provider", () => {
  it("maps ordered loopback outcomes to Provider Acceptance", async () => {
    // Case: a well-formed batch against the healthy mock.
    // Steps: submit two recipients through the real HTTP adapter.
    // Assert: the adapter maps the provider's ordered outcomes verbatim to a
    //   "completed" result.
    const mock = await startMock({
      templateId: "promotion-2026",
      latencyMs: 0,
      failureRate: 0,
    })
    const provider = new HttpProvider(mock.endpoint, 2)

    try {
      const result = await provider.submitBatch(batch(), {
        timeoutMs: 1_000,
      })

      expect(result).toEqual({
        status: "completed",
        outcomes: ["accepted", "accepted"],
      })
    } finally {
      await provider.close()
      await stopMock(mock)
    }
  })

  it("returns one timed-out outcome without retrying", async () => {
    // Case: the provider is slower than the request timeout.
    // Steps: submit one batch with a 100ms deadline against a 250ms mock.
    // Assert: the result is exactly one "timed-out" status and the mock saw
    //   exactly one request — the adapter never retries.
    const mock = await startMock({
      templateId: "promotion-2026",
      latencyMs: 250,
      failureRate: 0,
    })
    const provider = new HttpProvider(mock.endpoint, 1)

    try {
      // The wide latency margin keeps the no-retry assertion stable under load.
      expect(
        await provider.submitBatch(batch(), { timeoutMs: 100 }),
      ).toEqual({ status: "timed-out" })
      expect(mock.requestCount()).toBe(1)
    } finally {
      await provider.close()
      await stopMock(mock)
    }
  })

  it("waits for active work before closing", async () => {
    // Case: close() is called while a request is still in flight.
    // Steps: start a submission, then immediately close the provider.
    // Assert: the submission still completes normally, close resolves only
    //   after the pool drains, and the mock saw exactly one request.
    const mock = await startMock({
      templateId: "promotion-2026",
      latencyMs: 20,
      failureRate: 0,
    })
    const provider = new HttpProvider(mock.endpoint, 1)

    const submission = provider.submitBatch(batch(), { timeoutMs: 1_000 })
    const closing = provider.close()

    await expect(submission).resolves.toEqual({
      status: "completed",
      outcomes: ["accepted", "accepted"],
    })
    await expect(closing).resolves.toBeUndefined()
    expect(mock.requestCount()).toBe(1)
    await stopMock(mock)
  })
})

/** Two-recipient batch reused across the adapter cases. */
function batch(): ProviderBatch {
  return {
    templateId: "promotion-2026",
    recipients: [
      { email: "ada@example.com", resolvedName: "Ada" },
      { email: "grace@example.com", resolvedName: "Grace" },
    ],
  }
}
