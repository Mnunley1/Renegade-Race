# Full-payment seat Checkout and recovery

REN-84 is a gated implementation. **No new seat payment is enabled.** Production,
legacy deposit/balance payments and existing payout holds are unchanged.

## Release boundary

`paidSeatPaymentAuthorization.requirePayableSeatAgreement` deliberately rejects
every real request. REN-83 is not deployed, its provider-backed signing check is
blocked, and its nonbinding sandbox agreements explicitly return `payable:false`.
An environment flag cannot override this boundary. Positive payment tests replace
it only inside local test runners; there is no application fixture, public writer,
operator override or production signature seeder.

Before enabling Checkout, integrate a reviewed agreement guard that reads the
exact executed offer/version/hold, both signatures, durable completion artifacts,
unaltered parties and current signatory authority **in the same transactions** as
attempt reservation and purchase confirmation. The evidence reference/version
must remain identical at each boundary. Obtain approval for the exact payable
synthetic test agreement before signatures or a sandbox purchase. Final customer
wording, identity/evidence/retention and pilot approvals are separate gates.

`PAID_SEAT_CHECKOUT_ENABLED` must also be exactly `true`. It stays off in staging;
the independent agreement gate stays closed even if someone changes that flag.
The signing/payment notices in the existing workspace remain unavailable.

The [full-payment refund extension](full-seat-refunds.md) adds a separate policy
ledger, operator execution and evidence-bound refund-settlement dispositions.
REN-85's adapter continues to handle historical deposit/balance bookings; never
disguise a full payment as a deposit. The capture review queue remains read-only,
and refund settlement dispositions cannot release payout/capture/inventory holds.
Event cancellation freezes a full-refund plan while preserving captured evidence;
execution is an explicit operator action. Genuine signed provider acceptance and
combined refund acceptance remain required before enablement.

## Immutable attempts and provider operations

The authenticated driver submits only the offer ID and expected revision.
The server reads the frozen quote, seller/destination, approval and agreement.
It verifies account availability, original manager authority, unique recipient
ownership, persistent payout/review holds and revocation. Stripe owner metadata,
Express account readiness and transfers capability are checked before dispatch
and before returning a payable URL. A lowered seller fee cap requires a fresh
offer rather than silently changing the signed allocation.

`paidSeatPaymentAttempts` is reserved atomically before provider I/O. The hold
points to its current attempt; concurrent calls reuse it. The request snapshots
USD base, grossed-up US card fee, total and platform allocation. Checkout has two
explicit line items and card-only full payment; no client amount, recipient,
tax, discount, installment or alternate return URL is accepted. The application
fee contains the frozen platform fee plus disclosed card fee, preserving the
destination-charge allocation. The participant status API exposes only base,
card fee and full total; seller allocation/provider IDs are not returned there.

Checkout expires no later than the original hold. Stripe requires at least a
30-minute creation window; this implementation reserves a 31-minute margin and
caps each session at 23 hours. A valid open session is reused until expiry.
Retries never extend inventory. The same attempt/customer/parameters and
`paid-seat-full-v1:<attemptId>` idempotency key recover uncertain creation.
The retry window is capped at 20 hours, before Stripe's documented 24-hour
minimum idempotency retention. An uncertain request is never retried under a new
key. Near-expiry unknown creation can fail closed and require operator review.

An explicit durable dispatch marker distinguishes a request never sent from an
unknown external outcome. Undispatched failures can retire safely; dispatched
ambiguity keeps the attempt/account operation. Only canonical expired Checkout
**and** no PaymentIntent or a canceled PaymentIntent permit replacement. A failed
card attempt with an open session reuses that session. Processing, unknown,
partially captured and inconsistent outcomes cannot create a second payable
attempt. Expiring Checkout is not treated as independent proof that a processing
intent cannot succeed. Managed Checkout intents are not blindly canceled.

## Trusted observations and capacity

The existing signed, platform-scoped webhook ingress routes distinct
`bookingType=paid_seat_v1` metadata ahead of legacy payment handlers. It passes
object references to canonical session/intent/charge retrieval. No event resend
or new subscription is required. Webhook receipt is recorded only after durable
reconciliation; transient read failure can retry. A five-minute bounded sweep and
the driver's explicit recovery action handle browser close/missed callbacks.
The sweep never creates Checkout or expires a durable uncertainty lock by age.

Observations verify session/intent/charge identities and metadata, mode,
customer, amount/currency, exact offer/version/hold/agreement, destination and
application fee. Observation versions prevent older requests overwriting newer
observations. Review is sticky. An already-valid paid purchase is not canceled
merely because authority or payout readiness changes afterward; a newly observed
dispute/refund/conflicting capture still requires review.

A successful canonical capture is confirmed once, transactionally, only while
the original capacity is still live and all prerequisites still hold. The
purchase records the provider's charge creation time separately from the server's
capture observation time; charge creation is not asserted to be exact capture
time. A capture observed after expiry cannot reclaim expired/released capacity,
even if the charge was created earlier. A confirmed inventory row permanently
occupies capacity; its old expiry job or proposal withdrawal cannot release it.
Material revisions require cancellation/refund review rather than a new charge.

Unknown, late, stale, mismatched or disputed captures create held operator
records with available provider references. Unknown paid Checkout-only events
also inspect their PaymentIntent, so review does not depend on a later PI event.
Unresolved attempts/purchases/reviews block account deletion and seller retirement;
known seller reviews also block other new destination charges through the shared
payout guard. No transfer, refund, event resend or payout-hold release is added.

## Participant and operator UI

The private offer page shows the server-authoritative amount/fee/total and status.
Opening/recovering Checkout is explicit and session-isolated. A returned link
must be HTTPS on exactly `checkout.stripe.com`, match the subscribed attempt and
remain unexpired and server-authorized. Redirects and action responses never
mark a purchase paid. Admin seat-capture reviews include the separate read-only
full-payment/unknown-payment queue, behind operator authorization.

## Verification

Run the payment-domain, real-gate, provider-transport and checkout UI suites, full
backend/web/admin tests, types/lint, document guard and required PR/dev builds.
Local positive tests use provider/signature doubles; they are not a genuine
Documenso or Stripe purchase. In staging verify authenticated driver/seller status,
unsigned start rejection, unrelated/anonymous denial, operator queue privacy and
responsive unavailable UI; confirm no new attempt/customer/session/charge was
created. Repeat production/staging code, financial-ledger and payout-hold
preservation checks. Signed sandbox success/failure and complete refund support
remain release gates, not passed acceptance while REN-83 is blocked.

Provider references: [Checkout creation](https://docs.stripe.com/api/checkout/sessions/create),
[idempotency retention](https://docs.stripe.com/api/idempotent_requests),
[Checkout expiry](https://docs.stripe.com/api/checkout/sessions/expire), and
[managed PaymentIntent cancellation](https://docs.stripe.com/api/payment_intents/cancel).
