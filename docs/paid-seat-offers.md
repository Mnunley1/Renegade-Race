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
legacy booking IDs, so a new offer ID cannot enter Checkout. All v1 projections
explicitly report `canPay: false`, `canSign: false`, `holdsInventory: false`.

REN-82 must atomically allocate the shared car/event capacity, freeze a selected
version and apply the 48-hour/check-in cap. REN-83 must bind both approved legal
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
