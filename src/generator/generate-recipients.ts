import { createWriteStream } from "node:fs"
import { Readable, type Writable } from "node:stream"
import { pipeline } from "node:stream/promises"

export type GeneratorConfig =
  | { count: number; outputPath: string; output?: never }
  | { count: number; output: Writable; outputPath?: never }

/** Synthetic addresses in this domain are authorized only for the local mock. */
export const LOCAL_MOCK_ONLY_DOMAIN = "maildrop.cc"

/** Generate a local-mock-only Recipient Set with bounded active memory. */
export async function generateRecipients(
  config: GeneratorConfig,
): Promise<void> {
  if (!Number.isSafeInteger(config.count) || config.count < 0) {
    throw new RangeError("Recipient count must be a nonnegative safe integer")
  }

  const output =
    config.output ??
    createWriteStream(config.outputPath, { encoding: "utf8" })
  await pipeline(Readable.from(recipientRows(config.count)), output)
}

async function* recipientRows(count: number): AsyncIterable<string> {
  yield "email,name\n"

  for (let index = 1; index <= count; index += 1) {
    const identifier = String(index).padStart(7, "0")
    yield `customer${identifier}@${LOCAL_MOCK_ONLY_DOMAIN},Customer ${identifier}\n`
  }
}
