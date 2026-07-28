import { describe, expect, it } from "vitest"
import type { ProviderBatch } from "../../src/domain/types.js"
import { HttpProvider } from "../../src/provider/http-provider.js"
import {
  startMock,
  stopMock,
} from "../../src/provider/mock-provider.js"

describe("HTTP provider", () => {
  it("maps ordered loopback outcomes to Provider Acceptance", async () => {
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
    const mock = await startMock({
      templateId: "promotion-2026",
      latencyMs: 250,
      failureRate: 0,
    })
    const provider = new HttpProvider(mock.endpoint, 1)

    try {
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

function batch(): ProviderBatch {
  return {
    templateId: "promotion-2026",
    recipients: [
      { email: "ada@example.com", resolvedName: "Ada" },
      { email: "grace@example.com", resolvedName: "Grace" },
    ],
  }
}
