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

/**
 * Fatal-run error that still carries the terminal CampaignResult accounting
 * for everything settled before the run stopped, as `result`.
 */
export class CampaignRunError extends Error {
  readonly result: CampaignResult

  constructor(result: CampaignResult, cause: unknown) {
    // Fatal runs still expose the terminal accounting for work settled so far.
    super("Campaign stopped after a fatal input or infrastructure error", {
      cause,
    })
    this.name = "CampaignRunError"
    this.result = result
  }
}

/**
 * Run one campaign end to end and resolve its CampaignResult. Submits through
 * the injected provider override when given, otherwise starts the built-in
 * local mock provider (configured by the mock-simulation knobs on the config)
 * behind the real HTTP adapter. A fatal input or infrastructure error throws
 * CampaignRunError with the partial accounting attached.
 */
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
    // Resolve the provider: injected override, or local mock + HTTP adapter.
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
    // Both branches above assign provider; bind the narrowed value.
    const providerClient = provider
    // Provider setup is excluded so elapsedMs measures campaign processing.
    startedAt = performance.now()

    // Read → prepare → batch → submit, folding each settled batch into the
    // tally. "result" inside this loop is a batch's ProviderBatchResult, not
    // the outer CampaignResult.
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
    // Fatal path: freeze the tally over whatever settled; teardown below runs
    // before the wrapped error is thrown.
    primaryError = error
    result = accounting.toCampaignResult(
      startedAt === undefined
        ? 0
        : Math.max(0, Math.round(performance.now() - startedAt)),
    )
  }

  // Teardown happens after accounting is finalized. A cleanup failure must not
  // replace the input or submission error that originally stopped the run.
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

  // Exactly one way out: the result, or a CampaignRunError whose cause is the
  // original failure — never a cleanup error that merely followed it.
  if (primaryError !== undefined) {
    throw new CampaignRunError(result, primaryError)
  }
  if (cleanupError !== undefined) {
    throw new CampaignRunError(result, cleanupError)
  }

  return result
}

/**
 * Compose read → prepare → batch into the ProviderBatch stream. Every
 * preparation (valid or invalid) is reported through recordPreparation so
 * callers can account for rows that never reach the provider.
 */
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

/** Forward valid recipients downstream after observing every preparation. */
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
