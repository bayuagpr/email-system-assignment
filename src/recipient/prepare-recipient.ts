import type {
  PreparationResult,
  RecipientInput,
} from "../domain/types.js"

const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_EMAIL_BYTES = 320
const MAX_NAME_BYTES = 1_024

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

export async function* prepareRecipients(
  inputs: AsyncIterable<RecipientInput>,
): AsyncIterable<PreparationResult> {
  for await (const input of inputs) {
    yield prepareRecipient(input)
  }
}
