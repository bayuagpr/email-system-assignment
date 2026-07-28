import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { performance } from "node:perf_hooks"
import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"
import { campaignBatches } from "../campaign/run-campaign.js"
import { generateRecipients } from "../generator/generate-recipients.js"
import { HttpProvider } from "../provider/http-provider.js"
import {
  startMock,
  stopMock,
} from "../provider/mock-provider.js"
import {
  submitBatches,
  type BatchSubmitter,
} from "../provider/submit-batches.js"

// Provisional local-loopback benchmark: generate one synthetic CSV, sweep the
// concurrency levels below against the mock provider, print per-level metrics
// with a plain-language assessment, and fail the process when any level
// breaks the healthy-path checks.

const RECIPIENT_COUNT = recipientCount()
const BATCH_SIZE = 50
const MOCK_LATENCY_MS = 200
const REQUEST_TIMEOUT_MS = 30_000
const TEMPLATE_ID = "promotion-2026"
const CONCURRENCY_VALUES = [25, 50, 100, 200, 400] as const
const MATERIAL_LATENCY_RISE = 0.25

/** Recipient count from PROVISIONAL_RECIPIENT_COUNT, defaulting to 100_000. */
function recipientCount(): number {
  const configured = process.env.PROVISIONAL_RECIPIENT_COUNT
  if (configured === undefined) return 100_000

  const count = Number(configured)
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RangeError(
      "PROVISIONAL_RECIPIENT_COUNT must be a positive safe integer",
    )
  }
  return count
}

/** One concurrency level's measurements, printed as a console.table row. */
type ProvisionalMetrics = {
  maxInFlight: number
  recipientCount: number
  elapsedMs: number
  recipientsPerSecond: number
  averageRequestMs: number
  peakActiveRequests: number
  attempted: number
  accepted: number
  failed: number
  requestFailures: number
}

/** BatchSubmitter decorator recording in-flight peaks and request timing. */
class MeasuredProvider implements BatchSubmitter {
  active = 0
  peakActive = 0
  requestCount = 0
  totalRequestMs = 0
  requestFailures = 0

  constructor(private readonly provider: HttpProvider) {}

  async submitBatch(
    batch: ProviderBatch,
    options: { timeoutMs: number },
  ): Promise<ProviderBatchResult> {
    this.active += 1
    this.peakActive = Math.max(this.peakActive, this.active)
    const startedAt = performance.now()

    try {
      const result = await this.provider.submitBatch(batch, options)
      if (result.status !== "completed") this.requestFailures += 1
      return result
    } finally {
      this.totalRequestMs += performance.now() - startedAt
      this.requestCount += 1
      this.active -= 1
    }
  }
}

/** Generate the input CSV once, run every concurrency level, report, assert. */
async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "campaign-provisional-"))
  const inputPath = join(directory, "recipients-provisional.csv")

  try {
    await generateRecipients({ count: RECIPIENT_COUNT, outputPath: inputPath })

    const results: ProvisionalMetrics[] = []
    for (const maxInFlight of CONCURRENCY_VALUES) {
      results.push(await runOne(inputPath, maxInFlight))
    }

    printReport(results)
    assertHealthy(results)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Run one full campaign at a single concurrency level; return its metrics. */
async function runOne(
  inputPath: string,
  maxInFlight: number,
): Promise<ProvisionalMetrics> {
  const mock = await startMock({
    templateId: TEMPLATE_ID,
    latencyMs: MOCK_LATENCY_MS,
    failureRate: 0,
  })
  const provider = new HttpProvider(mock.endpoint, maxInFlight)
  const measuredProvider = new MeasuredProvider(provider)
  let attempted = 0
  let accepted = 0
  let failed = 0
  let elapsedMs = 0

  const startedAt = performance.now()
  try {
    for await (const { batch, result } of submitBatches(
      campaignBatches({
        inputPath,
        templateId: TEMPLATE_ID,
        batchSize: BATCH_SIZE,
      }),
      measuredProvider,
      { maxInFlight, timeoutMs: REQUEST_TIMEOUT_MS },
    )) {
      // Tally per settled batch; mirrors CampaignAccumulator semantics for
      // this all-valid input (keep in sync with src/campaign/).
      attempted += batch.recipients.length
      if (result.status === "completed") {
        const batchAccepted = result.outcomes.filter(
          (outcome) => outcome === "accepted",
        ).length
        accepted += batchAccepted
        failed += batch.recipients.length - batchAccepted
      } else {
        failed += batch.recipients.length
      }
    }
    elapsedMs = performance.now() - startedAt
  } finally {
    await provider.close()
    await stopMock(mock)
  }

  return {
    maxInFlight,
    recipientCount: RECIPIENT_COUNT,
    elapsedMs: Math.round(elapsedMs),
    recipientsPerSecond: Math.round((attempted * 1_000) / elapsedMs),
    averageRequestMs: Math.round(
      measuredProvider.totalRequestMs / measuredProvider.requestCount,
    ),
    peakActiveRequests: measuredProvider.peakActive,
    attempted,
    accepted,
    failed,
    requestFailures: measuredProvider.requestFailures,
  }
}

/** Print the metrics table plus a plateau/latency/failure assessment. */
function printReport(results: ProvisionalMetrics[]): void {
  console.log(
    "PROVISIONAL local-loopback benchmark — not production-provider or inbox-delivery performance",
  )
  console.table(results)

  // A level gaining under 10% throughput over the previous one is a plateau.
  const plateauAt = results.find((result, index) => {
    const previous = results[index - 1]
    if (!previous) return false
    const gain =
      result.recipientsPerSecond / previous.recipientsPerSecond - 1
    return gain < 0.1
  })
  const latencyRiseAt = results.find((result, index) => {
    const previous = results[index - 1]
    if (!previous) return false
    const rise = result.averageRequestMs / previous.averageRequestMs - 1
    return rise >= MATERIAL_LATENCY_RISE
  })
  const requestFailures = results.reduce(
    (sum, result) => sum + result.requestFailures,
    0,
  )

  console.log(
    plateauAt
      ? `Assessment: throughput plateau begins by maxInFlight=${plateauAt.maxInFlight}.`
      : "Assessment: no throughput plateau observed across tested concurrency.",
  )
  console.log(
    latencyRiseAt
      ? `Assessment: average request latency rises materially by maxInFlight=${latencyRiseAt.maxInFlight}.`
      : "Assessment: no material average request-latency rise observed.",
  )
  console.log(
    requestFailures === 0
      ? "Assessment: no request failures, including observable connection errors."
      : `Assessment: ${requestFailures} request failures observed; adapter results do not distinguish connection errors from HTTP failures.`,
  )
}

/** Throw when any level over-admitted, lost or double-counted recipients,
 * or saw any failure on this supposedly all-healthy path. */
function assertHealthy(results: ProvisionalMetrics[]): void {
  for (const result of results) {
    if (
      result.peakActiveRequests > result.maxInFlight ||
      result.attempted !== RECIPIENT_COUNT ||
      result.attempted !== result.accepted + result.failed ||
      result.accepted !== RECIPIENT_COUNT ||
      result.failed !== 0 ||
      result.requestFailures !== 0
    ) {
      throw new Error(
        `Provisional benchmark failed healthy-path checks at maxInFlight=${result.maxInFlight}`,
      )
    }
  }
}

// Report the message and exit non-zero instead of crashing with a stack.
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
