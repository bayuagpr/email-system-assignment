export type CampaignConfig = {
  inputPath: string
  templateId: string
  batchSize: number
  maxInFlight: number
  requestTimeoutMs: number
  providerLatencyMs: number
  failureRate: number
  failurePath: string
}

export const DEFAULTS = {
  batchSize: 50,
  maxInFlight: 100,
  requestTimeoutMs: 30_000,
  providerLatencyMs: 200,
  failureRate: 0,
} as const

export type CampaignResult = {
  attempted: number
  accepted: number
  failed: number
  elapsedMs: number
  failurePath: string
}

export type RecipientInput = {
  email: string
  name?: string
}

export type PreparedRecipient = {
  email: string
  resolvedName: string
}

export type PreparationResult =
  | {
      status: "prepared"
      recipient: PreparedRecipient
      usedNameFallback: boolean
    }
  | {
      status: "invalid"
      rawEmail: string
    }

export type ProviderBatch = {
  templateId: string
  recipients: PreparedRecipient[]
}

export type ProviderBatchResult =
  | { status: "completed"; outcomes: Array<"accepted" | "failed"> }
  | { status: "failed" }
  | { status: "timed-out" }
