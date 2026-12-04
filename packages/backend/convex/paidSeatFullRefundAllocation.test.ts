import type Stripe from "stripe"
import { expect, it } from "vitest"
import { readChargeSettlementEvidence } from "./rentalSettlementProvider"
import { verifySeatSettlementAllocation } from "./seatRefundProvider"
function fixture(empty = false, feeReturn = 20) {
  const bt = (id: string, amount: number, source: string, fee = 0) => ({
    id,
    amount,
    net: amount - fee,
    fee,
    source,
    currency: "usd",
    type: "adjustment",
    status: "available",
    available_on: 1,
  })
  const balances: Record<string, ReturnType<typeof bt>> = {
    charge: bt("bt_ch", 134, "ch", 34),
    transfer: bt("bt_tr", -134, "tr"),
    fee: bt("bt_fee", 39, "fee"),
    destination: bt("bt_py", 134, "py", 39),
    refundSuccess: bt("bt_rs", -67, "re_success"),
    refundFailed: bt("bt_rf", -50, "re_failed"),
    failureCredit: bt("bt_fc", 50, "re_failed"),
    reversal: bt("bt_rev", 67, "tr"),
    feeRefund: bt("bt_fr", -feeReturn, "fee"),
    destinationRefund: bt("bt_pyr", -67, "pyr"),
    destinationCredit: bt("bt_pc", feeReturn, "py"),
  }
  const charge = {
    id: "ch",
    amount: 134,
    amount_captured: 134,
    currency: "usd",
    payment_intent: "pi",
    transfer: "tr",
    application_fee: "fee",
    transfer_data: { destination: "acct_host" },
    balance_transaction: "bt_ch",
  }
  const refunds: Record<string, unknown>[] = empty
    ? []
    : [
        {
          id: "re_success",
          amount: 67,
          currency: "usd",
          charge: "ch",
          payment_intent: "pi",
          status: "succeeded",
          balance_transaction: "bt_rs",
          transfer_reversal: "trr",
        },
        {
          id: "re_failed",
          amount: 50,
          currency: "usd",
          charge: "ch",
          payment_intent: "pi",
          status: "failed",
          balance_transaction: "bt_rf",
          failure_balance_transaction: "bt_fc",
        },
      ]
  const reversals = empty
    ? []
    : [
        {
          id: "trr",
          amount: 67,
          currency: "usd",
          transfer: "tr",
          source_refund: "re_success",
          balance_transaction: "bt_rev",
          destination_payment_refund: "pyr",
        },
      ]
  const feeRefunds = empty
    ? []
    : [{ id: "fr", amount: feeReturn, currency: "usd", fee: "fee", balance_transaction: "bt_fr" }]
  const stripe = {
    refunds: { list: () => refunds },
    transfers: {
      retrieve: async () => ({
        id: "tr",
        amount: 134,
        currency: "usd",
        source_transaction: "ch",
        destination: "acct_host",
        destination_payment: "py",
        balance_transaction: "bt_tr",
        amount_reversed: empty ? 0 : 67,
      }),
      listReversals: () => reversals,
    },
    applicationFees: {
      retrieve: async () => ({
        id: "fee",
        amount: 39,
        amount_refunded: empty ? 0 : feeReturn,
        currency: "usd",
        originating_transaction: "ch",
        charge: "py",
        account: "acct_host",
        balance_transaction: "bt_fee",
      }),
      listRefunds: () => feeRefunds,
    },
    charges: {
      retrieve: async () => ({
        id: "py",
        amount: 134,
        currency: "usd",
        application_fee: "fee",
        balance_transaction: "bt_py",
      }),
    },
    balanceTransactions: {
      retrieve: async (id: string) => Object.values(balances).find((x) => x.id === id),
      list: ({ source }: { source: string }) =>
        source === "py"
          ? [balances.destination, ...(empty ? [] : [balances.destinationCredit])]
          : source === "pyr"
            ? [balances.destinationRefund]
            : [],
    },
  }
  const payment = {
    _id: "full-plan",
    ownerId: "host",
    currency: "usd",
    stripeAccountId: "acct_host",
    stripeTransferId: "tr",
    platformFee: 5,
    processingFee: 34,
    ownerAmount: 95,
  }
  return {
    stripe: stripe as unknown as Stripe,
    charge: charge as Stripe.Charge,
    payment,
    refunds,
    reversals,
    feeRefunds,
    balances,
  }
}
it("supports complete original-allocation proof before first refund only with explicit empty-list opt-in", async () => {
  const f = fixture(true)
  await expect(readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {})).rejects.toThrow()
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    allowEmptyRefunds: true,
  })
  expect(e).toMatchObject({
    bindingVerified: true,
    allocationVerifiable: true,
    currentHostAllocation: 95,
    differenceCents: 0,
    refunds: [],
  })
})
it("retains strict legacy mixed-terminal refusal unless opted in", async () => {
  const f = fixture()
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
  })
  expect(e.allocationVerifiable).toBe(false)
  expect(e.verificationError).toContain("Mixed")
})
it("mixed terminal proof verifies all real ledgers then requires independent frozen seller allocation", async () => {
  const f = fixture()
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e).toMatchObject({
    bindingVerified: true,
    allocationVerifiable: true,
    currentHostAllocation: 48,
    expectedHostAllocation: null,
    differenceCents: null,
  })
  verifySeatSettlementAllocation(e, 100, 5)
  expect(e).toMatchObject({
    expectedHostAllocation: 48,
    currentHostAllocation: 48,
    differenceCents: 0,
    allocationVerifiable: true,
  })
})
it("keeps one real cent of unexplained aggregate allocation held", async () => {
  const f = fixture(false, 21)
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  verifySeatSettlementAllocation(e, 100, 5)
  expect(e.differenceCents).toBe(1)
})
it.each([
  "pending",
  "requires_action",
  "unknown",
])("does not allow %s refunds through mixed-terminal opt-in", async (status) => {
  const f = fixture()
  f.refunds[1].status = status
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
})
it("cannot certify missing failure-credit provenance", async () => {
  const f = fixture()
  f.refunds[1].failure_balance_transaction = "missing"
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
})
it("cannot certify incomplete transfer reversal coverage", async () => {
  const f = fixture()
  f.reversals.length = 0
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
})
it("cannot certify an unaccounted application-fee refund page", async () => {
  const f = fixture()
  f.feeRefunds.length = 0
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
})
it("cannot certify missing connected-destination fee-credit coverage", async () => {
  const f = fixture()
  f.balances.destinationCredit.amount = 0
  f.balances.destinationCredit.net = 0
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
})
it("rereads final canonical refund statuses after all ledger GETs", async () => {
  const f = fixture()
  let calls = 0
  f.stripe.refunds.list = (() => {
    calls++
    if (calls > 1) return f.refunds.map((r) => ({ ...r, status: "pending" }))
    return f.refunds
  }) as unknown as Stripe.RefundsResource["list"]
  const e = await readChargeSettlementEvidence(f.stripe, f.payment, f.charge, {
    refundId: "re_success",
    allowMixedTerminalRefunds: true,
  })
  expect(e.allocationVerifiable).toBe(false)
  expect(e.verificationError).toContain("changed")
})
