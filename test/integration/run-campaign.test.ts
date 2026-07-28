import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { runCampaign } from "../../src/campaign/run-campaign.js"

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
    const directory = await mkdtemp(join(tmpdir(), "campaign-"))
    temporaryDirectories.push(directory)
    const inputPath = join(directory, "recipients.csv")
    const failurePath = join(directory, "failed-recipients.txt")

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
      failurePath,
    })

    expect(result).toEqual({
      attempted: 3,
      accepted: 3,
      failed: 0,
      elapsedMs: expect.any(Number),
      failurePath,
    })
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(await readFile(failurePath, "utf8")).toBe("")
  })

  it("counts an invalid row as failed while later valid recipients continue", async () => {
    const directory = await mkdtemp(join(tmpdir(), "campaign-"))
    temporaryDirectories.push(directory)
    const inputPath = join(directory, "recipients.csv")
    const failurePath = join(directory, "failed-recipients.txt")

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
      failurePath,
    })

    expect(result).toEqual({
      attempted: 2,
      accepted: 1,
      failed: 1,
      elapsedMs: expect.any(Number),
      failurePath,
    })
  })
})
