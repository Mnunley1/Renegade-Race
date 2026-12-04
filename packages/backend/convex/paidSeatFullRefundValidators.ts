import { v } from "convex/values"

export const fullRefundKind = v.union(
  v.literal("driver"),
  v.literal("team"),
  v.literal("event"),
  v.literal("invalid_capture")
)
export const fullRefundStatus = v.union(
  v.literal("requested"),
  v.literal("pending"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("canceled"),
  v.literal("review")
)
export const fullCaptureProof = v.object({
  paymentAttemptId: v.id("paidSeatPaymentAttempts"),
  sessionId: v.string(),
  paymentIntentId: v.string(),
  chargeId: v.string(),
  destinationAccountId: v.string(),
  customerId: v.string(),
  capturedAmountCents: v.number(),
  currency: v.literal("usd"),
  livemode: v.boolean(),
})
