import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  FullSeatPaymentReview,
  type FullSeatPaymentReviewRecord,
  fullSeatObservedAmount,
} from "../components/full-seat-payment-review"

const fixture: FullSeatPaymentReviewRecord = {
  _id: "review_test",
  attemptId: "attempt_test",
  offerId: "offer_test",
  holdId: "hold_test",
  driverId: "driver_test",
  sellerId: "seller_test",
  paymentIntentId: "pi_test",
  eventId: "evt_test",
  amountCents: 10330,
  currency: "usd",
  reason: "Captured payment does not match the current signed offer",
  status: "held",
  createdAt: Date.parse("2026-12-04T00:30:00Z"),
}
function render(patch: Partial<FullSeatPaymentReviewRecord> = {}) {
  return renderToStaticMarkup(
    createElement(FullSeatPaymentReview, { review: { ...fixture, ...patch } })
  )
}
const requiredReview = /Full-payment seat requires operator review/
const unresolved = /Payment outcome remains unresolved/
const total = /\$103\.30/
const noPaymentTruth =
  /does not confirm a seat purchase, establish a completed refund or release any payout hold/
const unknown = /Not established/
const notRecorded = /Not recorded/
const noControls = /<(button|form|input|iframe|a)\b/
const scriptElement = /<script\b/
const escapedReason = /&lt;script&gt;forged\(\)&lt;\/script&gt;/
const escapedIntent = /pi_&lt;img src=x onerror=alert\(1\)&gt;/
const utcDate = /Dec 4, 2026/
const utcLabel = /\(UTC\)/
const stamp = /dateTime="2026-12-04T00:30:00\.000Z"/
const disclosure = /<details\b/
const breakableReferences = /class="break-all font-mono text-xs"/
const smallScreenLayout = /class="grid min-w-0 gap-4 text-sm sm:grid-cols-2"/

test("full-payment review displays observed evidence without inferring purchase or settlement", () => {
  const html = render()
  assert.match(html, requiredReview)
  assert.match(html, unresolved)
  assert.match(html, total)
  assert.match(html, noPaymentTruth)
  assert.doesNotMatch(html, noControls)
})
test("unknown amounts remain unknown instead of becoming a zero-dollar payment", () => {
  for (const patch of [
    { amountCents: undefined },
    { currency: undefined },
    { amountCents: Number.NaN },
    { amountCents: -1 },
    { amountCents: 1.5 },
    { amountCents: Number.MAX_SAFE_INTEGER + 1 },
    { currency: "invalid" },
  ]) {
    const html = render(patch)
    assert.match(html, unknown)
    assert.doesNotMatch(html, total)
  }
  assert.equal(fullSeatObservedAmount(0, "usd"), "$0.00")
})
test("available payment references remain distinct and missing bindings are explicit", () => {
  const html = render()
  for (const value of [
    "review_test",
    "attempt_test",
    "offer_test",
    "hold_test",
    "driver_test",
    "seller_test",
    "pi_test",
    "evt_test",
  ])
    assert.ok(html.includes(value))
  const incomplete = render({
    attemptId: undefined,
    offerId: undefined,
    holdId: undefined,
    driverId: undefined,
    sellerId: undefined,
    paymentIntentId: undefined,
    eventId: undefined,
  })
  assert.match(incomplete, notRecorded)
  assert.match(incomplete, requiredReview)
  assert.doesNotMatch(incomplete, noControls)
})
test("untrusted provider reasons and references are escaped text without executable markup", () => {
  const html = render({
    reason: "<script>forged()</script>",
    paymentIntentId: "pi_<img src=x onerror=alert(1)>",
  })
  assert.match(html, escapedReason)
  assert.match(html, escapedIntent)
  assert.doesNotMatch(html, scriptElement)
  assert.doesNotMatch(html, noControls)
})
test("review creation is anchored to UTC and invalid instants are explicit", () => {
  const previous = process.env.TZ
  try {
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone
      const html = render()
      assert.match(html, utcDate)
      assert.match(html, utcLabel)
      assert.match(html, stamp)
    }
    assert.match(render({ createdAt: Number.NaN }), unknown)
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "TZ")
    else process.env.TZ = previous
  }
})
test("long references remain in a keyboard-operable responsive disclosure without money controls", () => {
  const reference = `pi_${"longproviderreference".repeat(60)}`
  const html = render({ paymentIntentId: reference })
  assert.ok(html.includes(reference))
  assert.match(html, disclosure)
  assert.match(html, breakableReferences)
  assert.match(html, smallScreenLayout)
  assert.doesNotMatch(html, noControls)
})
