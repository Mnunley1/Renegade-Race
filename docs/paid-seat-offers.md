# Versioned Grid paid-seat offers

REN-81 builds non-payable proposals on REN-80's approved commercial rules and
verified seller/financial-manager authorization. REN-80 remains In Review for
final agreement wording/provider decisions. Those are REN-83/pre-use and REN-87
release gates, rather than a blocker to this proposal foundation.

## Identity and snapshots

`paidSeatListings` is canonical per `teamCarId`. A manager explicitly links that
car's endurance event to the same team's Grid race/practice event. Both calendars
must agree on dates; active series/event/car/team and the verified seller
association must match. Check-in is an explicit epoch instant plus IANA timezone,
validated on the event's first local date. Dates/names never select or create an
event, and UTC midnight is never inferred. Event/car/association links cannot be
retargeted after creation.

Saving drafts appends immutable `paidSeatListingVersions`; expected revisions
prevent stale writes. Publishing requires complete entitlement, inclusions,
exclusions, eligibility, USD cents, seat count and an explicit attestation that
mandatory charges have been resolved. This is publication for review, not an
approved payable offer. Public catalogs omit account, destination and private
eligibility evidence. They label availability as unreserved and link compatible
existing announcements for free inquiries.

A financial manager issues a private driver-specific proposal from an existing
Grid inquiry, team application or active driver profile for recruitment. Source
IDs must belong to the correct team/event. The driver/payer is derived from the
source; seller/recipient and fee totals come from the verified association and
server settings, never client-supplied IDs or totals. Team attestation records
eligibility evidence without claiming independent license verification. Driver
account names are account display identities, not verified legal names; REN-83
must collect/validate the agreement's final legal parties.

One `paidSeatOffers` row per listing/driver converges inquiry, application and
recruitment retries. The current version pointer and revision are the handoff to
REN-82/83/84. Issued `paidSeatOfferVersions` freeze listing version, parties,
destination, issuer, eligibility evidence, base price, platform allocation,
grossed-up US card fee (2.9% + $0.30), total and approved cancellation-policy ID.
This schedule does not cover card-specific international surcharges. The
cancellation policy uses captured gross cents: driver 100% at 14 days, 50% at 7
days, otherwise 0%; team/event cancellation 100%; disputed outcomes require
operator review. REN-82 anchors future enforcement to the stored check-in instant.

An edit appends a revision; earlier snapshots remain readable. A changed parent,
listing revision, closed listing, withdrawn offer, revoked issuer/seller authority or changed issuer grant/membership epoch,
unavailable/blocked driver or recipient mismatch invalidates current-action
eligibility. Both block directions are checked against seller, team owner and
issuer. Driver/financial viewer queries retain immutable historical snapshots,
but hide provider destination IDs and restricted verification evidence. Source
conversation links are returned only to their actual participants; team access
does not grant another person's inbox. The driver may withdraw their proposal;
this does not cancel or refund an existing legacy booking.

## Isolation and remaining gates

These tables do not create `seatBookings`, use the legacy pending-inventory flow,
change `teamApplications` status, add a sporting roster member, invite a Clerk
organization member, or call Stripe. Existing unpaid Grid announcements and
legacy deposit/balance bookings remain separate. Legacy payment APIs accept only
legacy booking IDs, so a new offer ID cannot enter Checkout. All v1 projections explicitly report `canPay: false` and `canSign: false`.
Inventory approval is separate from publication and payment.

REN-82 atomically allocates shared car/event capacity, freezes a selected
version and applies the 48-hour/check-in cap. REN-83 must bind both approved legal
signatures to that exact version; REN-84 must validate those references and
trusted reconciliation before confirming a full-payment booking. These issues
must not infer authorization from publication, inquiry or this review-only UI.
Seller retirement requires closed listings and withdrawn proposals. Driver
identity deletion requires withdrawal of open proposals. No legacy hold is
modified, and provider-readiness verification never clears a payout hold.

The frontend flag `NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED` defaults off. Deploy the
additive backend first, then enable the matching staging frontend. Follow
[backend workflow](backend-workflow.md) and [releases](releases.md); capture source,
CI and before/after preservation fingerprints. Rollback can disable this flag;
retain offer/version/audit history. Production and provider settings require
separate release approval. Test using synthetic staging identities only, without
live transactions or event resends.


## Inventory and expiry (REN-82)

One persistent `paidSeatPools` row per canonical `teamCarId` binds its event and
listing. Activation refuses active legacy offerings, open legacy bookings, and
unresolved provider/refund/review obligations for that car. Existing records are
never backfilled, expired or rewritten by activation. Once claimed, a car cannot
admit new legacy bookings or reactivate legacy offerings, even after release.
Different car IDs representing the same physical vehicle require operator data
reconciliation; make/model/date similarity is not an identity proof.

Financial managers approve the exact current offer revision. The transaction
allocates one seat or adds a nonholding waitlist row. A hold expires at the earlier
of approval plus 48 hours and explicit event check-in. Retry never extends it.
Server guards reject at `now >= expiresAt`, independently of scheduler latency.
Approved holds use exact scheduled expiry; the bounded minute sweep also expires
waitlist deadlines, including dates outside the scheduler horizon. Both release
capacity idempotently.
The oldest eligible waitlisted driver receives a ready-for-review notice with the
seller; a manager must approve again before inventory is held. Inquiries and
applications never reserve capacity. Material listing edits require releasing live
holds first. Expired/released versions require a fresh proposal.

Withdrawal releases unpaid holds; team-event cancellation records a permanent
marker, releases unpaid capacity and suppresses promotion, including when no pool
existed yet. Review holds survive withdrawal/cancellation. Historical snapshots
remain readable. Parent/authority changes invalidate signing/payment handoff.

`assertLiveReservation` is the internal guard REN-83/84 must use before creating
signing or checkout attempts, with external expiries capped to its deadline. No
signing or checkout is implemented here. `recordCaptureForReview` is an internal
reconciliation handoff, not a public/provider endpoint: it always records a durable
nonconfirming operator review. A late capture never reacquires released capacity.
An unexpired existing slot may remain held for review. Review liabilities block
seller retirement, identity deletion and shared recipient payment eligibility.
Only platform seat operators can read restricted capture-review records. Operator
resolution and actual money movement remain separate implementation gates.

Staging verification must not call Stripe or fabricate provider capture evidence.
Capture/replay/expiry races use isolated local tests; native staging verifies
synthetic authorization, allocation, release and history. Preserve existing payout
holds and financial ledgers. Roll back the frontend flag and stop new approvals
if needed; retain inventory, cancellations, liabilities and immutable history.
