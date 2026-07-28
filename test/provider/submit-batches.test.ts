import { setTimeout as delay } from "node:timers/promises"
import { describe, expect, it } from "vitest"
import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../../src/domain/types.js"
import {
  submitBatches,
  type BatchSubmitter,
} from "../../src/provider/submit-batches.js"

describe("submit batches", () => {
  it("bounds active requests while yielding every batch as it completes", async () => {
    let active = 0
    let highestActive = 0
    const completionDelay = new Map([
      ["first@example.com", 30],
      ["second@example.com", 5],
      ["third@example.com", 1],
    ])

    const provider: BatchSubmitter = {
      async submitBatch(batch): Promise<ProviderBatchResult> {
        active += 1
        highestActive = Math.max(highestActive, active)
        await delay(completionDelay.get(batch.recipients[0]!.email))
        active -= 1
        return { status: "completed", outcomes: ["accepted"] }
      },
    }

    const observed: string[] = []
    for await (const { batch } of submitBatches(
      batches("first", "second", "third"),
      provider,
      { maxInFlight: 2, timeoutMs: 1_000 },
    )) {
      observed.push(batch.recipients[0]!.email)
    }

    expect(highestActive).toBe(2)
    expect(observed).toEqual([
      "second@example.com",
      "third@example.com",
      "first@example.com",
    ])
  })

  it("releases slots and yields one terminal result for every admitted batch", async () => {
    const provider: BatchSubmitter = {
      async submitBatch(batch): Promise<ProviderBatchResult> {
        const email = batch.recipients[0]!.email
        if (email === "timeout@example.com") {
          await delay(5)
          return { status: "timed-out" }
        }
        if (email === "rejected@example.com") {
          await delay(30)
          throw new Error("provider unavailable")
        }
        await delay(1)
        return { status: "completed", outcomes: ["accepted"] }
      },
    }

    const observed: Array<[string, ProviderBatchResult["status"]]> = []
    for await (const { batch, result } of submitBatches(
      batches("timeout", "rejected", "accepted"),
      provider,
      { maxInFlight: 2, timeoutMs: 10 },
    )) {
      observed.push([batch.recipients[0]!.email, result.status])
    }

    expect(observed).toEqual([
      ["timeout@example.com", "timed-out"],
      ["accepted@example.com", "completed"],
      ["rejected@example.com", "failed"],
    ])
  })
})

async function* batches(...names: string[]): AsyncIterable<ProviderBatch> {
  for (const name of names) {
    yield {
      templateId: "promotion-2026",
      recipients: [
        {
          email: `${name}@example.com`,
          resolvedName: name,
        },
      ],
    }
  }
}
