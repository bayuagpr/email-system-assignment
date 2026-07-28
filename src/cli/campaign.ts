import { resolve } from "node:path"
import { parseArgs } from "node:util"
import {
  CampaignRunError,
  runCampaign,
} from "../campaign/run-campaign.js"
import { DEFAULTS, type CampaignConfig } from "../domain/types.js"

// CLI entry: parse --flag value pairs into a CampaignConfig, run the
// campaign, print the CampaignResult as JSON, exit non-zero on any error.

/** Require a nonempty value for an operator option. */
function requiredOption(
  values: Record<string, string | undefined>,
  name: string,
): string {
  const value = values[name]
  if (!value) throw new Error(`Missing required option --${name}`)
  return value
}

/** Numeric flag parsed as a finite number; fallback when absent. */
function numberOption(
  values: Record<string, string | undefined>,
  name: string,
  fallback: number,
  isAllowed: (value: number) => boolean,
): number {
  const raw = values[name]
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || !isAllowed(value)) {
    throw new Error(`Invalid --${name}: ${raw}`)
  }
  return value
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      template: { type: "string" },
      "batch-size": { type: "string" },
      "max-in-flight": { type: "string" },
      "request-timeout-ms": { type: "string" },
      "provider-latency-ms": { type: "string" },
      "failure-rate": { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  })

  // Only input and template are required; the rest fall back to DEFAULTS.
  const config: CampaignConfig = {
    inputPath: resolve(requiredOption(values, "input")),
    templateId: requiredOption(values, "template"),
    batchSize: numberOption(
      values,
      "batch-size",
      DEFAULTS.batchSize,
      isPositiveSafeInteger,
    ),
    maxInFlight: numberOption(
      values,
      "max-in-flight",
      DEFAULTS.maxInFlight,
      isPositiveSafeInteger,
    ),
    requestTimeoutMs: numberOption(
      values,
      "request-timeout-ms",
      DEFAULTS.requestTimeoutMs,
      isPositiveSafeInteger,
    ),
    providerLatencyMs: numberOption(
      values,
      "provider-latency-ms",
      DEFAULTS.providerLatencyMs,
      (value) => Number.isSafeInteger(value) && value >= 0,
    ),
    failureRate: numberOption(
      values,
      "failure-rate",
      DEFAULTS.failureRate,
      (value) => value >= 0 && value <= 1,
    ),
  }

  const result = await runCampaign(config)
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (result.failed > 0) {
    process.stderr.write(
      `${result.failed} ${result.failed === 1 ? "recipient" : "recipients"} failed\n`,
    )
    process.exitCode = 1
  }
}

function isPositiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

// Report the message and exit non-zero instead of crashing with a stack.
main().catch((error: unknown) => {
  if (error instanceof CampaignRunError) {
    process.stdout.write(`${JSON.stringify(error.result)}\n`)
  }
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
