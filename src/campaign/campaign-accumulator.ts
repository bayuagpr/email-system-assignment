import type {
  CampaignResult,
  PreparationResult,
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"

/**
 * Running campaign tally with one invariant: once every prepared recipient is
 * settled, attempted === accepted + failed. toCampaignResult enforces it.
 */
export class CampaignAccumulator {
  #attempted = 0
  #accepted = 0
  #failed = 0

  /** Count one parsed row; an invalid row fails immediately, with no provider
   * work, while a prepared row awaits its batch outcome to become terminal. */
  recordPreparation(result: PreparationResult): void {
    // A parsed row becomes attempted before asynchronous provider work begins.
    // Its accepted/failed terminal state may therefore be recorded later.
    this.#attempted += 1
    if (result.status === "invalid") {
      this.#failed += 1
    }
  }

  /** Fold one terminal batch result into the tally, mapping ordered outcomes
   * to recipients by position. */
  recordBatch(
    batch: ProviderBatch,
    result: ProviderBatchResult,
  ): void {
    if (
      result.status !== "completed" ||
      result.outcomes.length !== batch.recipients.length
    ) {
      // Without one ordered outcome per recipient, individual results cannot be
      // mapped safely, so the entire batch receives exactly one failed outcome.
      this.#failed += batch.recipients.length
      return
    }

    for (const outcome of result.outcomes) {
      if (outcome === "accepted") this.#accepted += 1
      else this.#failed += 1
    }
  }

  /** Return the final CampaignResult; throws while any attempt is unsettled. */
  toCampaignResult(elapsedMs: number): CampaignResult {
    // Never publish partial accounting while prepared recipients are unsettled.
    if (this.#attempted !== this.#accepted + this.#failed) {
      throw new Error("Campaign accounting is incomplete")
    }

    return {
      attempted: this.#attempted,
      accepted: this.#accepted,
      failed: this.#failed,
      elapsedMs,
    }
  }
}
