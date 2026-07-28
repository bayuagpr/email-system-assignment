import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { runCampaign } from "../../src/campaign/run-campaign.js"

// Temp directories created by each test, removed in afterEach.
const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("run Campaign", () => {
  it("streams one Recipient Set through the loopback HTTP provider", async () => {
    // Case: happy path through the real HTTP adapter against the local mock.
    // Steps: three valid rows, one recipient per batch, two in flight.
    // Assert: all three attempted and accepted, none failed, and elapsedMs
    //   is a real non-negative measurement.
    const directory = await mkdtemp(join(tmpdir(), "campaign-"))
    temporaryDirectories.push(directory)
    const inputPath = join(directory, "recipients.csv")

    await writeFile(
      inputPath,
      [
        "email,name",
        "ada@example.com,Ada",
        "grace@example.com,Grace",
        "margaret@example.com,Margaret",
      ].join("\n"),
    )

    const result = await runCampaign({
      inputPath,
      templateId: "promotion-2026",
      batchSize: 1,
      maxInFlight: 2,
      requestTimeoutMs: 1_000,
      providerLatencyMs: 0,
      failureRate: 0,
    })

    expect(result).toEqual({
      attempted: 3,
      accepted: 3,
      failed: 0,
      elapsedMs: expect.any(Number),
    })
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
  })

  it("counts an invalid row as failed while later valid recipients continue", async () => {
    // Case: a malformed email row ahead of a valid one.
    // Steps: run a two-row CSV through the campaign.
    // Assert: the invalid row is attempted + failed without provider work,
    //   and the valid row behind it is still submitted and accepted.
    const directory = await mkdtemp(join(tmpdir(), "campaign-"))
    temporaryDirectories.push(directory)
    const inputPath = join(directory, "recipients.csv")

    await writeFile(
      inputPath,
      [
        "email,name",
        "not-an-email,Invalid",
        "grace@example.com,Grace",
      ].join("\n"),
    )

    const result = await runCampaign({
      inputPath,
      templateId: "promotion-2026",
      batchSize: 1,
      maxInFlight: 1,
      requestTimeoutMs: 1_000,
      providerLatencyMs: 0,
      failureRate: 0,
    })

    expect(result).toEqual({
      attempted: 2,
      accepted: 1,
      failed: 1,
      elapsedMs: expect.any(Number),
    })
  })
})
