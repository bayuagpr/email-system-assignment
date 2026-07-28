import { open } from "node:fs/promises"
import { performance } from "node:perf_hooks"
import type {
  CampaignConfig,
  CampaignResult,
  PreparationResult,
  PreparedRecipient,
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"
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
  const failureFile = await open(config.failurePath, "w")
  let mock: MockHandle | undefined
  let provider: HttpProvider | undefined
  let attempted = 0
  let accepted = 0
  let failed = 0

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
        if (preparation.status === "invalid") {
          attempted += 1
          failed += 1
        }
      }),
      providerClient,
      {
        maxInFlight: config.maxInFlight,
        timeoutMs: config.requestTimeoutMs,
      },
    )) {
      const counts = countProviderBatch(batch, result)
      attempted += counts.attempted
      accepted += counts.accepted
      failed += counts.failed
    }
  } finally {
    try {
      await failureFile.close()
    } finally {
      try {
        if (provider) await provider.close()
      } finally {
        if (mock) await stopMock(mock)
      }
    }
  }

  return {
    attempted,
    accepted,
    failed,
    elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
    failurePath: config.failurePath,
  }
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

function countProviderBatch(
  batch: ProviderBatch,
  result: ProviderBatchResult,
): { attempted: number; accepted: number; failed: number } {
  const attempted = batch.recipients.length
  if (result.status !== "completed") {
    return { attempted, accepted: 0, failed: attempted }
  }

  const accepted = result.outcomes.filter(
    (outcome) => outcome === "accepted",
  ).length
  return { attempted, accepted, failed: attempted - accepted }
}
