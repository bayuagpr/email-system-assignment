import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"

export type BatchSubmitter = {
  submitBatch(
    batch: ProviderBatch,
    options: { timeoutMs: number },
  ): Promise<ProviderBatchResult>
}

export type ProviderAdapter = BatchSubmitter & {
  close(): Promise<void>
}

export type SubmittedBatch = {
  batch: ProviderBatch
  result: ProviderBatchResult
}

type ActiveSubmission = Promise<
  SubmittedBatch & { submission: ActiveSubmission }
>

export async function* submitBatches(
  batches: AsyncIterable<ProviderBatch>,
  provider: BatchSubmitter,
  options: { maxInFlight: number; timeoutMs: number },
): AsyncIterable<SubmittedBatch> {
  if (!Number.isSafeInteger(options.maxInFlight) || options.maxInFlight < 1) {
    throw new RangeError("maxInFlight must be a positive safe integer")
  }

  const iterator = batches[Symbol.asyncIterator]()
  const active = new Set<ActiveSubmission>()
  let inputComplete = false
  let sourceError: unknown

  const admitOne = async (): Promise<void> => {
    let next: IteratorResult<ProviderBatch>
    try {
      next = await iterator.next()
    } catch (error) {
      inputComplete = true
      sourceError = error
      return
    }
    if (next.done) {
      inputComplete = true
      return
    }

    const batch = next.value
    let submission!: ActiveSubmission
    submission = provider
      .submitBatch(batch, { timeoutMs: options.timeoutMs })
      .catch((): ProviderBatchResult => ({ status: "failed" }))
      .then((result) => ({ batch, result, submission }))
    active.add(submission)
  }

  try {
    while (!inputComplete && active.size < options.maxInFlight) {
      await admitOne()
    }

    while (active.size > 0) {
      const completed = await Promise.race(active)
      active.delete(completed.submission)
      yield { batch: completed.batch, result: completed.result }

      if (!inputComplete) {
        await admitOne()
      }
    }

    if (sourceError !== undefined) throw sourceError
  } finally {
    await Promise.allSettled(active)
    try {
      await iterator.return?.()
    } catch (error) {
      if (sourceError === undefined) throw error
    }
  }
}
