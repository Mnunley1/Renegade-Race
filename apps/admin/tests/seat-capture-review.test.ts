import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  SeatCaptureReview,
  type SeatCaptureReviewRecord,
  seatCaptureAmount,
} from "../components/seat-capture-review"

const fixture: SeatCaptureReviewRecord = {
  _id: "review_test",
  offerId: "offer_test",
  offerVersionId: "version_test",
  holdId: "hold_test",
  teamId: "team_test",
  driverId: "driver_test",
  sellerId: "seller_test",
  paymentAttemptId: "attempt_test",
  stripePaymentIntentId: "pi_test",
  amountCents: 123456,
  currency: "usd",
  capturedAt: Date.parse("2026-12-04T00:30:00Z"),
  observedAt: Date.parse("2026-12-04T00:31:00Z"),
  createdAt: Date.parse("2026-12-04T00:32:00Z"),
  reason: "Capture after the approved inventory deadline",
  status: "held",
}
function render(patch: Partial<SeatCaptureReviewRecord> = {}) {
  return renderToStaticMarkup(
    createElement(SeatCaptureReview, { review: { ...fixture, ...patch } })
  )
}
const requiredLabel = /Capture requires operator review/
const amountLabel = /\$1,234\.56/
const refundLabel = /Customer refund outcome/
const notEstablished = /Not established by this capture record/
const noControls = /<(button|form|input|iframe)\b/
const unknownState = /Unknown review state/
const utcDate = /Dec 4, 2026/
const utcLabel = /\(UTC\)/
const stamp = /dateTime="2026-12-04T00:30:00\.000Z"/
const scriptElement = /<script\b/
const escapedReason = /&lt;script&gt;forged\(\)&lt;\/script&gt;/
const escapedIntent = /pi_&lt;img src=x onerror=alert\(1\)&gt;/
const missingReference = /Not recorded/
const unknownTime = /Unknown timestamp/

test("capture liability stays distinct from booking confirmation, reimbursement and payout release", () => {
  const html = render()
  assert.match(html, requiredLabel)
  assert.match(html, amountLabel)
  assert.match(html, refundLabel)
  assert.match(html, notEstablished)
  assert.doesNotMatch(html, noControls)
})

test("capture references preserve the exact offer version, hold and payment attempt", () => {
  const html = render()
  for (const value of ["offer_test", "version_test", "hold_test", "attempt_test", "pi_test"])
    assert.ok(html.includes(value))
  assert.match(render({ paymentAttemptId: "" }), missingReference)
})

test("provider strings are escaped as text and never create HTML or payment controls", () => {
  const html = render({
    reason: "<script>forged()</script>",
    stripePaymentIntentId: "pi_<img src=x onerror=alert(1)>",
  })
  assert.doesNotMatch(html, scriptElement)
  assert.match(html, escapedReason)
  assert.match(html, escapedIntent)
  assert.doesNotMatch(html, noControls)
})

test("unfamiliar states and invalid values fail to explicit unknown displays", () => {
  assert.match(render({ status: "unexpected" }), unknownState)
  assert.doesNotMatch(render({ status: "unexpected" }), requiredLabel)
  assert.equal(seatCaptureAmount(Number.NaN, "usd"), "Unknown amount")
  assert.equal(seatCaptureAmount(-1, "usd"), "Unknown amount")
  assert.equal(seatCaptureAmount(1.2, "usd"), "Unknown amount")
  assert.equal(seatCaptureAmount(100, "invalid"), "Unknown amount")
  assert.match(render({ capturedAt: Number.NaN }), unknownTime)
})

test("capture and observation instants use an explicit fixed UTC presentation", () => {
  const previous = process.env.TZ
  try {
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone
      const html = render()
      assert.match(html, utcDate)
      assert.match(html, utcLabel)
      assert.match(html, stamp)
    }
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "TZ")
    else process.env.TZ = previous
  }
})
