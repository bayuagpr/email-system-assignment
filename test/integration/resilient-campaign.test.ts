import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { runCampaign } from "../../src/campaign/run-campaign.js"
import type {
  CampaignConfig,
  ProviderBatch,
} from "../../src/domain/types.js"
import { HttpProvider } from "../../src/provider/http-provider.js"
import {
  startMock,
  stopMock,
  type MockHandle,
} from "../../src/provider/mock-provider.js"
import type { ProviderAdapter } from "../../src/provider/submit-batches.js"

// Temp directories and mock servers created per test, cleaned in afterEach.
const temporaryDirectories: string[] = []
const mockHandles: MockHandle[] = []

afterEach(async () => {
  await Promise.all(mockHandles.splice(0).map(stopMock))
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("resilient Campaign lifecycle", () => {
  it("continues after isolated failures and sends fallback Personalization", async () => {
    // Case: an invalid row and one failed provider request inside an
    //   otherwise healthy run.
    // Steps: three rows (one invalid, one blank name, one named); the mock
    //   fails the first request via the scripted random values and accepts
    //   the second.
    // Assert: the invalid row and the failed batch count as failed, the
    //   second batch is accepted with its own name, the blank name falls
    //   back to "there", and the provider is closed at the end.
    const inputPath = await recipientSet([
      "email,name",
      "not-an-email,Invalid",
      "ada@example.com,",
      "grace@example.com,Grace",
    ])
    // Fail the first provider request and accept the second deterministically.
    const randomValues = [0, 1]
    const mock = await testMock({
      failureRate: 0.5,
      random: () => randomValues.shift() ?? 1,
    })
    const httpProvider = new HttpProvider(mock.endpoint, 1)
    let providerClosed = false
    const provider: ProviderAdapter = {
      submitBatch: (batch, options) =>
        httpProvider.submitBatch(batch, options),
      async close() {
        await httpProvider.close()
        providerClosed = true
      },
    }

    const result = await runCampaign(campaignConfig(inputPath), provider)

    expect(result).toEqual({
      attempted: 3,
      accepted: 1,
      failed: 2,
      elapsedMs: expect.any(Number),
    })
    expect(mock.receivedBatches()).toEqual([
      {
        templateId: "promotion-2026",
        recipients: [
          { email: "ada@example.com", resolvedName: "there" },
        ],
      },
      {
        templateId: "promotion-2026",
        recipients: [
          { email: "grace@example.com", resolvedName: "Grace" },
        ],
      },
    ])
    expect(providerClosed).toBe(true)
  })

  it("counts a timed-out batch as failed while an unrelated batch succeeds", async () => {
    // Case: one slow batch times out while a fast unrelated batch succeeds.
    // Steps: two single-recipient batches in flight; the first mock request
    //   takes 250ms against a 100ms timeout, the second returns immediately.
    // Assert: the timed-out batch counts as failed, the other as accepted,
    //   and both requests were made exactly once (no retry, no blocking).
    const inputPath = await recipientSet([
      "email,name",
      "slow@example.com,Slow",
      "fast@example.com,Fast",
    ])
    const mock = await testMock({
      // Completion order proves one timeout does not block an unrelated batch.
      latencyMs: (_batch, requestNumber) =>
        requestNumber === 1 ? 250 : 0,
    })
    const provider = new HttpProvider(mock.endpoint, 2)
    const config = campaignConfig(inputPath)
    config.maxInFlight = 2
    config.requestTimeoutMs = 100

    const result = await runCampaign(config, provider)

    expect(result).toEqual({
      attempted: 2,
      accepted: 1,
      failed: 1,
      elapsedMs: expect.any(Number),
    })
    expect(mock.requestCount()).toBe(2)
  })

  it("drains admitted work before reporting fatal CSV corruption", async () => {
    // Case: the CSV turns malformed after one valid row.
    // Steps: batchSize 2 keeps the valid row buffered when the unterminated
    //   quote on the next row fails the parse.
    // Assert: the run throws CampaignRunError, yet the buffered row was still
    //   submitted and accepted first (drain-before-fail), and the input file
    //   is deletable afterwards — proof the read stream was closed.
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
      'grace@example.com,"unterminated',
    ])
    const mock = await testMock({ latencyMs: 30 })
    const provider = new HttpProvider(mock.endpoint, 2)
    const config = campaignConfig(inputPath)
    config.maxInFlight = 2
    // Keep the valid row buffered when the following malformed row is read.
    config.batchSize = 2

    await expect(runCampaign(config, provider)).rejects.toMatchObject({
      name: "CampaignRunError",
      result: {
        attempted: 1,
        accepted: 1,
        failed: 0,
        elapsedMs: expect.any(Number),
      },
      cause: expect.any(Error),
    })
    expect(mock.requestCount()).toBe(1)
    // An open read handle would fail this delete (especially on Windows).
    await expect(rm(inputPath)).resolves.toBeUndefined()
  })

  it("preserves the fatal input error when provider cleanup also fails", async () => {
    // Case: provider cleanup throws while a fatal CSV error is in flight.
    // Steps: same corrupt input as above, but provider.close also fails.
    // Assert: the original CSV error stays the cause (a cleanup error never
    //   replaces it) and the partial accounting is still attached.
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
      'grace@example.com,"unterminated',
    ])
    const mock = await testMock({ latencyMs: 10 })
    const httpProvider = new HttpProvider(mock.endpoint, 2)
    const provider: ProviderAdapter = {
      submitBatch: (batch, options) =>
        httpProvider.submitBatch(batch, options),
      async close() {
        await httpProvider.close()
        // Layer a cleanup failure over the CSV failure to verify precedence.
        throw new Error("provider cleanup failed")
      },
    }
    const config = campaignConfig(inputPath)
    config.maxInFlight = 2

    await expect(runCampaign(config, provider)).rejects.toMatchObject({
      name: "CampaignRunError",
      cause: {
        code: "CSV_QUOTE_NOT_CLOSED",
      },
      result: {
        attempted: 1,
        accepted: 1,
        failed: 0,
        elapsedMs: expect.any(Number),
      },
    })
  })
})

/** Write lines as a temp recipients.csv and return its path. */
async function recipientSet(lines: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "resilient-campaign-"))
  temporaryDirectories.push(directory)
  const inputPath = join(directory, "recipients.csv")
  await writeFile(inputPath, lines.join("\n"))
  return inputPath
}

/** Fast deterministic config; each test tweaks the knobs it exercises. */
function campaignConfig(inputPath: string): CampaignConfig {
  return {
    inputPath,
    templateId: "promotion-2026",
    batchSize: 1,
    maxInFlight: 1,
    requestTimeoutMs: 1_000,
    providerLatencyMs: 0,
    failureRate: 0,
  }
}

/** Start the mock with optional scripted randomness/latency; register cleanup. */
async function testMock(options: {
  failureRate?: number
  random?: () => number
  latencyMs?: number | ((batch: ProviderBatch, requestNumber: number) => number)
} = {}): Promise<MockHandle> {
  const mock = await startMock({
    templateId: "promotion-2026",
    latencyMs: options.latencyMs ?? 0,
    failureRate: options.failureRate ?? 0,
    ...(options.random === undefined ? {} : { random: options.random }),
  })
  mockHandles.push(mock)
  return mock
}
