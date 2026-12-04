# Full-payment seat refunds and operator resolution

This REN-84 extension covers full-payment attempts and purchases only. Historical
seat deposits/balances retain the separate [REN-85 ledger](seat-refunds.md).
Checkout remains unavailable behind the real payable-agreement guard. This work
does not authorize signing, payment enablement, a production rollout, live
transactions, event resends or payout-hold release.

## Policy and original payment

A cancellation freezes one server-derived plan against the exact original
full-payment attempt/offer version. Refund entitlement includes the original card
fee: driver cancellation at least 14 elapsed days before check-in is 100%; at
least 7 days is 50%; closer cancellation is 0%. Team/event cancellation before
delivery is 100%. The server uses the snapshotted check-in instant and original
USD cents, never current listing prices, client percentages or a replacement
recipient. Later plan retries cannot increase a frozen entitlement.

A known invalid or late capture requires exact canonical original-attempt binding
before any reimbursement can be executed. A reference or copied Stripe metadata
alone cannot establish that binding. Truly unmatched, mismatched or disputed
captures stay under review; operators cannot make an arbitrary payment refundable
by entering an evidence reference.

Authenticated participants can request cancellation only when the server exposes
the current driver/team capability for the purchased seat. The form requires a
reason and confirmation; it records the policy plan, never submits a refund.
Underway/delivered seats require operator dispute review rather than retroactive
self-service cancellation. Unpaid offers show no cancellation-of-purchase control.

## Reservation, execution and reconciliation

Only a platform operator may execute a policy refund. A durable reservation,
integer cents and stable provider idempotency key are recorded before the POST.
Successful refunds and outstanding requested/pending/uncertain attempts count
against entitlement and captured funds. Unknown submission outcomes stay locked;
a refresh, an empty first provider page or elapsed time cannot authorize a second
refund. The original provider objects and every refund page must be reconciled
before submission. Externally created refunds are adopted into evidence under
review rather than ignored when calculating the remaining amount. An unplanned
refund on a known purchase first requires a legitimate cancellation plan; its
capture review stays held and its webhook remains unacknowledged rather than
inventing a refund entitlement. Creating a plan does not establish returned money.

Provider reads bind the original attempt, offer version, parties, customer,
Checkout session, PaymentIntent, charge, USD gross amount, mode, destination and
application fee. Refunds return to the original charge/payment method. They do not
use today's payout link and cannot choose another recipient.

Requested, pending, succeeded, failed, canceled and uncertain outcomes remain
distinct. Only canonical provider observations establish settled customer cents;
a submitted request, redirect, operator note or success toast is insufficient.
Observation versions prevent stale reads overwriting newer state. A verified
succeeded-to-failed outcome removes settled customer cents and reopens review.
Authenticated refund webhooks trigger canonical reads; event arrival order is not
financial truth. Read-only recovery must never submit a new refund.

## Operator workflow

Admin's separate **Payments → Full-payment seat refunds** page distinguishes
explicit policy refund submission from GET-only evidence refresh and evidence-only
settlement dispositions. Ordinary team members, financial managers and Clerk
organization administrators do not acquire platform-operator powers. Requests
check the signed operator, current account, viewer ID and review revision.

Refresh invalidates old closing evidence before network access. A verified
allocation disposition requires a complete current provider snapshot, matching
refund observations, no newer read in flight, zero unexplained allocation
difference and evidence no older than 60 seconds. Operator evidence references
and notes are audit context, not proof of reimbursement. Failed or incomplete
refresh cannot leave a previous closing proof usable.

Customer reimbursement and seller allocation are separate. Transfer reversals,
application-fee refunds and their balance-transaction provenance must support the
independent expected seller allocation. A one-cent unexplained difference stays
held. No compensating transfer is issued. Retained processor cost follows the
approved commercial policy; it is not silently deducted from reimbursement.

A disposition may resolve the new refund-settlement review; it does not release
an existing payout-recovery case, capture review, inventory review or other
account liability. Automatic inventory release/waitlist promotion after settlement
is outside this gated refund slice; do not claim complete paid-seat cancellation
lifecycle acceptance while those reviews remain held. Participants see sanitized reimbursement totals/statuses, not
operator notes, evidence references or provider account identifiers. Captured
history is preserved and unresolved obligations continue blocking deletion and
seller retirement.

## Verification and staging boundary

Run domain/provider/webhook regressions, participant/operator UI tests, complete
backend/web/admin suites, types, lint, public-document guard and required PR/dev
builds. Cover exact 14/7-day boundaries, zero/partial/full entitlements, concurrent
execution, uncertain POST, pending-to-success, succeeded-to-failure, replay,
stale observations, manual refunds, amount/mode/recipient tampering, evidence
freshness and cross-role access. Test existing rental/coaching/invoice and legacy
seat paths as regressions.

Positive provider/signature fixtures belong only in local test runners. Staging
has no legitimate signed full-payment purchases while REN-83 is blocked. Do not
add a fake paid purchase, forged agreement or public fixture writer to manufacture
provider acceptance. Verify real staging authorization/denial, available empty
states, participant quote/status and disabled checkout; record genuine provider
acceptance as pending. Verify original production code/deployment references,
financial/refund ledgers and all payout holds before and after. Close/deactivate
only task-owned nonpayable fixtures and end their test sessions.

Provider references: [refund outcomes and original-payment destinations](https://docs.stripe.com/refunds),
[destination-charge refunds](https://docs.stripe.com/connect/destination-charges),
[idempotency retention](https://docs.stripe.com/api/idempotent_requests).
