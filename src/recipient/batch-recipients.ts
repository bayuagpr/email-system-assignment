import type {
  PreparedRecipient,
  ProviderBatch,
} from "../domain/types.js"

/**
 * Group recipients into fixed-size provider batches. Yields one ProviderBatch
 * per full batch plus the final partial batch, preserving input order. If the
 * source fails, the already-buffered partial batch is yielded before the
 * original error is rethrown.
 */
export async function* batchRecipients(
  recipients: AsyncIterable<PreparedRecipient>,
  batchSize: number,
  templateId: string,
): AsyncIterable<ProviderBatch> {
  let batch: PreparedRecipient[] = []
  let sourceError: unknown

  try {
    for await (const recipient of recipients) {
      batch.push(recipient)
      if (batch.length === batchSize) {
        yield { templateId, recipients: batch }
        batch = []
      }
    }
  } catch (error) {
    sourceError = error
  }

  // Rows parsed before a later source failure are already admitted work. Flush
  // that trustworthy partial batch before propagating the original failure.
  if (batch.length > 0) {
    yield { templateId, recipients: batch }
  }

  if (sourceError !== undefined) throw sourceError
}
