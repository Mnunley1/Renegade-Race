import assert from "node:assert/strict"
import test from "node:test"
import type { SettlementEvidence } from "@renegade/backend/convex/rentalSettlementValidators"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  FullSeatRefundSummary,
  type FullSeatRefundSummaryRecord,
  fullRefundEvidenceReady,
} from "../components/full-seat-refund-summary"

const fixture: FullSeatRefundSummaryRecord = {
  status: "held",
  revision: 3,
  reason: "Refund failed",
  paymentAttemptId: "attempt",
  offerId: "offer",
  paymentIntentId: "pi_original",
  chargeId: "ch_original",
  destination: "acct_original",
  entitlementCents: 10330,
  requestedCents: 10330,
  settledCents: 0,
  planKind: "team",
  percentage: 100,
  refunds: [
    {
      _id: "refund",
      status: "failed",
      requestedAmountCents: 10330,
      settledAmountCents: 0,
      refundId: "re_failed",
    },
  ],
}
function render(patch: Partial<FullSeatRefundSummaryRecord> = {}) {
  return renderToStaticMarkup(
    createElement(FullSeatRefundSummary, { review: { ...fixture, ...patch } })
  )
}
const returned = /Verified returned to customer/,
  requested = /Requested across attempts/,
  zero = /\$0\.00/,
  total = /\$103\.30/,
  held = /on hold/,
  disposition = /disposition recorded/,
  separate = /does not complete a failed customer refund/,
  escaped = /&lt;script&gt;/,
  script = /<script\b/,
  breakable = /break-all font-mono/,
  responsive = /sm:grid-cols-3/,
  disclosure = /<summary/,
  unknown = /Not established/,
  unverified = /Unverified/,
  utc = /\(UTC\)/,
  stableDate = /Dec 4, 2026/,
  stamp = /2026-12-04T00:30:00.000Z/

test("failed reimbursement remains zero despite the full requested amount", () => {
  const html = render()
  assert.match(html, returned)
  assert.match(html, requested)
  assert.match(html, zero)
  assert.match(html, total)
  assert.match(html, held)
  assert.match(html, separate)
})
test("resolved allocation disposition is not represented as a customer refund or hold release", () => {
  const html = render({
    status: "resolved",
    evidenceRef: "restricted-proof",
    notes: "Allocation verified",
  })
  assert.match(html, disposition)
  assert.match(html, zero)
  assert.match(html, separate)
  assert.ok(html.includes("release any payout, capture or inventory hold"))
  assert.ok(html.includes("restricted-proof"))
})
test("unknown entitlement and empty ledger are explicit, without inferred Stripe outcomes", () => {
  const html = render({ entitlementCents: undefined, refunds: [] })
  assert.match(html, unknown)
  assert.ok(html.includes("does not prove that Stripe has no refund"))
})
test("untrusted notes and long provider IDs remain escaped text in a responsive disclosure", () => {
  const html = render({
    reason: "<script>unsafe()</script>",
    notes: "<script>unsafe()</script>",
    paymentIntentId: `pi_${"long".repeat(500)}`,
  })
  assert.match(html, escaped)
  assert.doesNotMatch(html, script)
  assert.match(html, breakable)
  assert.match(html, responsive)
  assert.match(html, disclosure)
})
test("stale, future, unbound and unbalanced provider evidence cannot enable closing", () => {
  const now = Date.now(),
    base = {
      observedAt: now,
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 0,
    } as SettlementEvidence
  assert.equal(fullRefundEvidenceReady(base, now), true)
  for (const patch of [
    { observedAt: now - 60001 },
    { observedAt: now + 1 },
    { observedAt: Number.NaN },
    { bindingVerified: false },
    { allocationVerifiable: false },
    { differenceCents: 1 },
    { differenceCents: null },
    { verificationError: "Canonical provider evidence is incomplete" },
  ])
    assert.equal(fullRefundEvidenceReady({ ...base, ...patch }, now), false)
  assert.equal(fullRefundEvidenceReady(undefined, now), false)
})
test("provider observation timestamps are UTC across viewer timezones and invalid data does not crash", () => {
  const previous = process.env.TZ
  const evidence = {
    observedAt: Date.parse("2026-12-04T00:30:00Z"),
    bindingVerified: true,
    allocationVerifiable: true,
    differenceCents: 0,
    expectedHostAllocation: 9500,
    currentHostAllocation: 9500,
  } as SettlementEvidence
  try {
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone
      const html = render({ evidence })
      assert.match(html, utc)
      assert.match(html, stableDate)
      assert.match(html, stamp)
    }
    assert.match(render({ evidence: { ...evidence, observedAt: Number.NaN } }), unverified)
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "TZ")
    else process.env.TZ = previous
  }
})
