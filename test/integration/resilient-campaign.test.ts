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
    const inputPath = await recipientSet([
      "email,name",
      "not-an-email,Invalid",
      "ada@example.com,",
      "grace@example.com,Grace",
    ])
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
    const inputPath = await recipientSet([
      "email,name",
      "slow@example.com,Slow",
      "fast@example.com,Fast",
    ])
    const mock = await testMock({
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
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
      'grace@example.com,"unterminated',
    ])
    const mock = await testMock({ latencyMs: 30 })
    const provider = new HttpProvider(mock.endpoint, 2)
    const config = campaignConfig(inputPath)
    config.maxInFlight = 2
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
    await expect(rm(inputPath)).resolves.toBeUndefined()
  })

  it("preserves the fatal input error when provider cleanup also fails", async () => {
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

async function recipientSet(lines: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "resilient-campaign-"))
  temporaryDirectories.push(directory)
  const inputPath = join(directory, "recipients.csv")
  await writeFile(inputPath, lines.join("\n"))
  return inputPath
}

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
