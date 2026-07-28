import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { readRecipients } from "../../src/recipient/read-recipients.js"

// Temp directories created by each test, removed in afterEach.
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
    // Case: real-world CSV quirks — BOM, a quoted comma, an empty line, and
    //   no trailing newline on the last row.
    // Steps: read one file containing all of them.
    // Assert: both rows come through intact, the quoted comma is preserved,
    //   and the empty line is skipped.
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
    // Case: a row with more columns than the header.
    // Steps: read the file.
    // Assert: iteration rejects — malformed structure is never skipped.
    const inputPath = await recipientSet(
      "email,name\nada@example.com,Ada,unexpected\n",
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })

  it("terminates when a CSV record exceeds 4 KiB", async () => {
    // Case: a single record just over the cap (4_100 chars > 4_096).
    // Steps: read the file.
    // Assert: iteration rejects.
    const inputPath = await recipientSet(
      `email,name\nada@example.com,${"a".repeat(4_100)}\n`,
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })

  it("terminates on malformed quoting", async () => {
    // Case: an unterminated quoted field.
    // Steps: read the file.
    // Assert: iteration rejects.
    const inputPath = await recipientSet(
      'email,name\nada@example.com,"Ada\n',
    )

    await expect(collect(readRecipients(inputPath))).rejects.toThrow()
  })
})

/** Write contents as a temp recipients.csv and return its path. */
async function recipientSet(contents: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "recipient-set-input-"))
  temporaryDirectories.push(directory)
  const inputPath = join(directory, "recipients.csv")
  await writeFile(inputPath, contents)
  return inputPath
}

/** Drain an async iterable into an array. */
async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = []
  for await (const item of items) collected.push(item)
  return collected
}
