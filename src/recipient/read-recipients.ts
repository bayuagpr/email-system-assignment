import { createReadStream } from "node:fs"
import { parse } from "csv-parse"
import type { RecipientInput } from "../domain/types.js"

export async function* readRecipients(
  inputPath: string,
): AsyncIterable<RecipientInput> {
  const records = createReadStream(inputPath).pipe(
    parse({
      columns: true,
      bom: true,
      skip_empty_lines: true,
      skip_records_with_error: false,
      relax_column_count: false,
      max_record_size: 4_096,
      trim: true,
    }),
  )

  for await (const record of records) {
    const row = record as Record<string, string>
    yield row.name === undefined
      ? { email: row.email ?? "" }
      : { email: row.email ?? "", name: row.name }
  }
}
