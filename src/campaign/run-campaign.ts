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
import { submitBatches } from "../provider/submit-batches.js"
import { batchRecipients } from "../recipient/batch-recipients.js"
import { prepareRecipients } from "../recipient/prepare-recipient.js"
import { readRecipients } from "../recipient/read-recipients.js"

export async function runCampaign(
  config: CampaignConfig,
): Promise<CampaignResult> {
  const startedAt = performance.now()
  const accounting = new CampaignAccumulator()
  let mock: MockHandle | undefined
  let provider: HttpProvider | undefined

  try {
    mock = await startMock({
      templateId: config.templateId,
      latencyMs: config.providerLatencyMs,
      failureRate: config.failureRate,
    })
    provider = new HttpProvider(mock.endpoint, config.maxInFlight)
    const providerClient = provider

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
  } finally {
    try {
      if (provider) await provider.close()
    } finally {
      if (mock) await stopMock(mock)
    }
  }

  return accounting.toCampaignResult(
    Math.max(0, Math.round(performance.now() - startedAt)),
  )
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
