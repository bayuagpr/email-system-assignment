import { describe, expect, it } from "vitest"
import {
  prepareRecipient,
  prepareRecipients,
} from "../../src/recipient/prepare-recipient.js"

describe("prepare Recipient", () => {
  it("prepares a valid named recipient", () => {
    expect(
      prepareRecipient({ email: "  ada@example.com  ", name: "  Ada  " }),
    ).toEqual({
      status: "prepared",
      recipient: { email: "ada@example.com", resolvedName: "Ada" },
      usedNameFallback: false,
    })
  })

  it("uses the canonical Personalization for a blank name", () => {
    expect(
      prepareRecipient({ email: "ada@example.com", name: "   " }),
    ).toEqual({
      status: "prepared",
      recipient: { email: "ada@example.com", resolvedName: "there" },
      usedNameFallback: true,
    })
  })

  it("rejects an obviously malformed email address", () => {
    expect(
      prepareRecipient({ email: "not-an-email", name: "Ada" }),
    ).toEqual({
      status: "invalid",
      rawEmail: "not-an-email",
    })
  })

  it("rejects an oversized email field", () => {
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

async function* items<T>(...values: T[]): AsyncIterable<T> {
  yield* values
}

async function collect<T>(values: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = []
  for await (const value of values) collected.push(value)
  return collected
}
