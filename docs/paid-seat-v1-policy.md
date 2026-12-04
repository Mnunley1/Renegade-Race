# Paid-seat v1: roles, transaction rules and agreement requirements

REN-80 · roles and commercial rules approved December 2, 2026; implementation in progress

This document defines the implementation contract for REN-79. It does
not enable paid seats, configure a provider, approve final legal wording, authorize
production deployment, or release any payout hold. Existing records and
production behavior remain unchanged. REN-80 remains open until its implementation,
tests and explicit commercial/template decisions are complete.

## 1. Decision status and boundaries

Established v1 scope: one authenticated driver purchases one seat for one car at
one event, USD, full card payment after both parties sign. Either side can initiate
contact. Discovery, inquiry, sporting roster membership and Clerk organization
membership are separate from the purchase. Existing US-rate card-fee disclosure
is retained. New v1 purchases do not use deposits, installments, split recipients,
seat transfers/resale or organization wallets. Historical deposit/balance records
remain readable and supportable.

The owner approved the roles and commercial rules below on December 2, 2026.
That approval authorizes REN-80 authorization implementation/testing in staging.
Final agreement/waiver wording, provider choice, real seller identities and pilot
release gates remain unresolved in section 9. Approval is not evidence that every
v1 lifecycle feature is already implemented. New paid-seat offers remain gated.

## 2. Financial identities and authority

Use three distinct identities:

1. **Seller:** the verified individual responsible for the event seat and linked
   Stripe destination. The public team name is a trading/display identity, not
   proof of a legal entity. V1 does not silently substitute the Clerk organization
   as seller. Entity-owned sellers require a separate approved model.
2. **Team signatory:** the seller, or a specifically delegated individual with
   recorded authority to bind that seller to the seat agreement. Authority is
   explicit, team-scoped, revocable and evidenced; a display name is insufficient.
3. **Driver/payer:** the authenticated participant named in the offer and agreement.
   V1 does not support another app user purchasing on the driver's behalf. Card
   ownership is not inferred from app authentication; payment authentication stays
   with Stripe.

The offering's seller, booking's snapshotted recipient and verified Connect owner
must agree. Existing `teamCar.hostUserId` data is not independent proof. Mismatches,
unverified identity, missing authorization, revocation or any applicable payment
hold block new checkout. No fallback destination or automatic hold release.

### Approved role/action matrix

| Action | Driver | Ordinary team member / Clerk admin / sporting manager | Financial manager | Authorized signatory | Seller | Platform operator |
| --- | --- | --- | --- | --- | --- | --- |
| Discover, inquire, manage existing nonfinancial tools | Own actions | Existing permitted tools | Existing permitted tools | Existing permitted tools | Existing permitted tools | Support scope |
| Draft/publish prices; approve or withdraw a seat offer | No | No | Yes | Only with manager grant | Yes | No routine team action |
| Accept/sign driver agreement; pay | Own booking | No | No | No | No | No impersonation |
| Sign for seller | No | No | Only with signatory grant | Yes | Yes | No impersonation |
| View private offer/payment summary and agreement | Own booking | No | Assigned team scope | Assigned team scope | Own seller scope | Audited support scope |
| Cancel confirmed booking / request policy refund | Own booking | No | Assigned team scope | Only with manager grant | Own seller scope | Case review |
| Execute approved refund / settlement resolution | No | No | No | No | No direct operator bypass | Explicit audited case action |
| Grant/revoke manager or signatory | No | No implicit grant power | No | No | Yes, within verified seller scope | Verified onboarding/recovery only |
| Change recipient or release persistent hold | No | No | No | No | Separate verified recovery only | Existing separate controlled workflow |

Financial manager and signatory are separate capabilities; one person may hold
both. The initial seller may exercise both without delegating. They are not Clerk
organization roles. An organization admin may invite people but cannot self-grant
financial rights. Do not use `canManageTeam` or a sporting manager check as the
financial authorization predicate.

Bootstrap requires an explicit verified association between team, seller and
recipient, with seller consent and operator evidence when legacy data disagrees.
No auto-migration of old owners/managers into grants. A linked team's seller and
delegates must also have current verified membership in its active organization;
an unlinked legacy team requires its verified owner/seller association.

Every sensitive request derives actor identity from authentication, validates
current account state and, for team actions, organization state and the active grant,
then logs actor, action,
team, seller, offer/version/booking, authority basis, timestamp and outcome.
Stale organization tokens, removed members, banned/deleting accounts, invitations
and revoked grants fail closed. Server tasks use validated transaction provenance,
not a newly inferred human authority.

Removal blocks new team actions immediately but does not erase signatures or
liabilities. A signer may retain a read-only copy of the agreement they executed;
that does not grant access to later team contracts, current team finances or
someone else's inbox. Seller/driver historical document access is authenticated
and purpose-scoped; operators handle unavailable/banned identities separately.

## 3. Offer and transaction rules

An offer binds a canonical team/car/event, driver and seller. Required fields:

- Event name, venue, timezone and explicit start/check-in instant; no UTC-midnight
  inference from a date-only racing calendar. Missing timing blocks payable offers.
- Car/class, seat/stint entitlement, capacity pool and eligibility requirements.
- Included/excluded entry fees, fuel, tires, coaching, equipment and support;
  track/series licensing and equipment requirements; verification responsibility.
- Base USD cents, platform percentage/amount, card-fee schedule/amount and total.
- Legal parties, signatory authority, template/offer version and cancellation rules.
- Approval, signing/payment deadline and the consequences of expiry.

No unpriced mandatory extra can appear after signing. Damage/security deposits,
variable damage charges, insurance promises and tax collection are not silently
introduced. Tax treatment and required disclosures must be resolved for the pilot
before payable offers are enabled; unresolved mandatory charges block publication.
Team approval attests that event-specific eligibility was checked; the app does
not claim to independently verify racing licenses. Store only necessary evidence,
not identity documents or medical data in public profiles/chat.

### Lifecycle (new v1 bookings)

1. Inquiry/application: no charge, no reservation and no inventory hold.
2. Team-approved offer: server atomically reserves one seat from the shared
   car/event pool and freezes the version. Approved expiry is
   `min(approvedAt + 48 hours, eventCheckInAt)`, strictly before expiry for signing
   and payment creation. An event without a reliable check-in instant is blocked.
3. Driver reviews/accepts and both parties sign that exact version. Signature
   order may vary. No automatic sporting roster addition or org invitation.
4. Only then may the driver create Checkout. Session expiry cannot extend the
   offer hold. If the provider cannot support the remaining payment window, do not
   create a session; obtain a fresh offer rather than silently extend inventory.
   Revalidate seller, team grant and membership at Checkout creation. If the team
   signer's authority was removed after signing but before payment, freeze new
   payment and require a fresh approved offer/signature from current authority.
   Keep the earlier valid execution as evidence; do not retroactively erase it.
5. Trusted payment reconciliation verifies amount, currency, signed version,
   recipient, current holds and capacity. It confirms the booking once. A browser
   success redirect never establishes payment or confirmation.
6. Expiry/withdrawal before payment voids an unfulfilled offer, expires unpaid
   Checkout attempts, releases capacity and preserves audit/signature history.
   A fresh offer needs new approval and signatures. Do not erase executed documents.

Offer/booking, agreement and payment/refund have separate states. A signed offer
can expire unpaid; a canceled booking can still have a pending refund. Contract
terms must expressly condition the seat entitlement on timely successful payment
and define what survives expiry. Signing alone never grants a confirmed seat.

An approved hold is not extended by page refresh, retry, signature completion,
an email link or delayed webhook. Pending applicants may compete; approvals must
not oversell. One canonical capacity pool per car/event is mandatory, even if
several announcements point to it. At most one active payable attempt per booking.

Material changes to price, parties, recipient, event/car, entitlement, inclusions
or cancellation terms require a new version and both signatures. Existing signed
or paid versions cannot be edited in place. Changes to a paid booking require
cancellation/refund or operator-supported mutual resolution, not a second charge.

Distinguish payment captured before expiry but observed later from payment captured
after expiry, using trusted provider evidence rather than webhook arrival time.
Neither may reclaim capacity that was already released and allocated elsewhere.
Authority removal after an already valid paid confirmation does not automatically
cancel the booking. A capture after a prepayment authority freeze enters review.
Late captured payments are reconciled against the exact attempt and capacity:
do not resurrect an expired offer or double-book. An expired/invalid offer gets
a tracked full refund request or settlement-review case. Unknown/mismatched
payments remain in review. Retry cannot create a second charge while an earlier
attempt's outcome is unresolved. A newly discovered payout hold blocks new
purchase/confirmation; it does not erase the captured obligation or refund record.

## 4. Price, fees and settlement

All trusted amounts are integer USD cents. Reuse the existing server gross-up
helper and snapshot its result; do not recompute a signed quote from new settings.
The retained fee schedule is `ceil((baseCents + 30) / (1 - 0.029))` for total
charged cents; the displayed card fee is total minus base. Example: $1,000.00
base → $30.18 card fee → $1,030.18 total. Verify against the actual helper before
implementation. Label it the stated US-rate schedule, not a guarantee of the
provider's actual cost for every card.

The active platform fee percentage is snapshotted on the offer; current backend
fallback is 5%, not a new business decision. The platform fee is deducted from
the base seller amount, not added as an undisclosed second driver fee. Display
seller net and platform fee to the seller; both parties see the driver's total.
Preserve the existing approved fee configuration; no fee-setting changes here.

No escrow or event-completion payout promise. Existing destination-charge behavior
must be described accurately in approved commercial terms. This plan introduces
no accelerated payouts, manual transfers or recipient substitutions. Checkout
must refuse an applicable hold rather than collecting money for a held seller.

Refund accounting must distinguish customer reimbursement from processor cost,
seller transfer reversal and platform-fee reversal. Stripe documents that original
processing fees are not returned and destination-charge refunds debit the
platform; this is not proof the platform can recover every seller balance.
Failed refunds can return funds to the platform. Do not automatically send those
funds back to the seller or mark the customer reimbursed.

## 5. Approved cancellation, refund, no-show and dispute policy

Retain the existing backend schedule as the approved commercial baseline, applied
to the original captured gross total, including the disclosed card-fee amount:

| Trigger | Approved customer refund |
| --- | --- |
| Unpaid withdrawal/expiry | No charge; release capacity |
| Driver cancels at least 14 days before check-in | 100% |
| Driver cancels at least 7 and less than 14 days before check-in | 50% |
| Driver cancels less than 7 days before check-in / documented no-show | 0% standard refund |
| Team cancels or cannot provide the agreed seat before delivery | 100% |
| Event canceled before delivery | 100%; team may not force a credit or substitute event |
| Materially changed/partially delivered event, disputed no-show, safety/eligibility dispute | Operator review; no automatic conclusion or extra charge |
| Duplicate/invalid/late captured payment with no valid seat | Tracked full refund request/review |

Use exact elapsed 24-hour days relative to stored check-in, inclusive at 14/7-day
boundaries. This is the approved explicit anchor, not proof date-only legacy records
already implement it. Percentages operate on captured cents using existing money
rounding. Set one cumulative refund entitlement per cancellation/booking version;
subtract successful refunds and reserve outstanding requested/pending amounts
transactionally before issuing another request. Never exceed either entitlement
or captured funds. A failed request releases its reservation only after verified
reconciliation; retries cannot create overlapping reimbursement. Partial refunds
include that same proportion of the original disclosed card fee.

Approved treatment: driver receives the stated refund even when processor fees
are retained. The platform absorbs retained processing cost; do not silently
reduce reimbursement or debit the seller an extra fee. The owner approved
that cost allocation on December 2, 2026. Platform and seller adjustments follow
verified transfer/application-fee reconciliation, not a guessed formula.

The driver can request cancellation; seller/financial manager can cancel for the
team. Policy processing is operator-assisted for v1. Operators execute the
authorized policy outcome with evidence and an idempotency key; they cannot
invent a discretionary transfer or release a hold. Team event cancellation must
enumerate all affected bookings, release capacity and create tracked refund cases
without relying on a notification as evidence of settlement.

Never show "refunded" on submission. Persist pending/succeeded/failed/canceled
refund outcomes and settlement-review status separately. Unexpected settlement
enters an operator-review hold, with no automatic compensating money movement.
Refunds use the original payment; an alternative reimbursement after failure
requires separate controlled operator approval and evidence, outside this v1
automation. Existing persistent payout holds survive all outcomes.

Disputes stop ordinary automatic refund resolution for that payment until an
operator reconciles provider state; preserve agreements/messages/payment evidence
and avoid duplicate reimbursement. Driver no-show or completion cannot be used
to bypass a dispute or failed-refund review. No default decision that the team
may keep money in a safety, event-delivery or identity dispute.

## 6. Agreement package and execution requirements

The approved versioned template must contain these actual operative sections:

1. **Parties and authority:** verified seller identity/trading team, driver identity,
   named signatory and authority basis. No invented names or legal entity claims.
2. **Seat entitlement:** identified car/class/event/check-in/timezone, stint/seat
   scope, included/excluded services and any team-controlled eligibility conditions.
3. **Price and payment condition:** fixed total and fees, deadline, signature/payment
   prerequisites, expired-offer treatment and absence of confirmation before payment.
4. **Cancellation and event changes:** the approved schedule and fee-cost allocation,
   team/event cancellation, no-show evidence, partial delivery and dispute process.
5. **Participant obligations:** licensing, safety equipment, conduct, check-in and
   what happens when a stated requirement is not met. No undeclared damage charge.
6. **Risk/waiver and insurance disclosures:** exact owner-approved wording and any
   required event/track waivers. Do not generate purported legal releases or promise
   insurance coverage. A track waiver is not automatically the seat agreement.
7. **Support and records:** contact/escalation route, copies, privacy/retention and
   evidence handling; statutory rights cannot be waived by improvised copy.
8. **Execution:** intent/consent to electronic signing, signer names/capacities,
   document version, effective/payment conditions and survival after expiry/cancellation.

Before use, populate real parties and approved wording; no placeholder or generic
click-through agreement is acceptable. The commercial-owner-approved,
operator-published template version is
immutable once issued. Final signing must cover a stable rendered document/hash,
not a mutable webpage. Retain the executed artifact, render/template/offer version,
signer identity/authority, timestamps, consent and ordered audit events. Record
only necessary signing evidence under an approved retention/access policy; IP or
device collection needs an explicit purpose rather than automatic expansion.

Provider/implementation selection is intentionally unresolved. REN-83 must compare
available embedded signing and signed-document/audit/callback support against
these requirements and record the chosen service/dependency for approval before
integration. Do not infer legal sufficiency from typed/drawn signature schema.
No production credentials or provider changes are authorized by this document.

## 7. Deletion, removal and ownership changes

- Account deletion must account for signed/unexpired offers, open bookings, active
  payment attempts, pending refunds, disputes and settlement-review holds for both
  driver and seller. Gate Clerk deletion before deleting the provider identity.
- Signature delegation cannot be transferred with an organization invitation,
  team rename, seller deletion or recipient replacement. Revoke future authority
  on membership removal; preserve the historical authority snapshot.
- Organization deletion/link loss freezes new paid actions and alerts support;
  it does not erase seller liability or trigger automatic refunds/transfers.
- Do not change seller/recipient on a signed or paid booking. Any separately
  approved recovery preserves old IDs and routes late provider events correctly.
- Historical read access, audit retention and personal-data deletion must have an
  approved retention policy. A deletion blocker is not indefinite retention authority.

## 8. Implementation acceptance and ownership

REN-80 owns approval capture, explicit grant model/authorization, revocation/audit
tests and deletion/ownership policy enforcement. REN-81 owns immutable offers and
event mapping; REN-82 capacity/deadlines; REN-83 signing; REN-84 Checkout; REN-85
refund/settlement; REN-86 participant/operator views; REN-87 staging and rollout gates.

Required authorization tests: seller, manager-only, signer-only, combined delegate,
ordinary member, Clerk admin without grants, sporting manager without grants,
removed member with stale token, wrong organization, inactive/deleting identity,
unrelated and anonymous callers. Test attempted self-grants, unauthorized recipient
changes, cross-team resources, expired/revoked authority, signed-history reads,
deletion blockers and immutable audit/offer versions. Positive paths must prove
that each explicit capability works without broadening another capability.

The authorization implementation below must pass staging verification. REN-80
cannot be marked Done on documentation alone; final agreement/provider gates stay
explicit even when the authorization work passes. Existing production protections must never be relaxed to bootstrap.

## 9. Approval record and remaining release gates

Owner approval received December 2, 2026: "I approve the proposed roles and
commercial rules. Implement and test REN-80’s authorization checks in staging."

- [x] Verified individual seller with explicit manager/signatory capabilities;
  no implicit authority from Clerk or sporting roles.
- [x] Full payment after both signatures; 48-hour combined hold capped at check-in.
- [x] 14/7-day 100/50/0 gross refund schedule and full pre-delivery team/event
  cancellation refund, with operator-reviewed exceptions/no-show disputes.
- [x] Proportional card-fee reimbursement and platform absorption of retained
  processor costs; preserve existing fee configuration and all payout holds.
- [ ] Identify pilot sellers, real legal parties, event/check-in data, tax/fee
  disclosures, day-to-day operator and support/dispute owners.
- [ ] Approve final agreement/waiver text, signing evidence/retention standard and
  REN-83 provider/dependency choice before customer use.
- [ ] Complete runtime authorization verification in staging and downstream
  offer/inventory/signing/checkout/refund/UI/acceptance work (REN-81–REN-87).
- [ ] Separately approve a production rollout after staging evidence.

Approval never releases a payout hold or authorizes live transactions/event resends.
Synthetic staging fixtures may exercise authorization without representing a real
Stripe-verified seller or enabling payments.

## 10. Evidence reviewed

Implementation baseline: verified dev `2221552`, isolated branch
`codex/ren80-authorization`. The initial policy review also included PR #112, but
its unrelated frontend changes are excluded from this implementation branch. This is not a production-state verification.

- [Grid scope](the-grid.md): unpaid announcements/inquiries; no inventory promise.
- [Organization boundaries](team-organizations.md): nonfinancial access only.
- `packages/backend/convex/seatHelpers.ts`: legacy owner/roster-manager access,
  pending-seat holds, current price/capacity bounds and platform fallback.
- `packages/backend/convex/seatOfferings.ts`: recipient inherited from team car.
- `packages/backend/convex/pricing.ts`: gross-up and existing 14/7-day refund schedule.
- `packages/backend/convex/seatBookings.ts`, `seatPayments.ts`: existing approval,
  expiry, payment/refund flow; not evidence of completed v1 enforcement.
- `packages/backend/convex/accountDeletionChecks.ts`, `users.ts`: existing deletion
  and historical provider-ID protection require seat-specific regression review.
- [Stripe refund behavior](https://docs.stripe.com/refunds), reviewed December 2,
  2026: processor fees, destination-charge refund funding, failure and original-method
  restrictions. This is provider behavior, not approval of the proposed commercial terms.
- [REN-79](https://linear.app/mxndev/issue/REN-79),
  [REN-80](https://linear.app/mxndev/issue/REN-80) and preserved
  [PR #51](https://github.com/Mnunley1/Renegade-Race/pull/51).

## 11. Authorization implementation and operational boundaries

`seatAuthorization.ts` stores an immutable team/seller/recipient association and
explicit management/signing grants. Associations freeze team owner, organization
and seller membership generation; grants freeze the member generation. Every new
business action rechecks identity, account availability, active organization and
membership, current grant and recipient binding. Sign-only access can view scoped
bookings but cannot price/approve/cancel on behalf of the team. Platform support
uses signed application metadata, never Clerk organization admin claims.

Existing seat offering/car writes, approvals, private booking reads and Checkout
creation/response boundaries use these checks. Historical booking participants
retain scoped reads after team removal/retirement. All existing provider ownership,
revocation and payout-hold gates remain in Checkout. No association or delegation
is created automatically for existing owners, roster managers or organizations.

The trusted internal `bootstrapSeller` operator path requires independent Stripe
owner evidence, seller consent, legal name and the current unique local recipient
link; ordinary clients cannot call it. It does not independently fetch Stripe and
must never be used to certify real sellers from an app row alone. Checkout still
verifies ownership with Stripe. Use access-appropriate evidence references, not
private identity material in public source or free-text profiles.

Seller-controlled `grantCapabilities` / `revokeCapabilities` mutations create
transactional audit records. `getCapabilities` exposes only the caller's three
booleans. There is no public ability to bootstrap, replace a recipient or release
holds. Grants alone do not implement contract execution; REN-83 must enforce the
sign capability against the exact offer/document and current signer.

An active seller association blocks identity deletion. A trusted operator may
irreversibly retire it with approval and verified settlement evidence, only after
active offerings, open bookings, pending payments and account operations resolve.
Retirement preserves historical records, grants and payout holds; it cannot be
undone by bootstrap. Closed retired associations do not by themselves block
identity deletion, but existing financial/deletion guards still apply. Team hard
deletion is forbidden once an association or booking exists; use deactivation.

This is an authorization foundation, not a paid-seat launch. Previously issued
provider Checkout URLs and capture after authority loss require REN-84/85 durable
reconciliation; no live sessions are touched here. Signing, full-payment v1,
check-in inventory timing and the approved commercial-rule migration belong to
REN-81–REN-87. Existing deposit/balance history is not rewritten. Final agreement
wording, signing provider, pilot identities and production rollout remain separate
gates. No production setting, hold or financial transaction changes are authorized.
