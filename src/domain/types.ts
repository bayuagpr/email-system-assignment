// Domain language is defined in CONTEXT.md; these types are its code embodiment.

/** Everything one campaign run needs, from input file to provider behavior. */
export type CampaignConfig = {
  inputPath: string
  templateId: string
  batchSize: number
  maxInFlight: number
  requestTimeoutMs: number
  // Mock-simulation knobs: consumed only when no real provider is injected
  // and the run falls back to the built-in local mock provider.
  providerLatencyMs: number
  failureRate: number
}

/** CLI fallback values, tuned for the local mock demonstration. */
export const DEFAULTS = {
  batchSize: 50,
  maxInFlight: 100,
  requestTimeoutMs: 30_000,
  providerLatencyMs: 200,
  failureRate: 0,
} as const

/**
 * Final accounting of one run. attempted always equals accepted + failed;
 * elapsedMs measures campaign processing only, excluding provider setup.
 */
export type CampaignResult = {
  attempted: number
  accepted: number
  failed: number
  elapsedMs: number
}

/** One raw CSV row; name is absent when the input has no name column. */
export type RecipientInput = {
  email: string
  name?: string
}

/** Validated recipient with the canonical Personalization already resolved. */
export type PreparedRecipient = {
  email: string
  resolvedName: string
}

/**
 * Outcome of preparing one row, recorded for every parsed row so preparation
 * never throws on bad data: "prepared" carries the deliverable recipient,
 * "invalid" keeps the offending email for accounting.
 */
export type PreparationResult =
  | {
      status: "prepared"
      recipient: PreparedRecipient
      // Recorded for fallback accounting (PRD); not yet consumed by delivery.
      usedNameFallback: boolean
    }
  | {
      status: "invalid"
      rawEmail: string
    }

/** One provider request: the shared template plus its ordered recipients. */
export type ProviderBatch = {
  templateId: string
  recipients: PreparedRecipient[]
}

/**
 * Terminal result of one submission; outcomes map to recipients by array
 * position. "timed-out" means the remote outcome is unknowable, so the sender
 * deliberately never retries. Any non-"completed" result fails every
 * recipient in the batch.
 */
export type ProviderBatchResult =
  | { status: "completed"; outcomes: Array<"accepted" | "failed"> }
  | { status: "failed" }
  | { status: "timed-out" }
