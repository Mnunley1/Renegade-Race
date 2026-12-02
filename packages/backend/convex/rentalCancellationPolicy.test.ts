import { describe, expect, it } from "vitest"
import {
  getRentalCancellationPolicy,
  type RentalCancellationPolicy,
  rentalRefundTierForDays,
} from "./rentalCancellationPolicy"
import { calculateRefundTier } from "./stripe"

const days = [-10, -1, 0, 1, 2, 6, 7, 13, 14, 30]
const cases: { policy: RentalCancellationPolicy; percentages: number[] }[] = [
  { policy: "flexible", percentages: [50, 50, 50, 100, 100, 100, 100, 100, 100, 100] },
  { policy: "moderate", percentages: [0, 0, 0, 0, 50, 50, 100, 100, 100, 100] },
  { policy: "strict", percentages: [0, 0, 0, 0, 0, 0, 50, 50, 100, 100] },
]

for (const { policy, percentages } of cases) {
  describe(`${policy} rental cancellation thresholds`, () => {
    it.each(days)("preserves the existing refund at %i days before pickup", (day) => {
      const expected = percentages[days.indexOf(day)]
      const cancellationDate = new Date(2031, 0, 15 - day, 23, 59)
      const refund = calculateRefundTier("2031-01-15", policy, cancellationDate)
      expect(refund.percentage).toBe(expected)
      expect(rentalRefundTierForDays(day, policy)).toEqual(refund)
      // The UI rows and refund calculator read the same first applicable tier.
      const row = getRentalCancellationPolicy(policy).tiers.find(
        (tier) => tier.minimumCalendarDays === null || day >= tier.minimumCalendarDays
      )
      expect(row?.percentage).toBe(expected)
    })
  })
}

it("retains the moderate default, including legacy unknown runtime policies", () => {
  for (const policy of [undefined, "legacy-unknown" as RentalCancellationPolicy]) {
    expect(calculateRefundTier("2031-01-15", policy, new Date(2031, 0, 13))).toEqual({
      percentage: 50,
      policy: "partial",
    })
    expect(getRentalCancellationPolicy(policy).label).toBe("Moderate")
  }
})

it.each([
  "flexible",
  "moderate",
  "strict",
] as const)("preserves invalid date rejection for %s", (policy) => {
  expect(calculateRefundTier("invalid-date", policy, new Date(2031, 0, 1))).toEqual({
    percentage: 0,
    policy: "none",
  })
})

it("preserves existing fallback behavior for an invalid cancellation date", () => {
  expect(calculateRefundTier("2031-01-15", "flexible", new Date(Number.NaN))).toEqual({
    percentage: 50,
    policy: "partial",
  })
  expect(calculateRefundTier("2031-01-15", "strict", new Date(Number.NaN))).toEqual({
    percentage: 0,
    policy: "none",
  })
})
