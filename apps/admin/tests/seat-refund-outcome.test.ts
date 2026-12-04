import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { SeatRefundOutcome } from "../components/seat-refund-outcome"

const succeededLabel = /Succeeded at the provider/
const requestedAmount = /\$100\.00/
const confirmedAmountLabel = /Provider-confirmed successful amount/
const zeroAmount = /\$0\.00/
const partialAmount = /\$50\.00/
const unknownLabel = /Unrecognized provider outcome/

function render(status: string, settledAmount = 0) {
  return renderToStaticMarkup(
    createElement(SeatRefundOutcome, {
      phase: "deposit",
      status,
      requestedAmount: 10000,
      settledAmount,
      currency: "usd",
    })
  )
}

test("requested, pending and failed refunds never claim successful reimbursement", () => {
  for (const status of ["requested", "pending", "failed", "canceled", "review"]) {
    const html = render(status)
    assert.doesNotMatch(html, succeededLabel)
    assert.match(html, requestedAmount)
    assert.match(html, confirmedAmountLabel)
    assert.match(html, zeroAmount)
  }
})

test("successful and unfamiliar outcomes retain separate financial evidence", () => {
  assert.match(render("succeeded", 5000), succeededLabel)
  assert.match(render("succeeded", 5000), partialAmount)
  assert.match(render("future_status"), unknownLabel)
  assert.doesNotMatch(render("future_status"), succeededLabel)
})
