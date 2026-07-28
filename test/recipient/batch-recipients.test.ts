import { describe, expect, it } from "vitest"
import type { PreparedRecipient } from "../../src/domain/types.js"
import { batchRecipients } from "../../src/recipient/batch-recipients.js"

describe("batch Recipients", () => {
  it("preserves order in full and final partial batches", async () => {
    // Case: three recipients with a batch size of two.
    // Steps: stream ada, grace, margaret through batchRecipients.
    // Assert: one full batch (ada, grace) then the final partial batch
    //   (margaret), input order preserved.
    const batches = await collect(
      batchRecipients(
        items(
          recipient("ada"),
          recipient("grace"),
          recipient("margaret"),
        ),
        2,
        "promotion-2026",
      ),
    )

    expect(batches).toEqual([
      {
        templateId: "promotion-2026",
        recipients: [recipient("ada"), recipient("grace")],
      },
      {
        templateId: "promotion-2026",
        recipients: [recipient("margaret")],
      },
    ])
  })
})

/** PreparedRecipient whose email derives from its bare name. */
function recipient(name: string): PreparedRecipient {
  return {
    email: `${name}@example.com`,
    resolvedName: name,
  }
}

/** Async iterable over plain values, for feeding generator pipelines. */
async function* items<T>(...values: T[]): AsyncIterable<T> {
  yield* values
}

/** Drain an async iterable into an array. */
async function collect<T>(values: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = []
  for await (const value of values) collected.push(value)
  return collected
}
