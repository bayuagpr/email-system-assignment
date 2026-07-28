import { createServer, type Server } from "node:http"
import { setTimeout as delay } from "node:timers/promises"
import type { ProviderBatch } from "../domain/types.js"

export type MockHandle = {
  endpoint: string
  server: Server
  requestCount(): number
  receivedBatches(): readonly ProviderBatch[]
}

export async function startMock(config: {
  templateId: string
  latencyMs:
    | number
    | ((batch: ProviderBatch, requestNumber: number) => number)
  failureRate: number
  random?: () => number
  captureReceivedBatches?: boolean
}): Promise<MockHandle> {
  let requestCount = 0
  const receivedBatches: ProviderBatch[] = []
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/batches") {
      response.writeHead(404).end()
      return
    }
    requestCount += 1

    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }

    let batch: ProviderBatch
    try {
      batch = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProviderBatch
    } catch {
      response.writeHead(400).end()
      return
    }
    // Batch history exists for integration assertions but is disabled during
    // resource benchmarks so test observability cannot create O(n) retention.
    if (config.captureReceivedBatches ?? true) {
      receivedBatches.push(batch)
    }

    const latencyMs =
      typeof config.latencyMs === "function"
        ? config.latencyMs(batch, requestCount)
        : config.latencyMs
    await delay(latencyMs)

    if (batch.templateId !== config.templateId) {
      response.writeHead(404).end()
      return
    }
    if (!Array.isArray(batch.recipients)) {
      response.writeHead(400).end()
      return
    }
    if ((config.random ?? Math.random)() < config.failureRate) {
      response.writeHead(503).end()
      return
    }

    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        outcomes: batch.recipients.map(() => "accepted"),
      }),
    )
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })

  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("Mock provider did not bind to a TCP port")
  }

  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    server,
    requestCount: () => requestCount,
    receivedBatches: () => receivedBatches,
  }
}

export async function stopMock(handle: MockHandle): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    handle.server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
    handle.server.closeAllConnections()
  })
}
