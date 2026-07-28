import { describe, expect, it } from "vitest"
import { CampaignAccumulator } from "../../src/campaign/campaign-accumulator.js"
import type { ProviderBatch } from "../../src/domain/types.js"

describe("Campaign accounting", () => {
  it("counts every invalid preparation as attempted and failed", () => {
    // Case: a row that fails local validation.
    // Steps: record one invalid preparation.
    // Assert: it is both attempted and failed; nothing is accepted.
    const accounting = new CampaignAccumulator()

    accounting.recordPreparation({
      status: "invalid",
      rawEmail: "not-an-email",
    })

    expect(accounting.toCampaignResult(125)).toEqual({
      attempted: 1,
      accepted: 0,
      failed: 1,
      elapsedMs: 125,
    })
  })

  it("combines preparation and ordered provider outcomes", () => {
    // Case: a run mixing one invalid row with a 3-recipient provider batch.
    // Steps: record the invalid row, three valid preparations, then a batch
    //   result with one "failed" outcome in the middle.
    // Assert: 4 attempted = 2 accepted + 2 failed, ordered outcomes mapped
    //   to the right tallies.
    const accounting = new CampaignAccumulator()
    accounting.recordPreparation({
      status: "invalid",
      rawEmail: "not-an-email",
    })
    for (const recipient of providerBatch.recipients) {
      accounting.recordPreparation({
        status: "prepared",
        recipient,
        usedNameFallback: false,
      })
    }

    accounting.recordBatch(providerBatch, {
      status: "completed",
      outcomes: ["accepted", "failed", "accepted"],
    })

    expect(accounting.toCampaignResult(250)).toEqual({
      attempted: 4,
      accepted: 2,
      failed: 2,
      elapsedMs: 250,
    })
  })

  it.each(["timed-out", "failed"] as const)(
    "counts every recipient in a %s batch as failed exactly once",
    (status) => {
      // Case: a batch that never produced per-recipient outcomes.
      // Steps: prepare three recipients, then record the terminal status.
      // Assert: every recipient is failed exactly once; none is accepted.
      const accounting = new CampaignAccumulator()
      for (const recipient of providerBatch.recipients) {
        accounting.recordPreparation({
          status: "prepared",
          recipient,
          usedNameFallback: false,
        })
      }

      accounting.recordBatch(providerBatch, { status })

      expect(accounting.toCampaignResult(375)).toEqual({
        attempted: 3,
        accepted: 0,
        failed: 3,
        elapsedMs: 375,
      })
    },
  )

  it("counts an incomplete provider outcome list as a whole-batch failure", () => {
    // Case: the provider returns fewer outcomes than recipients.
    // Steps: prepare three recipients; record a "completed" batch with only
    //   one outcome.
    // Assert: the mismatched list cannot be mapped, so all three fail.
    const accounting = new CampaignAccumulator()
    for (const recipient of providerBatch.recipients) {
      accounting.recordPreparation({
        status: "prepared",
        recipient,
        usedNameFallback: false,
      })
    }

    accounting.recordBatch(providerBatch, {
      status: "completed",
      outcomes: ["accepted"],
    })

    expect(accounting.toCampaignResult(500)).toEqual({
      attempted: 3,
      accepted: 0,
      failed: 3,
      elapsedMs: 500,
    })
  })

  it("does not produce a Campaign Result while outcomes are incomplete", () => {
    // Case: the result is requested while a preparation is still unsettled.
    // Steps: record one valid preparation and no batch result.
    // Assert: toCampaignResult throws instead of publishing partial tallies.
    const accounting = new CampaignAccumulator()
    accounting.recordPreparation({
      status: "prepared",
      recipient: providerBatch.recipients[0]!,
      usedNameFallback: false,
    })

    expect(() => accounting.toCampaignResult(625)).toThrow(
      "Campaign accounting is incomplete",
    )
  })
})

// Shared three-recipient batch reused across the accounting cases.
const providerBatch: ProviderBatch = {
  templateId: "promotion-2026",
  recipients: [
    { email: "ada@example.com", resolvedName: "Ada" },
    { email: "grace@example.com", resolvedName: "Grace" },
    { email: "margaret@example.com", resolvedName: "Margaret" },
  ],
}
