import { v } from "convex/values"

export const paidSeatTerms = v.object({
  title: v.string(),
  description: v.string(),
  seatCount: v.number(),
  priceCents: v.number(),
  minimumExperience: v.union(
    v.literal("beginner"),
    v.literal("intermediate"),
    v.literal("advanced"),
    v.literal("professional")
  ),
  eligibility: v.string(),
  entitlement: v.string(),
  inclusions: v.string(),
  exclusions: v.string(),
  mandatoryChargesResolved: v.boolean(),
})
export const paidSeatContext = v.object({
  teamName: v.string(),
  teamEventTitle: v.string(),
  teamEventDate: v.string(),
  teamEventEndDate: v.optional(v.string()),
  eventName: v.string(),
  eventStartDate: v.string(),
  eventEndDate: v.string(),
  venue: v.string(),
  trackId: v.optional(v.id("tracks")),
  seriesId: v.id("raceSeries"),
  seriesName: v.string(),
  teamEventUpdatedAt: v.number(),
  eventUpdatedAt: v.number(),
  carUpdatedAt: v.number(),
  seriesUpdatedAt: v.number(),
  carMake: v.string(),
  carModel: v.string(),
  carClass: v.optional(v.string()),
  carNumber: v.optional(v.string()),
  checkInAt: v.number(),
  timeZone: v.string(),
})
export const paidSeatQuote = v.object({
  currency: v.literal("usd"),
  priceCents: v.number(),
  platformFeePercentage: v.number(),
  platformFeeCents: v.number(),
  sellerNetCents: v.number(),
  cardFeeSchedule: v.literal("us-card-2.9pct-30c-gross-up-v1"),
  cardFeeCents: v.number(),
  totalCents: v.number(),
  cancellationPolicy: v.literal("seat-v1-14d100-7d50-team100-gross"),
  holdHours: v.literal(48),
})
