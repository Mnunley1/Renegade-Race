# Rental pricing integrity and historical correction

## Contract

Rental API and persisted daily rates/add-on prices use integer USD cents. Editable fields use dollar text; convert at that boundary once. Currency rendering divides by 100. Keep this formatter: removing the conversion would make correctly priced records and checkout disagree.

Earlier dollar-labeled forms persisted the entered number directly, and earlier cards rendered that number as dollars. REN-31 changed display formatting; REN-33 fixed new inputs while intentionally preserving untouched historical values. The resulting legacy inventory needs evidence, not a magnitude-based migration. A stored `1000` might be an old $1,000 entry or a correct modern $10 rate. `quoteVersion: 1` proves the reservation snapshot was server-validated; it does not prove the host's intended unit was correct.

New explicit cents writes can carry `pricingUnit: "usd_cents_v1"`. Backend validation rejects newly written invalid monetary values. Preserve untouched legacy values and do not mark an ordinary description/photo edit as price confirmation. A marker is evidence of the new write contract, not permission to rewrite historical reservations. An owner reviewing old values must explicitly confirm the displayed dollar prices before recording the marker.

Damage deposits already had an independent cents conversion in the old form. They are outside the historical daily-rate/add-on correction batch. Do not multiply deposits, booking totals, fees, payments, refunds or payout allocations.

## Read-only inventory

Use private, projected records only. A complete input has this shape:

```json
{
  "environment": "staging",
  "vehicles": [],
  "reservations": [],
  "payments": [],
  "approvals": []
}
```

Vehicle projections contain `id`, `ownerId`, `title`, `dailyRate`, `addOns` and optional `pricingUnit`. Add-on money includes name, price, optional cadence and required status. Reservation projections contain ID, vehicle ID, status/payment status, saved daily rate, days, add-ons, total and optional quote version. Payment projections need ID, reservation ID, status, original amount, processing fee, captured/refunded amounts and settlement-review status. Provider identifiers are unnecessary; the output records only the presence of payment-intent/Checkout IDs if supplied.

Do not put exports or correction batches in source control, tickets or public PR comments. Keep the evidence in the project's ignored incident-evidence directory with access restricted to the operator. Owner IDs bind a correction to the reviewed destination owner but do not establish that owner's intended rental price.

Run the offline generator:

```sh
node scripts/rental-pricing-inventory.mjs \
  --input /absolute/private/path/projected-pricing.json \
  --environment staging \
  --output /absolute/private/path/pricing-inventory.json
node --test scripts/rental-pricing-inventory.test.mjs
```

The generator has no network or write-to-app capability. It writes a new local report and refuses to overwrite existing evidence. It accepts the earlier public audit shape (`staging`/`production` arrays) for preliminary review, but reports missing reservation/payment coverage and cannot prepare a correction without an exact owner binding.

Output includes:

- Recorded cents, currently displayed dollar values, and explicit unit-marker/synthetic-fixture classifications.
- Nullable proposed dollar and target-cent values. They remain null until an exact, evidenced approval is supplied; no $1/$10/$100 cutoff implies an error.
- All saved reservation quotes, including version 1, and linked pending/processing/terminal attempts. Active attempts need provider-state review before any disposition. Unknown/orphan payment linkage remains visible.
- Paid/refunded history marked for preservation. Listing corrections never change these records.
- A separate `reviewedBatch` wrapper with environment and approved listing corrections. Empty corrections means no change has been approved, not that every price has been verified.

The retained `Synthetic REN-HOLDS-…` records are protected from this correction generator. They were intentionally created with cent-valued prices. Unmarked records from newer clients are not automatically wrong, and marked records are not automatically multiplied.

## Exact listing correction approval

An approval must identify the record, its current owner and exact expected monetary snapshot, approved cents, evidence reference and reason:

```json
{
  "vehicleId": "synthetic-car-id",
  "expected": {
    "ownerId": "synthetic-owner-id",
    "dailyRate": 1000,
    "addOns": [{ "name": "Tires", "price": 150, "priceType": "one-time" }],
    "pricingUnit": null
  },
  "approved": {
    "dailyRate": 100000,
    "addOns": [{ "name": "Tires", "price": 15000, "priceType": "one-time" }]
  },
  "evidenceRef": "synthetic-owner-price-confirmation",
  "reason": "Synthetic example only; not an approved real correction"
}
```

This example illustrates the shape, not a rule that every legacy value should be multiplied by 100. Obtain explicit intended daily and add-on dollar prices or other reliable record-specific evidence first. An ownership-verification or payout-recovery record alone does not confirm price intent.

Add-on name, order, cadence and required status must stay identical. A correction changes only the daily rate and existing add-on prices, preserves descriptions and other metadata, and records the explicit cents marker. Renaming, adding or removing add-ons is a separate normal listing edit. The server must compare the exact expected snapshot again at application time; stale owner/amount/add-on/version state must fail the batch instead of overwriting newer work.

The offline `reviewedBatch` is not an executable command. The operator adds a unique batch ID, exact deployment URL, dry-run flag and operator reference. Use the server dry run first, inspect the exact before/after result, and retain it with approval evidence. Reusing an identifier with a different payload must fail. Replaying an already-applied identical batch must be harmless. No part of this process authorizes provider transactions, event resends or payout-hold release.

## Unpaid booking review

Correcting a listing does not fix an existing versioned quote. Both payment paths intentionally preserve that quote through approval and payment. Do not reprice the snapshot silently, and do not label it corrected because it still matches itself.

For each affected pending/approved request, retain its saved quote and every linked attempt. Confirm whether an attempt is unpaid, still processing, terminal or already captured. Captured/refunded records belong to preserved financial history; an unresolved attempt needs operator review. The inventory performs no cancellation, refund, payment expiration or retry.

If a host confirms an unpaid quote was a unit mistake, obtain the approved booking disposition separately. The recommended recovery is a fresh request with the corrected listing quote and new host approval, after resolving any existing attempt safely. This is not a retroactive exception to immutable quotes and does not authorize changing an agreed correct quote after a normal listing edit.

## Staging verification and production boundary

1. Pass backend unit/integration tests, frontend price-boundary tests, inventory tests, type checks and lint before staging deployment.
2. Deploy only to the verified staging backend/runtime and staging frontend. Confirm Clerk test mode, Stripe test mode and the staging storage bucket. Keep paid-seat checkout disabled and existing payout holds intact.
3. Verify new/edit/onboarding dollar inputs convert once, fractional-cent or unsafe writes are rejected, untouched legacy values survive nonfinancial edits, and explicit legacy confirmation is required before setting the marker.
4. Use isolated synthetic correction records, not the retained hold fixtures. Verify exact old-state comparison, metadata preservation, batch replay/idempotence, wrong deployment/environment rejection and operator-only authorization.
5. Verify catalog/detail/filter/add-on values, request snapshots, host approval and both payment entry paths against the same cent totals. Provider sandbox actions must remain bounded to approved synthetic users; no live transactions or event resends.
6. Confirm listing correction leaves existing paid records, refunds, immutable unpaid quotes and payout holds byte-for-byte unchanged. Test a version-1 unpaid quote explicitly.
7. Prepare the production before/after batch and unpaid-booking review for exact approval. Staging acceptance does not authorize a production deploy or production data correction. Apply no production price or booking changes until that approval is obtained.
