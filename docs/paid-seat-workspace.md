# Paid-seat workspace

REN-86's first slice adds a private overview at `/motorsports/bookings`, reachable
from the signed-in Grid menu and offer/announcement tools. It uses the existing
`NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED` rollout flag. Deploy the additive backend
before the frontend; see [backend workflow](backend-workflow.md).

## Participant views

The driver view lists that account's latest 100 proposals and 100 historical-system
seat bookings. The team view requires current explicit financial-view authority;
ordinary organization membership is insufficient. Account/session/organization
changes remount subscriptions and selections. Query errors offer retry without
showing another account's records.

Offer summaries use the immutable listing/offer version, quoted USD seat price,
US card-processing fee and full total. Driver account names distinguish
proposals for the same car/event; offer names are frozen at issue time, while
older bookings use public account names without an email fallback. Check-in and hold instants use the stored
event timezone. A live countdown transitions at the deadline without waiting for
a server cron. Waitlisting reserves nothing, and a signature or redirect never
confirms a booking. The existing private offer detail remains the place for
revision history, eligibility, inclusions/exclusions, cancellation rules and
server-authorized inventory approval/withdrawal.

Historical seat bookings remain a separate read-only section, with their stored
price/deposit/balance and explicit recorded payment and refund states. Missing
payment status is unknown. They do not acquire a new full-payment quote, inferred
card fee or synthetic signing status. Calendar dates display in a fixed UTC date
context so device timezone cannot move the day. Refund requested/pending/failed
is distinct from settled money. The server returns an allowlisted projection,
excluding provider IDs, private messages and restricted eligibility evidence.

A conversation link appears only for an active conversation where the caller is
an actual participant and has not deleted it. Financial authority or operator
access never grants another person's inbox. Historical drivers and sellers retain
their own booking access; removed delegates cannot retain current team access.

**Signing and payment controls are unavailable in every state in this slice.**
No signing/provider module or payment mutation is imported by the new workspace,
and its workspace signing/payment capabilities remain false. The offer page now
contains the separate [REN-84 gated checkout panel](paid-seat-checkout.md), which
shows the frozen quote but cannot start payment while the agreement boundary is
closed. REN-83 and REN-84 must complete separate verified integrations before
enabling either control. The legacy booking
detail exposes no cancellation/refund mutation that could move money.

## Private in-app notices

Issuing a new offer version schedules a generic notice to its driver. An
idempotent retry of the same version sends no second notice. The notice contains
only local references and an authenticated link, not agreement text, private
eligibility evidence, recipient accounts or quoted amounts.

When approval actually obtains inventory, one reminder is scheduled for an hour
before expiry (immediately for a shorter hold). The handler rechecks the exact
version, current eligibility, held state and unchanged deadline; a durable marker
prevents repeated reminder creation. It skips released, expired, waitlisted,
review and obsolete versions. Notification preferences still apply. Reminders do
not reserve, release, extend or confirm inventory. Existing approval, withdrawal,
expiry, waitlist and refund notices remain in use. Signature/payment notifications
await the real integrations rather than fabricated completion events.

## Operator visibility

Admin `/payments/seat-captures` displays the existing operator-only capture-review
queue. It preserves exact offer/version/hold/payment-attempt references and UTC
observation timestamps. A capture review does not establish a paid booking, a
completed refund or a released hold. There are no provider-refresh, payment,
transfer or resolution controls on this new read-only page. Existing audited
refund settlement support stays at `/payments/seat-refunds`; all payout holds
remain enforced. The capture API's existing bounded safety limit remains in force.

## Verification and remaining acceptance

Run backend and web tests, admin regressions, workspace types/lint, required PR CI
and both application builds. In staging verify authenticated driver/team and
ordinary-member denial, participant-only links, active/history/empty/error states,
hold deadlines, operator denial/queue access, and 320/375/768/desktop layouts and
keyboard controls. Use only marked synthetic identities and nonpayable fixtures;
record cleanup, session revocation and original financial/hold fingerprints.

This slice does not complete all of REN-86. Signed-copy actions, payment attempts,
paid-booking confirmation, signature/payment notifications and the complete
combined booking workspace still depend on REN-83/REN-84 and final REN-87
acceptance. Production and all payout holds must remain unchanged during this work.
