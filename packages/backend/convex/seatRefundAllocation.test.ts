import { describe, expect, it } from "vitest"
import type { SettlementEvidence } from "./rentalSettlementValidators"
import { verifySeatSettlementAllocation } from "./seatRefundProvider"

function evidence(status: string, amount: number, actualHost: number): SettlementEvidence {
  return {
    observedAt: 1,
    stripeChargeId: "ch_test",
    stripePaymentIntentId: "pi_test",
    currency: "usd",
    capturedAmount: 103018,
    refundAmount: amount,
    transferReversalIds: [],
    feeRefundIds: [],
    bindingVerified: true,
    allocationVerifiable: true,
    expectedHostAllocation: actualHost,
    currentHostAllocation: actualHost,
    differenceCents: 0,
    references: [],
    compensatingTransferIds: [],
    refunds: [
      {
        refundId: "re_test",
        status,
        amount,
        currency: "usd",
        chargeId: "ch_test",
        paymentIntentId: "pi_test",
      },
    ],
  }
}
describe("seat host settlement independently reflects successful customer reimbursement", () => {
  it("does not certify a manual full refund with no seller transfer reversal", () => {
    const e = evidence("succeeded", 103018, 95000)
    verifySeatSettlementAllocation(e, 100000, 5000)
    expect(e.expectedHostAllocation).toBe(0)
    expect(e.differenceCents).toBe(95000)
  })
  it("verifies exact recovered full and half allocations", () => {
    for (const [amount, actual] of [
      [103018, 0],
      [51509, 47500],
    ]) {
      const e = evidence("succeeded", amount, actual)
      verifySeatSettlementAllocation(e, 100000, 5000)
      expect(e.differenceCents).toBe(0)
      expect(e.allocationVerifiable).toBe(true)
    }
  })
  it("retains failed-refund host shortfalls even if provider reports a fee reversal", () => {
    const e = evidence("failed", 103018, 0)
    verifySeatSettlementAllocation(e, 100000, 5000)
    expect(e.expectedHostAllocation).toBe(95000)
    expect(e.differenceCents).toBe(-95000)
  })
  it("preserves an underlying incomplete or concurrently changed provider snapshot", () => {
    const e = evidence("succeeded", 103018, 0)
    e.allocationVerifiable = false
    e.verificationError = "Refund state changed during evidence read"
    verifySeatSettlementAllocation(e, 100000, 5000)
    expect(e.allocationVerifiable).toBe(false)
    expect(e.verificationError).toContain("state changed")
  })
  it("never clears unverifiable or still-pending provider allocation", () => {
    const e = evidence("pending", 103018, 0)
    verifySeatSettlementAllocation(e, 100000, 5000)
    expect(e.allocationVerifiable).toBe(false)
    const unknown = evidence("succeeded", 103018, 0)
    unknown.bindingVerified = false
    verifySeatSettlementAllocation(unknown, 100000, 5000)
    expect(unknown.bindingVerified).toBe(false)
  })
})
