import type {
  PreparedRecipient,
  ProviderBatch,
} from "../domain/types.js"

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

  if (batch.length > 0) {
    yield { templateId, recipients: batch }
  }

  if (sourceError !== undefined) throw sourceError
}
