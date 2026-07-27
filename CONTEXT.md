# Email Campaigns

This context describes the language used to prepare and deliver promotional email campaigns to large recipient populations.

## Language

**Marketing Consent**:
The recorded permission that makes a customer eligible to receive promotional email. Every customer supplied as a campaign target is assumed to have this permission initially.
_Avoid_: Generic consent, permission

**Recipient Set**:
The trusted, fixed collection of customers supplied for one campaign, containing one unique email address per customer. Eligibility, suppression, and deduplication occur outside the sender and are not repeated during delivery.
_Avoid_: Mailing list, audience

**Campaign**:
One promotional message intended for one delivery attempt to every customer in a Recipient Set, with recipient-specific Personalization.
_Avoid_: Blast, bulk job

**Provider Acceptance**:
The email provider's acknowledgement that a personalized message has been queued for delivery.
_Avoid_: Delivered, inboxed, sent

**Campaign Result**:
The final record produced after every valid recipient batch has been attempted, containing attempted, provider-accepted, and failed recipient counts, total elapsed time, and a reference to the recorded failed addresses. A failure does not prevent unrelated recipients from being attempted.
_Avoid_: Delivery report, success response

**Personalization**:
The recipient-specific name value applied to the otherwise shared Campaign message. When a customer has no name, the canonical fallback is “there.”
_Avoid_: Custom message, individualized content

**Campaign Template**:
The provider-stored shared subject and body used by a Campaign. Personalization values are supplied separately for each recipient.
_Avoid_: Email body, local template
