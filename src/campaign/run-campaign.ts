import { performance } from "node:perf_hooks"
import type {
  CampaignConfig,
  CampaignResult,
  PreparationResult,
  PreparedRecipient,
  ProviderBatch,
} from "../domain/types.js"
import { CampaignAccumulator } from "./campaign-accumulator.js"
import { HttpProvider } from "../provider/http-provider.js"
import {
  startMock,
  stopMock,
  type MockHandle,
} from "../provider/mock-provider.js"
import {
  submitBatches,
  type ProviderAdapter,
} from "../provider/submit-batches.js"
import { batchRecipients } from "../recipient/batch-recipients.js"
import { prepareRecipients } from "../recipient/prepare-recipient.js"
import { readRecipients } from "../recipient/read-recipients.js"

export class CampaignRunError extends Error {
  readonly result: CampaignResult

  constructor(result: CampaignResult, cause: unknown) {
    super("Campaign stopped after a fatal input or infrastructure error", {
      cause,
    })
    this.name = "CampaignRunError"
    this.result = result
  }
}

export async function runCampaign(
  config: CampaignConfig,
  providerOverride: ProviderAdapter | undefined = undefined,
): Promise<CampaignResult> {
  const accounting = new CampaignAccumulator()
  let mock: MockHandle | undefined
  let provider: ProviderAdapter | undefined
  let startedAt: number | undefined
  let result: CampaignResult | undefined
  let primaryError: unknown

  try {
    if (providerOverride) {
      provider = providerOverride
    } else {
      mock = await startMock({
        templateId: config.templateId,
        latencyMs: config.providerLatencyMs,
        failureRate: config.failureRate,
      })
      provider = new HttpProvider(mock.endpoint, config.maxInFlight)
    }
    const providerClient = provider
    startedAt = performance.now()

    for await (const { batch, result } of submitBatches(
      campaignBatches(config, (preparation) => {
        accounting.recordPreparation(preparation)
      }),
      providerClient,
      {
        maxInFlight: config.maxInFlight,
        timeoutMs: config.requestTimeoutMs,
      },
    )) {
      accounting.recordBatch(batch, result)
    }

    result = accounting.toCampaignResult(
      Math.max(0, Math.round(performance.now() - startedAt)),
    )
  } catch (error) {
    primaryError = error
    result = accounting.toCampaignResult(
      startedAt === undefined
        ? 0
        : Math.max(0, Math.round(performance.now() - startedAt)),
    )
  }

  let cleanupError: unknown
  try {
    if (provider) await provider.close()
  } catch (error) {
    cleanupError = error
  }
  try {
    if (mock) await stopMock(mock)
  } catch (error) {
    cleanupError ??= error
  }

  if (primaryError !== undefined) {
    throw new CampaignRunError(result, primaryError)
  }
  if (cleanupError !== undefined) {
    throw new CampaignRunError(result, cleanupError)
  }

  return result
}

export async function* campaignBatches(
  config: Pick<
    CampaignConfig,
    "inputPath" | "templateId" | "batchSize"
  >,
  recordPreparation: (result: PreparationResult) => void = () => {},
): AsyncIterable<ProviderBatch> {
  yield* batchRecipients(
    validRecipients(readRecipients(config.inputPath), recordPreparation),
    config.batchSize,
    config.templateId,
  )
}

async function* validRecipients(
  inputs: AsyncIterable<{
    email: string
    name?: string
  }>,
  recordPreparation: (result: PreparationResult) => void,
): AsyncIterable<PreparedRecipient> {
  for await (const result of prepareRecipients(inputs)) {
    recordPreparation(result)
    if (result.status === "prepared") yield result.recipient
  }
}
