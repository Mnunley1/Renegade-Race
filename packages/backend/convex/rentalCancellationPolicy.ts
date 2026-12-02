/** Existing rental refund thresholds, shared with the vehicle's policy disclosure. */
export type RentalCancellationPolicy = "flexible" | "moderate" | "strict"
export type RentalRefundTier = "full" | "partial" | "none"

type CancellationTier = Readonly<{
  /** Null is the fallback for every date below the preceding threshold. */
  minimumCalendarDays: number | null
  percentage: number
  policy: RentalRefundTier
}>

type CancellationPolicyDefinition = Readonly<{
  label: string
  tiers: readonly CancellationTier[]
}>

const policies: Record<RentalCancellationPolicy, CancellationPolicyDefinition> = {
  flexible: {
    label: "Flexible",
    tiers: [
      { minimumCalendarDays: 1, percentage: 100, policy: "full" },
      { minimumCalendarDays: null, percentage: 50, policy: "partial" },
    ],
  },
  moderate: {
    label: "Moderate",
    tiers: [
      { minimumCalendarDays: 7, percentage: 100, policy: "full" },
      { minimumCalendarDays: 2, percentage: 50, policy: "partial" },
      { minimumCalendarDays: null, percentage: 0, policy: "none" },
    ],
  },
  strict: {
    label: "Strict",
    tiers: [
      { minimumCalendarDays: 14, percentage: 100, policy: "full" },
      { minimumCalendarDays: 7, percentage: 50, policy: "partial" },
      { minimumCalendarDays: null, percentage: 0, policy: "none" },
    ],
  },
}

export function getRentalCancellationPolicy(
  policy: RentalCancellationPolicy = "moderate"
): CancellationPolicyDefinition {
  // Preserve the calculator's moderate fallback for legacy or invalid runtime values.
  if (policy === "flexible") return policies.flexible
  if (policy === "strict") return policies.strict
  return policies.moderate
}

/** Receives the existing calculator's day value; date/time handling stays with its caller. */
export function rentalRefundTierForDays(
  daysUntilStart: number,
  policy: RentalCancellationPolicy = "moderate"
): { percentage: number; policy: RentalRefundTier } {
  for (const tier of getRentalCancellationPolicy(policy).tiers) {
    if (tier.minimumCalendarDays === null || daysUntilStart >= tier.minimumCalendarDays) {
      return { percentage: tier.percentage, policy: tier.policy }
    }
  }
  return { percentage: 0, policy: "none" }
}
