import { describe, expect, it } from "vitest"
import { calculateInvoiceTotal, resolveInvoiceSettlement } from "./invoices"
import {
  buildDestinationChargeAmounts,
  estimateStripeCardProcessingFee,
  grossUpForStripeCardFees,
} from "./pricing"

// Independent integer-cent model of the existing US 2.9% + $0.30 estimate.
// This does not model international cards, conversion or other payment methods.
function domesticFee(charge: number) {
  return Number((BigInt(charge) * 29n + 500n) / 1000n) + 30
}

describe("domestic card processing coverage", () => {
  it.each([
    [100, 134],
    [1234, 1302],
    [10_000, 10_330],
    [100_000, 103_018],
    [25_000_000, 25_746_684],
  ])("preserves the quoted charge for a %i-cent base", (base, expectedCharge) => {
    const charge = grossUpForStripeCardFees(base)
    expect(charge).toBe(expectedCharge)
    expect(charge - domesticFee(charge)).toBeGreaterThanOrEqual(base)
    expect(estimateStripeCardProcessingFee(base)).toBe(charge - base)
  })

  it("covers the processing fee on the fee itself", () => {
    const base = 10_000
    const feeOnBaseOnly = domesticFee(base)
    expect(base + feeOnBaseOnly - domesticFee(base + feeOnBaseOnly)).toBeLessThan(base)
    const quote = buildDestinationChargeAmounts({ listingAmountCents: base, platformFeeCents: 300 })
    expect(quote.processingFeeCents).toBe(330)
    expect(quote.chargeAmountCents - domesticFee(quote.chargeAmountCents)).toBe(base)
  })

  it("never undercollects across all small cent amounts and representative large amounts", () => {
    const bases = Array.from({ length: 20_000 }, (_, index) => index + 1)
    // Deterministic coverage across the invoice range, including one-cent boundaries.
    for (let index = 0; index < 2000; index++) {
      const base = 1 + ((index * 104_729) % 25_000_000)
      bases.push(base, Math.max(1, base - 1), Math.min(25_000_000, base + 1))
    }
    bases.push(999_999, 1_000_000, 1_000_001, 24_999_999, 25_000_000)
    const failures: { base: number; charge: number }[] = []
    for (const base of bases) {
      const charge = grossUpForStripeCardFees(base)
      if (!Number.isSafeInteger(charge) || charge - domesticFee(charge) < base)
        failures.push({ base, charge })
    }
    expect(failures).toEqual([])
  })

  it.each([
    100, 12_345, 100_000, 1_000_000, 25_000_000,
  ])("protects provider and platform amounts for a %i-cent base", (base) => {
    for (const platformFee of [0, Math.round(base * 0.03), Math.round(base * 0.1), base]) {
      const quote = buildDestinationChargeAmounts({
        listingAmountCents: base,
        platformFeeCents: platformFee,
      })
      expect(Object.values(quote).every(Number.isSafeInteger)).toBe(true)
      expect(quote.ownerAmountCents).toBe(base - platformFee)
      expect(quote.chargeAmountCents - quote.applicationFeeCents).toBe(quote.ownerAmountCents)
      expect(quote.applicationFeeCents).toBe(platformFee + quote.processingFeeCents)
      expect(quote.chargeAmountCents).toBe(base + quote.processingFeeCents)
      expect(
        quote.applicationFeeCents - domesticFee(quote.chargeAmountCents)
      ).toBeGreaterThanOrEqual(platformFee)
    }
  })

  it("adds no processing charge when there is no amount to collect", () => {
    expect(grossUpForStripeCardFees(0)).toBe(0)
    expect(estimateStripeCardProcessingFee(0)).toBe(0)
  })

  it("covers the final invoice amount including tax and discount, without a second card deposit", () => {
    const total = calculateInvoiceTotal({
      lineItems: [{ description: "Service", quantity: 1, unitAmount: 100_000, amount: 100_000 }],
      taxAmount: 8250,
      discountAmount: 5000,
    })
    const card = resolveInvoiceSettlement({
      invoiceTotal: total,
      selectedPaymentMethod: "stripe_card",
      damageDepositAmount: 50_000,
      platformFee: 3098,
    })
    expect(total).toBe(103_250)
    expect(card.damageDepositAmount).toBe(0)
    expect(card.amountDue - domesticFee(card.amountDue)).toBeGreaterThanOrEqual(total)
    expect(card.senderAmount).toBe(total - card.platformFee)
    expect(card.amountDue - card.applicationFeeAmount).toBe(card.senderAmount)
    expect(card.processingFee).toBe(card.amountDue - total)
    const ach = resolveInvoiceSettlement({
      invoiceTotal: total,
      selectedPaymentMethod: "stripe_ach",
      damageDepositAmount: 50_000,
      platformFee: 3098,
    })
    expect(ach.processingFee).toBe(0)
    expect(ach.amountDue).toBe(total + 50_000)
  })
})
