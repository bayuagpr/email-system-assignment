import { createReadStream } from "node:fs"
import { parse } from "csv-parse"
import type { RecipientInput } from "../domain/types.js"

/**
 * Stream a Recipient Set CSV as one RecipientInput per data row, in file
 * order. Malformed input terminates the iteration with an error rather than
 * being skipped or reshaped; a missing column instead surfaces as an invalid
 * preparation downstream.
 */
export async function* readRecipients(
  inputPath: string,
): AsyncIterable<RecipientInput> {
  const records = createReadStream(inputPath).pipe(
    parse({
      // Row boundaries must remain trustworthy: malformed input terminates the
      // stream instead of being skipped or silently reshaped.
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
    // columns:true keyed each row by the header; a missing email column
    // becomes "" (preparation rejects it) and a missing name stays absent.
    const row = record as Record<string, string>
    yield row.name === undefined
      ? { email: row.email ?? "" }
      : { email: row.email ?? "", name: row.name }
  }
}
