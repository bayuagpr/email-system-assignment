import type {
  CampaignResult,
  PreparationResult,
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"

export class CampaignAccumulator {
  #attempted = 0
  #accepted = 0
  #failed = 0

  recordPreparation(result: PreparationResult): void {
    this.#attempted += 1
    if (result.status === "invalid") {
      this.#failed += 1
    }
  }

  recordBatch(
    batch: ProviderBatch,
    result: ProviderBatchResult,
  ): void {
    if (
      result.status !== "completed" ||
      result.outcomes.length !== batch.recipients.length
    ) {
      this.#failed += batch.recipients.length
      return
    }

    for (const outcome of result.outcomes) {
      if (outcome === "accepted") this.#accepted += 1
      else this.#failed += 1
    }
  }

  toCampaignResult(elapsedMs: number): CampaignResult {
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
