import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

const execFileAsync = promisify(execFile)
const cliPath = "dist/src/cli/campaign.js"
const temporaryDirectories: string[] = []

beforeAll(async () => {
  await execFileAsync(process.execPath, [
    "node_modules/typescript/bin/tsc",
    "-p",
    "tsconfig.json",
  ])
})

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("Campaign CLI", () => {
  it.each([
    ["--input", "Missing required option --input"],
    ["--template", "Missing required option --template"],
  ])("requires %s", async (requiredOption, diagnostic) => {
    const args =
      requiredOption === "--input"
        ? ["--template", "promotion-2026"]
        : ["--input", "recipients.csv"]

    const outcome = await runCli(args)

    expect(outcome.exitCode).toBe(1)
    expect(outcome.stdout).toBe("")
    expect(outcome.stderr).toContain(diagnostic)
  })

  it("rejects unknown options without writing a Campaign Result", async () => {
    const outcome = await runCli(["--unknown", "value"])

    expect(outcome.exitCode).toBe(1)
    expect(outcome.stdout).toBe("")
    expect(outcome.stderr).toContain("Unknown option")
  })

  it.each([
    ["batch-size", "not-a-number"],
    ["batch-size", "0"],
    ["batch-size", "1.5"],
    ["max-in-flight", "0"],
    ["max-in-flight", "1.5"],
    ["request-timeout-ms", "0"],
    ["provider-latency-ms", "-1"],
    ["failure-rate", "-0.1"],
    ["failure-rate", "1.1"],
  ])("rejects invalid --%s values", async (option, value) => {
    const outcome = await runCli([
      "--input",
      "recipients.csv",
      "--template",
      "promotion-2026",
      ...(value.startsWith("-")
        ? [`--${option}=${value}`]
        : [`--${option}`, value]),
    ])

    expect(outcome.exitCode).toBe(1)
    expect(outcome.stdout).toBe("")
    expect(outcome.stderr).toContain(`Invalid --${option}`)
  })

  it("prints one Campaign Result and exits zero after complete Provider Acceptance", async () => {
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
      "grace@example.com,Grace",
    ])

    const outcome = await runCli([
      "--input",
      inputPath,
      "--template",
      "promotion-2026",
      "--provider-latency-ms",
      "0",
    ])

    expect(outcome.exitCode).toBe(0)
    expect(outcome.signal).toBeNull()
    expect(outcome.stderr).toBe("")
    const lines = outcome.stdout.trimEnd().split(/\r?\n/)
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toEqual({
      attempted: 2,
      accepted: 2,
      failed: 0,
      elapsedMs: expect.any(Number),
    })
  })

  it("reports recoverable row failures and exits nonzero after cleanup", async () => {
    const inputPath = await recipientSet([
      "email,name",
      "not-an-email,Invalid",
      "ada@example.com,Ada",
    ])

    const outcome = await runCli([
      "--input",
      inputPath,
      "--template",
      "promotion-2026",
      "--provider-latency-ms",
      "0",
    ])

    expect(outcome.exitCode).toBe(1)
    expect(outcome.signal).toBeNull()
    expect(JSON.parse(outcome.stdout)).toEqual({
      attempted: 2,
      accepted: 1,
      failed: 1,
      elapsedMs: expect.any(Number),
    })
    expect(outcome.stdout.trimEnd().split(/\r?\n/)).toHaveLength(1)
    expect(outcome.stderr).toContain("1 recipient failed")
  })

  it.each([
    ["provider failure", ["--failure-rate", "1"]],
    [
      "provider timeout",
      ["--provider-latency-ms", "100", "--request-timeout-ms", "10"],
    ],
  ])("reports a %s and exits nonzero after cleanup", async (_case, options) => {
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
    ])

    const outcome = await runCli([
      "--input",
      inputPath,
      "--template",
      "promotion-2026",
      ...options,
    ])

    expect(outcome.exitCode).toBe(1)
    expect(outcome.signal).toBeNull()
    expect(JSON.parse(outcome.stdout)).toEqual({
      attempted: 1,
      accepted: 0,
      failed: 1,
      elapsedMs: expect.any(Number),
    })
    expect(outcome.stderr).toContain("1 recipient failed")
  })

  it("reports settled work before a fatal source error and exits nonzero after cleanup", async () => {
    const inputPath = await recipientSet([
      "email,name",
      "ada@example.com,Ada",
      'grace@example.com,"unterminated',
    ])

    const outcome = await runCli([
      "--input",
      inputPath,
      "--template",
      "promotion-2026",
      "--batch-size",
      "2",
      "--provider-latency-ms",
      "0",
    ])

    expect(outcome.exitCode).toBe(1)
    expect(outcome.signal).toBeNull()
    expect(JSON.parse(outcome.stdout)).toEqual({
      attempted: 1,
      accepted: 1,
      failed: 0,
      elapsedMs: expect.any(Number),
    })
    expect(outcome.stdout.trimEnd().split(/\r?\n/)).toHaveLength(1)
    expect(outcome.stderr).toContain(
      "Campaign stopped after a fatal input or infrastructure error",
    )
  })

  it("uses the RFC batching, concurrency, latency, timeout, and failure defaults", async () => {
    const rows = Array.from(
      { length: 5_001 },
      (_, index) => `customer${index}@example.com,Customer ${index}`,
    )
    const inputPath = await recipientSet(["email,name", ...rows])

    const outcome = await runCli([
      "--input",
      inputPath,
      "--template",
      "promotion-2026",
    ])

    expect(outcome.exitCode).toBe(0)
    expect(outcome.stderr).toBe("")
    const result = JSON.parse(outcome.stdout) as {
      attempted: number
      accepted: number
      failed: number
      elapsedMs: number
    }
    expect(result).toEqual({
      attempted: 5_001,
      accepted: 5_001,
      failed: 0,
      elapsedMs: expect.any(Number),
    })
    // RFC defaults produce 101 batches and therefore two 200 ms request waves
    // at maxInFlight 100. The wide ceiling tolerates busy CI hosts.
    expect(result.elapsedMs).toBeGreaterThanOrEqual(300)
    expect(result.elapsedMs).toBeLessThan(5_000)
  })
})

async function runCli(args: string[]): Promise<ProcessOutcome> {
  try {
    const result = await execFileAsync(process.execPath, [cliPath, ...args], {
      timeout: 10_000,
      windowsHide: true,
    })
    return { ...result, exitCode: 0, signal: null }
  } catch (error) {
    const result = error as {
      code: number
      signal: NodeJS.Signals | null
      stdout: string
      stderr: string
    }
    return {
      exitCode: result.code,
      signal: result.signal,
      stdout: result.stdout,
      stderr: result.stderr,
    }
  }
}

type ProcessOutcome = {
  exitCode: number
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

async function recipientSet(lines: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "campaign-cli-"))
  temporaryDirectories.push(directory)
  const inputPath = join(directory, "recipients.csv")
  await writeFile(inputPath, lines.join("\n"))
  return inputPath
}
