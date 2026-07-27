import { resolve } from "node:path"
import { runCampaign } from "../campaign/run-campaign.js"
import { DEFAULTS, type CampaignConfig } from "../domain/types.js"

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index < 0 ? undefined : process.argv[index + 1]
}

function requiredOption(name: string): string {
  const value = option(name)
  if (!value) throw new Error(`Missing required option --${name}`)
  return value
}

function numberOption(name: string, fallback: number): number {
  const raw = option(name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new Error(`Invalid --${name}: ${raw}`)
  return value
}

async function main(): Promise<void> {
  const config: CampaignConfig = {
    inputPath: resolve(requiredOption("input")),
    templateId: requiredOption("template"),
    batchSize: numberOption("batch-size", DEFAULTS.batchSize),
    maxInFlight: numberOption("max-in-flight", DEFAULTS.maxInFlight),
    requestTimeoutMs: numberOption(
      "request-timeout-ms",
      DEFAULTS.requestTimeoutMs,
    ),
    providerLatencyMs: numberOption(
      "provider-latency-ms",
      DEFAULTS.providerLatencyMs,
    ),
    failureRate: numberOption("failure-rate", DEFAULTS.failureRate),
    failurePath: resolve(
      option("failure-path") ?? "failed-recipients.txt",
    ),
  }

  console.log(JSON.stringify(await runCampaign(config)))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
