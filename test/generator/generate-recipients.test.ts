import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Writable } from "node:stream"
import { afterEach, describe, expect, it } from "vitest"
import { generateRecipients } from "../../src/generator/generate-recipients.js"

// Temp directories created by each test, removed in afterEach.
const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("generate Recipient Set", () => {
  it("writes the requested unique local-mock recipients as CSV", async () => {
    // Case: a file path destination.
    // Steps: generate 3 recipients into a temp CSV path.
    // Assert: the file holds the header plus three zero-padded unique rows
    //   and ends with a trailing newline.
    const directory = await mkdtemp(join(tmpdir(), "recipient-set-"))
    temporaryDirectories.push(directory)
    const outputPath = join(directory, "recipients.csv")

    await generateRecipients({ count: 3, outputPath })

    expect(await readFile(outputPath, "utf8")).toBe(
      [
        "email,name",
        "customer0000001@maildrop.cc,Customer 0000001",
        "customer0000002@maildrop.cc,Customer 0000002",
        "customer0000003@maildrop.cc,Customer 0000003",
        "",
      ].join("\n"),
    )
  })

  it("completes when the output destination applies backpressure", async () => {
    // Case: a stream destination slower than the generator.
    // Steps: generate 2 recipients into a Writable with highWaterMark 1 whose
    //   writes complete asynchronously.
    // Assert: the pipeline still delivers the exact CSV — generation respects
    //   backpressure instead of buffering unboundedly.
    const chunks: string[] = []
    const slowOutput = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk.toString("utf8"))
        setImmediate(callback)
      },
    })

    await generateRecipients({ count: 2, output: slowOutput })

    expect(chunks.join("")).toBe(
      [
        "email,name",
        "customer0000001@maildrop.cc,Customer 0000001",
        "customer0000002@maildrop.cc,Customer 0000002",
        "",
      ].join("\n"),
    )
  })
})
