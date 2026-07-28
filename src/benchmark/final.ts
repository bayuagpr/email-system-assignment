import { mkdtemp, rm } from "node:fs/promises"
import {
  arch,
  cpus,
  platform,
  release,
  tmpdir,
  totalmem,
} from "node:os"
import { join } from "node:path"
import {
  monitorEventLoopDelay,
  performance,
} from "node:perf_hooks"
import { runCampaign } from "../campaign/run-campaign.js"
import type {
  CampaignConfig,
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"
import { generateRecipients } from "../generator/generate-recipients.js"
import { HttpProvider } from "../provider/http-provider.js"
import {
  startMock,
  stopMock,
} from "../provider/mock-provider.js"
import type { ProviderAdapter } from "../provider/submit-batches.js"

const RECIPIENT_COUNT = positiveInteger(
  "FINAL_BENCHMARK_RECIPIENT_COUNT",
  1_000_000,
)
const REPETITIONS = positiveInteger("FINAL_BENCHMARK_REPETITIONS", 3)
const CONCURRENCY_VALUES = integerList(
  "FINAL_BENCHMARK_CONCURRENCIES",
  [25, 50, 100, 200, 400],
)
const BATCH_SIZE = 50
const MOCK_LATENCY_MS = 200
const REQUEST_TIMEOUT_MS = 30_000
const TEMPLATE_ID = "promotion-2026"
const SLOW_TAIL_CONCURRENCY = 100
const RESOURCE_SAMPLE_MS = 25

type Scenario = "fixed-200ms" | "deterministic-slow-tail"

type RunMetrics = {
  scenario: Scenario
  maxInFlight: number
  repetition: number
  attempted: number
  accepted: number
  failed: number
  elapsedMs: number
  recipientsPerSecond: number
  averageRequestMs: number
  peakActiveRequests: number
  requestFailures: number
  peakRssBytes: number
  peakHeapUsedBytes: number
  cpuUserMs: number
  cpuSystemMs: number
  eventLoopMeanMs: number
  eventLoopP99Ms: number
  eventLoopMaxMs: number
}

type AggregateMetrics = {
  scenario: Scenario
  maxInFlight: number
  repetitions: number
  medianElapsedMs: number
  bestElapsedMs: number
  medianRecipientsPerSecond: number
  bestRecipientsPerSecond: number
  medianAverageRequestMs: number
  peakRssBytes: number
  peakHeapUsedBytes: number
  peakActiveRequests: number
  requestFailures: number
}

class MeasuredProvider implements ProviderAdapter {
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

  async close(): Promise<void> {
    await this.provider.close()
  }
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "campaign-final-"))
  const inputPath = join(directory, "recipients-final.csv")

  try {
    console.log(
      JSON.stringify({
        type: "environment",
        recipientCount: RECIPIENT_COUNT,
        repetitions: REPETITIONS,
        concurrencyValues: CONCURRENCY_VALUES,
        batchSize: BATCH_SIZE,
        mockLatencyMs: MOCK_LATENCY_MS,
        requestTimeoutMs: REQUEST_TIMEOUT_MS,
        node: process.version,
        operatingSystem: `${platform()} ${release()} ${arch()}`,
        cpuModel: cpus()[0]?.model ?? "unknown",
        logicalCores: cpus().length,
        totalMemoryBytes: totalmem(),
      }),
    )

    // Fixture generation is deliberately outside every measured Campaign.
    await generateRecipients({ count: RECIPIENT_COUNT, outputPath: inputPath })

    const measuredRuns: RunMetrics[] = []
    for (const maxInFlight of CONCURRENCY_VALUES) {
      await warmUp(inputPath, "fixed-200ms", maxInFlight)
      for (let repetition = 1; repetition <= REPETITIONS; repetition += 1) {
        const metrics = await runOne(
          inputPath,
          "fixed-200ms",
          maxInFlight,
          repetition,
        )
        measuredRuns.push(metrics)
        console.log(JSON.stringify({ type: "run", ...metrics }))
      }
    }

    await warmUp(
      inputPath,
      "deterministic-slow-tail",
      SLOW_TAIL_CONCURRENCY,
    )
    for (let repetition = 1; repetition <= REPETITIONS; repetition += 1) {
      const metrics = await runOne(
        inputPath,
        "deterministic-slow-tail",
        SLOW_TAIL_CONCURRENCY,
        repetition,
      )
      measuredRuns.push(metrics)
      console.log(JSON.stringify({ type: "run", ...metrics }))
    }

    const aggregates = aggregate(measuredRuns)
    assertHealthy(measuredRuns)
    console.log(
      JSON.stringify({
        type: "summary",
        aggregates,
        recommendation: concurrencyRecommendation(aggregates),
      }),
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function warmUp(
  inputPath: string,
  scenario: Scenario,
  maxInFlight: number,
): Promise<void> {
  console.error(`Warm-up: scenario=${scenario} maxInFlight=${maxInFlight}`)
  await runOne(inputPath, scenario, maxInFlight, 0)
}

async function runOne(
  inputPath: string,
  scenario: Scenario,
  maxInFlight: number,
  repetition: number,
): Promise<RunMetrics> {
  const mock = await startMock({
    templateId: TEMPLATE_ID,
    latencyMs:
      scenario === "fixed-200ms"
        ? MOCK_LATENCY_MS
        : (_batch, requestNumber) =>
            requestNumber % 20 === 0 ? 1_000 : MOCK_LATENCY_MS,
    failureRate: 0,
    captureReceivedBatches: false,
  })
  const measuredProvider = new MeasuredProvider(
    new HttpProvider(mock.endpoint, maxInFlight),
  )
  const initialMemory = process.memoryUsage()
  let peakRssBytes = initialMemory.rss
  let peakHeapUsedBytes = initialMemory.heapUsed
  const sampler = setInterval(() => {
    const memory = process.memoryUsage()
    peakRssBytes = Math.max(peakRssBytes, memory.rss)
    peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed)
  }, RESOURCE_SAMPLE_MS)
  const eventLoop = monitorEventLoopDelay({ resolution: 20 })
  const cpuStartedAt = process.cpuUsage()
  eventLoop.enable()

  const config: CampaignConfig = {
    inputPath,
    templateId: TEMPLATE_ID,
    batchSize: BATCH_SIZE,
    maxInFlight,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    providerLatencyMs: MOCK_LATENCY_MS,
    failureRate: 0,
  }

  try {
    const result = await runCampaign(config, measuredProvider)
    const cpu = process.cpuUsage(cpuStartedAt)
    const memory = process.memoryUsage()
    peakRssBytes = Math.max(peakRssBytes, memory.rss)
    peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed)

    return {
      scenario,
      maxInFlight,
      repetition,
      ...result,
      recipientsPerSecond: Math.round(
        (result.attempted * 1_000) / result.elapsedMs,
      ),
      averageRequestMs: round(
        measuredProvider.totalRequestMs / measuredProvider.requestCount,
      ),
      peakActiveRequests: measuredProvider.peakActive,
      requestFailures: measuredProvider.requestFailures,
      peakRssBytes,
      peakHeapUsedBytes,
      cpuUserMs: round(cpu.user / 1_000),
      cpuSystemMs: round(cpu.system / 1_000),
      eventLoopMeanMs: round(eventLoop.mean / 1_000_000),
      eventLoopP99Ms: round(eventLoop.percentile(99) / 1_000_000),
      eventLoopMaxMs: round(eventLoop.max / 1_000_000),
    }
  } finally {
    clearInterval(sampler)
    eventLoop.disable()
    await stopMock(mock)
  }
}

function aggregate(runs: RunMetrics[]): AggregateMetrics[] {
  const groups = new Map<string, RunMetrics[]>()
  for (const run of runs) {
    const key = `${run.scenario}:${run.maxInFlight}`
    const group = groups.get(key) ?? []
    group.push(run)
    groups.set(key, group)
  }

  return [...groups.values()].map((group) => ({
    scenario: group[0]!.scenario,
    maxInFlight: group[0]!.maxInFlight,
    repetitions: group.length,
    medianElapsedMs: median(group.map((run) => run.elapsedMs)),
    bestElapsedMs: Math.min(...group.map((run) => run.elapsedMs)),
    medianRecipientsPerSecond: median(
      group.map((run) => run.recipientsPerSecond),
    ),
    bestRecipientsPerSecond: Math.max(
      ...group.map((run) => run.recipientsPerSecond),
    ),
    medianAverageRequestMs: median(
      group.map((run) => run.averageRequestMs),
    ),
    peakRssBytes: Math.max(...group.map((run) => run.peakRssBytes)),
    peakHeapUsedBytes: Math.max(
      ...group.map((run) => run.peakHeapUsedBytes),
    ),
    peakActiveRequests: Math.max(
      ...group.map((run) => run.peakActiveRequests),
    ),
    requestFailures: group.reduce(
      (total, run) => total + run.requestFailures,
      0,
    ),
  }))
}

function concurrencyRecommendation(aggregates: AggregateMetrics[]): string {
  const fixed = aggregates
    .filter((result) => result.scenario === "fixed-200ms")
    .sort((left, right) => left.maxInFlight - right.maxInFlight)

  for (let index = 1; index < fixed.length; index += 1) {
    const previous = fixed[index - 1]!
    const current = fixed[index]!
    const throughputGain =
      current.medianRecipientsPerSecond /
        previous.medianRecipientsPerSecond -
      1
    const latencyRise =
      current.medianAverageRequestMs / previous.medianAverageRequestMs - 1
    if (
      current.requestFailures > 0 ||
      throughputGain < 0.1 ||
      latencyRise >= 0.25
    ) {
      return `Prefer maxInFlight=${previous.maxInFlight}; maxInFlight=${current.maxInFlight} adds under 10% median throughput, raises request latency by at least 25%, or introduces failures.`
    }
  }

  return `No plateau, material request-latency rise, or request failure was observed through maxInFlight=${fixed.at(-1)?.maxInFlight}.`
}

function assertHealthy(runs: RunMetrics[]): void {
  for (const run of runs) {
    if (
      run.attempted !== RECIPIENT_COUNT ||
      run.accepted !== RECIPIENT_COUNT ||
      run.failed !== 0 ||
      run.requestFailures !== 0 ||
      run.peakActiveRequests > run.maxInFlight
    ) {
      throw new Error(
        `Final benchmark failed acceptance at scenario=${run.scenario} maxInFlight=${run.maxInFlight} repetition=${run.repetition}`,
      )
    }
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)]!
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer`)
  }
  return value
}

function integerList(name: string, fallback: readonly number[]): number[] {
  const raw = process.env[name]
  if (raw === undefined) return [...fallback]
  const values = raw.split(",").map(Number)
  if (
    values.length === 0 ||
    values.some((value) => !Number.isSafeInteger(value) || value < 1)
  ) {
    throw new RangeError(
      `${name} must be a comma-separated list of positive safe integers`,
    )
  }
  return values
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
