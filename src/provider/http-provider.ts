import { Pool } from "undici"
import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"
import type { ProviderAdapter } from "./submit-batches.js"

/** ProviderAdapter over an undici connection pool sized to maxInFlight. */
export class HttpProvider implements ProviderAdapter {
  readonly #pool: Pool

  constructor(endpoint: string, maxInFlight: number) {
    this.#pool = new Pool(endpoint, { connections: maxInFlight })
  }

  /**
   * POST one batch and map the exchange to a terminal ProviderBatchResult:
   * "completed" with the provider's ordered outcomes, "failed" for non-2xx
   * responses, malformed payloads, or connection errors, and "timed-out"
   * when the local deadline fires. Never retries (see catch below).
   */
  async submitBatch(
    batch: ProviderBatch,
    options: { timeoutMs: number },
  ): Promise<ProviderBatchResult> {
    const signal = AbortSignal.timeout(options.timeoutMs)

    try {
      const response = await this.#pool.request({
        path: "/v1/batches",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(batch),
        signal,
      })

      if (response.statusCode < 200 || response.statusCode >= 300) {
        // Consuming the body releases this connection back to Undici's pool.
        await response.body.dump()
        return { status: "failed" }
      }

      // Outcomes are positional, so a missing or short list cannot be mapped
      // to recipients and the whole batch counts as failed.
      const payload = (await response.body.json()) as {
        outcomes?: Array<"accepted" | "failed">
      }
      if (
        !Array.isArray(payload.outcomes) ||
        payload.outcomes.length !== batch.recipients.length
      ) {
        return { status: "failed" }
      }

      return { status: "completed", outcomes: payload.outcomes }
    } catch {
      // A local deadline cannot prove whether the remote side accepted work, so
      // callers receive a terminal timeout and deliberately do not retry here.
      if (signal.aborted) return { status: "timed-out" }
      return { status: "failed" }
    }
  }

  /** Drain the pool; resolves after in-flight requests have settled. */
  async close(): Promise<void> {
    await this.#pool.close()
  }
}
