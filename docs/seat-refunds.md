# Seat refunds and settlement review

REN-85 implements durable seat refund reconciliation for existing deposit/balance
payments. It does not launch paid-seat v1, change production, release legacy payout
holds, or implement automatic compensating transfers. Full-payment offers and
contracts remain separate release work. See [full-payment seat refunds](full-seat-refunds.md)
for REN-84's separate ledger, operator actions and preserved hold boundaries.

## Customer reimbursement and host settlement

A canceled seat and a submitted refund are different facts. Cancellation records
an immutable per-phase refund plan before provider I/O. `seatRefundAttempts` then
reserves positive integer cents and a stable provider idempotency key before any
refund POST. Concurrent requests, requested/pending reservations and successful
refunds count against the cumulative entitlement. Unknown or failed submissions
are not blindly repeated, including after provider idempotency retention expires.

Only fresh provider GETs establish reimbursement. The original booking, phase,
PaymentIntent, charge, USD amount, captured fee allocation, destination and seller/
driver metadata must match. Refunds are discovered across every provider page;
manual or legacy refunds are adopted under review before new submissions. Newly
created refunds carry the durable attempt ID for crash recovery. A webhook body
is a trigger to reread the provider, never the current financial state itself.

Observation versions prevent an older in-flight read from overwriting newer
state. Pending, succeeded, failed, canceled and uncertain outcomes remain distinct.
A genuine succeeded-to-failed transition removes settled customer cents and opens
review. Partial reimbursement never labels a phase fully refunded. Participant
booking projections and `seatRefunds.participantStatus` expose sanitized totals and
statuses, not private operator evidence.

The established card-fee-inclusive refund schedule remains in force for existing
seat payments. Date-only legacy bookings retain their current UTC-date calculation;
REN-82 owns the approved v1 check-in instant/timezone implementation. Do not silently
rewrite historical cancellation cutoffs or prices during reconciliation.

## Holds, liabilities and account lifecycle

`seatSettlementReviews` is separate from `payoutRecoveryCases`. Failed/ambiguous
refunds, external refunds and unverifiable provider bindings enter an operator
review hold. New payments to that seller use the existing shared payment gate and
fail closed while review is held. No existing payout case or account-owner link is
changed by a refund observation, refresh, disposition or retirement.

Customer refund obligations remain distinct from verified host allocation. A
failed customer refund continues blocking identity deletion and seller retirement
until actual reimbursement satisfies its entitlement, even if a host allocation
case has been resolved. Booking-wide refund operation reservations complete only
when every planned deposit/balance target is fulfilled with no pending/unknown
attempt or held review. Deposit success alone cannot release the balance obligation.

## Operator workflow

Platform operators use **Admin → Payments → Seat refunds**. An ordinary Clerk
organization administrator has no support authority. Every request checks signed
operator identity, account availability and the supplied viewer ID; review actions
also require the exact current revision.

1. Inspect customer status, requested/settled amounts and immutable provider
   references. "Failed" never means the customer received money. A submitted
   request without a verified observation is not safe to retry.
2. **Refresh provider evidence** performs GETs only. Refresh start atomically
   invalidates previous evidence, so a failed or still-running refresh cannot leave
   an old closing proof usable. Updated state/revisions require rereview.
3. Compare actual connected-account allocation with the independent expected
   allocation from the original seller net and successful gross reimbursement.
   Transfer reversals, application-fee refunds and their balance-transaction links
   must be verified; missing, unexplained or changed provider facts stay held.
   A manual full refund without seller-fund recovery must not appear balanced.
   Even a one-cent unexplained difference stays under review.
4. Record a restricted evidence reference, notes and explicit confirmation.
   **Keep held** records a disposition without clearing the case. **Record verified
   allocation** requires a complete matching provider snapshot, zero difference,
   no newer in-flight observation and evidence at most 60 seconds old. It records
   host settlement only; it does not change customer refund facts or move money.
5. A failure before submission can have no attempt/charge yet. Refresh must first
   verify the actual capture and complete refund list. **Clear preparation review**
   requires fresh bound evidence and no unknown/requested/pending refund attempt;
   any discovered refund must already be reconciled in the ledger. Other refund
   reviews remain independent. Clearance issues no refund.
6. A separately controlled retry may rerun the existing internal booking refund
   job at its original planned entitlement after preparation clearance. Never
   invent a larger percentage, change recipient, create a second refund for an
   uncertain POST, or assume an empty list permits retry after an ambiguous
   submission. Such cases stay held for provider/operator investigation.

No action here sends a compensating transfer, releases a payout hold, changes a
recipient, treats an evidence reference as proof of payment, or resends an event.
If manual financial remediation is needed, obtain separate approval and preserve
its provider references; refreshing/closing a case is not that approval.

## Event cancellation

`seatRefunds.cancelTeamEvent` closes a team's offerings and enumerates its open
seat bookings in a future event, preserving every record. An explicit financial
manager or platform operator must supply a reason. Other teams and completed
bookings are unaffected. Captured phases receive a full refund plan before jobs
are queued; unpaid requests are canceled without a refund. Retrying does not queue
a second refund or promote a waitlist for the canceled event. Requests larger than
the supported batch or events already underway fail closed for operator review.
The general booking workspace remains REN-86; this backend action does not add an
unreviewed mass-cancellation button to public discovery.

## Verification and rollout

Use isolated synthetic users and Stripe test mode only for this issue. Verify
pending-to-success and succeeded-to-failed via native test events; do not resend
past events or fabricate provider financial facts. Replay/order/signature and
failure injection belong in isolated mocked-transport tests. Preserve the existing
production config and all payout-hold rows by before/after read-only fingerprints.
Keep synthetic failed-settlement cases held as evidence rather than moving money
or falsifying resolution to make cleanup look complete.

The release follows [the shared backend workflow](backend-workflow.md) and required
CI. Stage the backend and admin frontend together after checks pass; record exact
commits, environment/runtime, synthetic resources and any remaining holds in Linear.
Production requires separate approval from its verified baseline. Final contract,
full-payment and legacy Checkout recovery gates remain REN-81–REN-87.

Provider references: [refund outcomes](https://docs.stripe.com/refunds),
[destination-charge behavior](https://docs.stripe.com/connect/destination-charges),
[asynchronous sandbox refunds](https://docs.stripe.com/testing#refunds).
