import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { readRecipients } from "../../src/recipient/read-recipients.js"

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("read Recipient Set", () => {
  it("streams BOM-prefixed quoted CSV, empty lines, and a final line", async () => {
    const inputPath = await recipientSet(
      '\uFEFFemail,name\n"ada@example.com","Ada, Countess"\n\n' +
        "grace@example.com,Grace",
    )

    expect(await collect(readRecipients(inputPath))).toEqual([
      { email: "ada@example.com", name: "Ada, Countess" },
      { email: "grace@example.com", name: "Grace" },
    ])
  })

  it("terminates when a row has inconsistent columns", async () => {
    const inputPath = await recipientSet(
      "email,name\nada@example.com,Ada,unexpected\n",
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })

  it("terminates when a CSV record exceeds 4 KiB", async () => {
    const inputPath = await recipientSet(
      `email,name\nada@example.com,${"a".repeat(4_100)}\n`,
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })

  it("terminates on malformed quoting", async () => {
    const inputPath = await recipientSet(
      'email,name\nada@example.com,"Ada\n',
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })
})

async function recipientSet(contents: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "recipient-set-input-"))
  temporaryDirectories.push(directory)
  const inputPath = join(directory, "recipients.csv")
  await writeFile(inputPath, contents)
  return inputPath
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = []
  for await (const item of items) collected.push(item)
  return collected
}
