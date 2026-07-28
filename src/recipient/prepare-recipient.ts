import type {
  PreparationResult,
  RecipientInput,
} from "../domain/types.js"

// Deliberately permissive shape check; the provider stays the authority on
// deliverability, so only obviously malformed addresses are rejected here.
const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// RFC 5321 path limit: 64 local-part bytes + "@" + 255 domain bytes.
const MAX_EMAIL_BYTES = 320
// Generous ceiling that still stops pathological rows.
const MAX_NAME_BYTES = 1_024

/**
 * Validate and normalize one row. Returns a PreparationResult: "invalid"
 * (keeping the trimmed offending email) or "prepared" with whitespace
 * trimmed and a blank name resolved to the canonical "there" fallback.
 */
export function prepareRecipient(
  input: RecipientInput,
): PreparationResult {
  const email = input.email.trim()
  const name = input.name?.trim() ?? ""

  if (
    !SIMPLE_EMAIL.test(email) ||
    Buffer.byteLength(email, "utf8") > MAX_EMAIL_BYTES ||
    Buffer.byteLength(name, "utf8") > MAX_NAME_BYTES
  ) {
    return { status: "invalid", rawEmail: email }
  }

  return {
    status: "prepared",
    recipient: {
      email,
      resolvedName: name || "there",
    },
    usedNameFallback: name.length === 0,
  }
}

/**
 * Yield one PreparationResult per input row, in order. Invalid rows become
 * results, never errors, so one bad row never stops the stream.
 */
export async function* prepareRecipients(
  inputs: AsyncIterable<RecipientInput>,
): AsyncIterable<PreparationResult> {
  for await (const input of inputs) {
    yield prepareRecipient(input)
  }
}
