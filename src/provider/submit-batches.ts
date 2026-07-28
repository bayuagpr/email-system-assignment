import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"

/** Minimal provider contract: submit one batch, resolve its terminal result. */
export type BatchSubmitter = {
  submitBatch(
    batch: ProviderBatch,
    options: { timeoutMs: number },
  ): Promise<ProviderBatchResult>
}

/** A BatchSubmitter with managed resources to release after a run. */
export type ProviderAdapter = BatchSubmitter & {
  close(): Promise<void>
}

/** One admitted batch paired with its terminal provider result. */
export type SubmittedBatch = {
  batch: ProviderBatch
  result: ProviderBatchResult
}

/** Settles with its own identity so the Promise.race winner can be removed
 * from the active set regardless of completion order. */
type ActiveSubmission = Promise<
  SubmittedBatch & { submission: ActiveSubmission }
>

/**
 * Submit a batch stream with bounded concurrency. Admission window: at most
 * maxInFlight submissions are active at once. Each settled submission is
 * yielded in completion order (not admission order) and its slot is refilled
 * from the source. Yields exactly one SubmittedBatch per admitted batch;
 * source errors and consumer cancellation drain already-admitted work before
 * propagating. Throws a RangeError when maxInFlight is not a positive safe
 * integer.
 */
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
    // Assigned synchronously below, before the .then closure can ever run.
    let submission!: ActiveSubmission
    // Carry the promise through its own result so the exact settled entry can
    // be removed after Promise.race, regardless of completion order.
    submission = provider
      .submitBatch(batch, { timeoutMs: options.timeoutMs })
      .catch((): ProviderBatchResult => ({ status: "failed" }))
      .then((result) => ({ batch, result, submission }))
    active.add(submission)
  }

  try {
    // Prime the window: admit until the source dries up or maxInFlight are
    // active. Awaiting admitOne keeps at most one source read pending, so
    // source backpressure and errors stay ordered.
    while (!inputComplete && active.size < options.maxInFlight) {
      await admitOne()
    }

    // Race the active set: yield each completion, then refill its freed slot.
    while (active.size > 0) {
      const completed = await Promise.race(active)
      active.delete(completed.submission)
      yield { batch: completed.batch, result: completed.result }

      if (!inputComplete) {
        await admitOne()
      }
    }

    // A source error stops admission, but every request already admitted above
    // is drained and yielded before that error reaches the campaign runner.
    if (sourceError !== undefined) throw sourceError
  } finally {
    // Consumer cancellation also settles active work and closes the upstream
    // iterator; when both fail, the original source error remains primary.
    await Promise.allSettled(active)
    try {
      await iterator.return?.()
    } catch (error) {
      if (sourceError === undefined) throw error
    }
  }
}
