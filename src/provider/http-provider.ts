import { Pool } from "undici"
import type {
  ProviderBatch,
  ProviderBatchResult,
} from "../domain/types.js"

export class HttpProvider {
  readonly #pool: Pool

  constructor(endpoint: string) {
    this.#pool = new Pool(endpoint, { connections: 1 })
  }

  async submitBatch(
    batch: ProviderBatch,
    timeoutMs: number,
  ): Promise<ProviderBatchResult> {
    const response = await this.#pool.request({
      path: "/v1/batches",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(batch),
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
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
  }

  async close(): Promise<void> {
    await this.#pool.close()
  }
}
