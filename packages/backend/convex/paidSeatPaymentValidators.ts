import { v } from "convex/values"

export const seatAttemptStatus = v.union(
  v.literal("creating"),
  v.literal("open"),
  v.literal("processing"),
  v.literal("expired"),
  v.literal("paid"),
  v.literal("review")
)
const metadata = v.record(v.string(), v.string())
export const seatCheckoutObservation = v.object({
  sessionId: v.string(),
  sessionStatus: v.string(),
  paymentStatus: v.string(),
  sessionMode: v.string(),
  livemode: v.boolean(),
  customerId: v.string(),
  amountCents: v.number(),
  currency: v.string(),
  expiresAt: v.number(),
  clientReferenceId: v.string(),
  metadata,
  intent: v.optional(
    v.object({
      id: v.string(),
      status: v.string(),
      livemode: v.boolean(),
      amountCents: v.number(),
      receivedCents: v.number(),
      currency: v.string(),
      customerId: v.string(),
      destination: v.string(),
      applicationFeeCents: v.number(),
      captureMethod: v.string(),
      metadata,
      charge: v.optional(
        v.object({
          id: v.string(),
          intentId: v.string(),
          livemode: v.boolean(),
          amountCents: v.number(),
          capturedCents: v.number(),
          refundedCents: v.number(),
          currency: v.string(),
          paid: v.boolean(),
          captured: v.boolean(),
          disputed: v.boolean(),
          chargeCreatedAt: v.number(),
          destination: v.string(),
          applicationFeeCents: v.number(),
          customerId: v.string(),
          metadata,
        })
      ),
    })
  ),
})
