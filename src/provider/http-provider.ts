import { Pool } from "undici"
import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"
import type { ProviderAdapter } from "./submit-batches.js"

export class HttpProvider implements ProviderAdapter {
  readonly #pool: Pool

  constructor(endpoint: string, maxInFlight: number) {
    this.#pool = new Pool(endpoint, { connections: maxInFlight })
  }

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
        await response.body.dump()
        return { status: "failed" }
      }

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
      if (signal.aborted) return { status: "timed-out" }
      return { status: "failed" }
    }
  }

  async close(): Promise<void> {
    await this.#pool.close()
  }
}
