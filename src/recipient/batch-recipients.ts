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

  for await (const recipient of recipients) {
    batch.push(recipient)
    if (batch.length === batchSize) {
      yield { templateId, recipients: batch }
      batch = []
    }
  }

  if (batch.length > 0) {
    yield { templateId, recipients: batch }
  }
}
