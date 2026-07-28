import { describe, expect, it } from "vitest"
import {
  prepareRecipient,
  prepareRecipients,
} from "../../src/recipient/prepare-recipient.js"

describe("prepare Recipient", () => {
  it("prepares a valid named recipient", () => {
    // Case: a valid row with untrimmed whitespace.
    // Steps: prepare one input.
    // Assert: email and name come back trimmed; no fallback was used.
    expect(
      prepareRecipient({ email: "  ada@example.com  ", name: "  Ada  " }),
    ).toEqual({
      status: "prepared",
      recipient: { email: "ada@example.com", resolvedName: "Ada" },
      usedNameFallback: false,
    })
  })

  it("uses the canonical Personalization for a blank name", () => {
    // Case: a whitespace-only name.
    // Steps: prepare one input.
    // Assert: the canonical "there" fallback is applied and flagged as used.
    expect(
      prepareRecipient({ email: "ada@example.com", name: "   " }),
    ).toEqual({
      status: "prepared",
      recipient: { email: "ada@example.com", resolvedName: "there" },
      usedNameFallback: true,
    })
  })

  it("rejects an obviously malformed email address", () => {
    // Case: an email that cannot match even the simple shape check.
    // Steps: prepare one input.
    // Assert: status "invalid" keeps the offending value as rawEmail.
    expect(
      prepareRecipient({ email: "not-an-email", name: "Ada" }),
    ).toEqual({
      status: "invalid",
      rawEmail: "not-an-email",
    })
  })

  it("rejects an oversized email field", () => {
    // Case: an email one byte over the limit (309 + "@example.com" = 321 > 320).
    // Steps: prepare one input.
    // Assert: rejected as invalid, raw email preserved.
    expect(
      prepareRecipient({
        email: `${"a".repeat(309)}@example.com`,
        name: "Ada",
      }),
    ).toEqual({
      status: "invalid",
      rawEmail: `${"a".repeat(309)}@example.com`,
    })
  })

  it("rejects an oversized name field", () => {
    // Case: a name just over the byte limit ("é" is 2 UTF-8 bytes, so
    //   513 × 2 = 1026 > 1024).
    // Steps: prepare one input.
    // Assert: rejected as invalid.
    expect(
      prepareRecipient({
        email: "ada@example.com",
        name: "é".repeat(513),
      }),
    ).toEqual({
      status: "invalid",
      rawEmail: "ada@example.com",
    })
  })

  it("emits one preparation outcome per parsed row and continues after invalid input", async () => {
    // Case: a stream mixing an invalid row with a valid one.
    // Steps: prepare two rows through the streaming wrapper.
    // Assert: one outcome per row, in order; the invalid row does not stop
    //   the valid one from being prepared with the name fallback.
    expect(
      await collect(
        prepareRecipients(
          items(
            { email: "not-an-email", name: "Invalid" },
            { email: "grace@example.com", name: "" },
          ),
        ),
      ),
    ).toEqual([
      { status: "invalid", rawEmail: "not-an-email" },
      {
        status: "prepared",
        recipient: {
          email: "grace@example.com",
          resolvedName: "there",
        },
        usedNameFallback: true,
      },
    ])
  })
})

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
