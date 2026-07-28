import { createServer, type Server } from "node:http"
import { setTimeout as delay } from "node:timers/promises"
import type { ProviderBatch } from "../domain/types.js"

/** Live mock server: base URL for clients plus test-inspection accessors. */
export type MockHandle = {
  endpoint: string
  server: Server
  requestCount(): number
  receivedBatches(): readonly ProviderBatch[]
}

/**
 * Start a loopback HTTP server simulating the provider's POST /v1/batches:
 * one fixed template, configurable latency and failure rate, one "accepted"
 * outcome per recipient. Resolves the MockHandle once the port is bound.
 */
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
    // Only the provider's batch endpoint exists; everything else 404s.
    if (request.method !== "POST" || request.url !== "/v1/batches") {
      response.writeHead(404).end()
      return
    }
    requestCount += 1

    // Buffer the whole request body before parsing it as one batch.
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

    // Injectable latency and randomness make failure and ordering scenarios
    // deterministic in tests while retaining realistic defaults in benchmarks.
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
    // Roll (injectable) randomness against the failure rate to simulate 503s.
    if ((config.random ?? Math.random)() < config.failureRate) {
      response.writeHead(503).end()
      return
    }

    // Healthy path: accept every recipient, in submission order.
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        outcomes: batch.recipients.map(() => "accepted"),
      }),
    )
  })

  // Bind an ephemeral loopback port; resolve only once listening (or fail).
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

/** Stop accepting connections and abort delayed in-flight mock requests. */
export async function stopMock(handle: MockHandle): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    handle.server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
    // Abort delayed mock requests so they cannot leak handles between tests.
    handle.server.closeAllConnections()
  })
}
