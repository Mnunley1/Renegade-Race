import Stripe from "stripe"
import { v } from "convex/values"
import { action, internalAction, type ActionCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { attemptMetadata } from "./paidSeatPaymentRules"
import { readRefunds } from "./rentalRefunds"
import { refundObservations, readChargeSettlementEvidence } from "./rentalSettlementProvider"
import { verifySeatSettlementAllocation } from "./seatRefundProvider"

const KEY_MODE = /^sk_(test|live)_/
const id = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? "")
function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!(key && KEY_MODE.test(key))) throw new Error("Refund provider unavailable")
  return new Stripe(key, { apiVersion: "2025-08-27.basil" })
}
/** Original capture evidence, independent of today's signatures, holds or payout link. */
export async function readFullSeatCapture(
  stripe: Stripe,
  a: Doc<"paidSeatPaymentAttempts">,
  purchase: Doc<"paidSeatPurchases"> | null
) {
  if (!(a.sessionId && a.intentId && a.customerId))
    throw new Error("Original immutable payment binding missing")
  const session = await stripe.checkout.sessions.retrieve(a.sessionId)
  const pi = await stripe.paymentIntents.retrieve(a.intentId)
  const chargeId = id(pi.latest_charge)
  if (!chargeId || (purchase && purchase.chargeId !== chargeId))
    throw new Error("Original captured charge missing or replaced")
  const charge = await stripe.charges.retrieve(chargeId)
  const live = process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") === true
  const metadata = (m: Record<string, string> | null) =>
    !!m && Object.entries(attemptMetadata(a)).every(([k, v]) => m[k] === v)
  if (
    a.livemode !== live ||
    session.id !== a.sessionId ||
    session.livemode !== live ||
    session.mode !== "payment" ||
    session.payment_status !== "paid" ||
    session.status !== "complete" ||
    id(session.payment_intent) !== a.intentId ||
    id(session.customer) !== a.customerId ||
    session.amount_total !== a.quote.totalCents ||
    session.currency !== "usd" ||
    session.client_reference_id !== a._id ||
    !metadata(session.metadata) ||
    pi.id !== a.intentId ||
    pi.livemode !== live ||
    pi.status !== "succeeded" ||
    pi.amount !== a.quote.totalCents ||
    pi.amount_received !== a.quote.totalCents ||
    pi.currency !== "usd" ||
    id(pi.customer) !== a.customerId ||
    id(pi.transfer_data?.destination) !== a.destination ||
    pi.application_fee_amount !== a.quote.platformFeeCents + a.quote.cardFeeCents ||
    pi.capture_method !== "automatic" ||
    !metadata(pi.metadata) ||
    charge.id !== chargeId ||
    id(charge.payment_intent) !== a.intentId ||
    charge.livemode !== live ||
    !charge.paid ||
    !charge.captured ||
    charge.disputed ||
    charge.amount !== a.quote.totalCents ||
    charge.amount_captured !== a.quote.totalCents ||
    charge.currency !== "usd" ||
    id(charge.customer) !== a.customerId ||
    id(charge.transfer_data?.destination) !== a.destination ||
    charge.application_fee_amount !== a.quote.platformFeeCents + a.quote.cardFeeCents ||
    !metadata(charge.metadata)
  )
    throw new Error("Provider capture does not match the exact full-payment attempt")
  if (
    purchase &&
    (purchase.attemptId !== a._id ||
      purchase.offerVersionId !== a.offerVersionId ||
      purchase.holdId !== a.holdId ||
      purchase.sellerId !== a.sellerId ||
      purchase.driverId !== a.driverId ||
      purchase.intentId !== a.intentId ||
      purchase.sessionId !== a.sessionId ||
      purchase.destination !== a.destination ||
      purchase.quote.totalCents !== a.quote.totalCents ||
      purchase.agreementRef !== a.agreementRef ||
      purchase.agreementEvidenceVersion !== a.agreementEvidenceVersion)
  )
    throw new Error("Purchase evidence differs from original payment")
  return {
    session,
    pi,
    charge,
    proof: {
      paymentAttemptId: a._id,
      sessionId: session.id,
      paymentIntentId: pi.id,
      chargeId: charge.id,
      destinationAccountId: a.destination,
      customerId: a.customerId,
      capturedAmountCents: charge.amount_captured,
      currency: "usd" as const,
      livemode: live,
    },
  }
}
/** GETs only, with plan-wide CAS preventing stale refund/closing evidence. */
export async function syncFullSeatRefunds(
  ctx: ActionCtx,
  planId: Id<"paidSeatFullRefundPlans">,
  stripe: Stripe,
  {
    version,
    expectedChargeId,
    requestedRefundId,
  }: { version?: number; expectedChargeId?: string; requestedRefundId?: string } = {}
) {
  const revision =
    version ?? (await ctx.runMutation(internal.paidSeatFullRefunds.beginSync, { planId }))
  const data = await ctx.runQuery(internal.paidSeatFullRefunds.load, { planId })
  if (!data?.paymentAttempt) throw new Error("Full-payment refund binding unavailable")
  const c = await readFullSeatCapture(stripe, data.paymentAttempt, data.purchase)
  if (expectedChargeId && c.charge.id !== expectedChargeId)
    throw new Error("Event charge does not match original capture")
  const listed = await readRefunds(stripe, c.charge.id)
  const refunds: Stripe.Refund[] = []
  for (const entry of listed) {
    const r = await stripe.refunds.retrieve(entry.id)
    if (r.id !== entry.id) throw new Error("Refund provider mode/identity mismatch")
    refunds.push(r)
  }
  const observations = refundObservations(refunds, c.charge)
  for (const r of refunds) {
    const metadataId = r.metadata?.fullSeatRefundAttemptId
    const matching = data.refunds.find((x) => x.refundId === r.id || x._id === metadataId)
    if (metadataId && !matching) throw new Error("Refund references another durable attempt")
    if (matching) {
      if (matching.requestedAmountCents !== r.amount || matching.planId !== planId)
        throw new Error("Refund metadata/amount mismatch")
      await ctx.runMutation(internal.paidSeatFullRefunds.bindRefund, {
        attemptId: matching._id,
        refundId: r.id,
      })
    }
  }
  if (requestedRefundId && !refunds.some((r) => r.id === requestedRefundId))
    throw new Error("Event refund missing from full-payment charge")
  const settled = observations
    .filter((r) => r.status === "succeeded")
    .reduce((n, r) => n + r.amount, 0)
  const applied = await ctx.runMutation(internal.paidSeatFullRefunds.observe, {
    planId,
    version: revision,
    capture: c.proof,
    refunds: observations,
  })
  if (!applied) throw new Error("A newer refund observation superseded this read")
  if (c.charge.amount_refunded !== settled)
    throw new Error("Captured refund total and complete provider list disagree")
  const e = await readChargeSettlementEvidence(
    stripe,
    {
      _id: planId,
      ownerId: data.plan.sellerId,
      currency: "usd",
      stripeAccountId: data.paymentAttempt.destination,
      stripeTransferId: id(c.charge.transfer),
      platformFee: data.paymentAttempt.quote.platformFeeCents,
      processingFee: data.paymentAttempt.quote.cardFeeCents,
      ownerAmount: data.paymentAttempt.quote.sellerNetCents,
    },
    c.charge,
    {
      refundId: refunds[0]?.id,
      allowEmptyRefunds: refunds.length === 0,
      allowMixedTerminalRefunds: true,
    }
  )
  verifySeatSettlementAllocation(
    e,
    data.paymentAttempt.quote.priceCents,
    data.paymentAttempt.quote.platformFeeCents
  )
  await ctx.runMutation(internal.paidSeatFullRefunds.recordEvidence, {
    planId,
    version: revision,
    evidence: e,
  })
  return c
}
const reviewArgs = {
  reviewId: v.id("paidSeatFullRefundReviews"),
  viewerId: v.string(),
  expectedRevision: v.number(),
}
async function beginReview(
  ctx: ActionCtx,
  args: { reviewId: Id<"paidSeatFullRefundReviews">; viewerId: string; expectedRevision: number }
) {
  await ctx.runQuery(internal.paidSeatFullRefunds.assertOperator, { viewerId: args.viewerId })
  return ctx.runMutation(internal.paidSeatFullRefunds.beginReviewRefresh, {
    reviewId: args.reviewId,
    viewerId: args.viewerId,
    expectedRevision: args.expectedRevision,
  })
}
export const refreshReview = action({
  args: reviewArgs,
  handler: async (ctx, args): Promise<void> => {
    const { planId, version } = await beginReview(ctx, args)
    try {
      await syncFullSeatRefunds(ctx, planId, stripeClient(), { version })
      await ctx.runQuery(internal.paidSeatFullRefunds.assertOperator, { viewerId: args.viewerId })
    } catch {
      await ctx.runMutation(internal.paidSeatFullRefunds.markError, {
        planId,
        message: "Provider capture/refund/settlement refresh failed; closing evidence invalidated",
      })
      throw new Error("Full-payment refund requires operator review")
    }
  },
})
export async function submitFullSeatRefund(
  ctx: ActionCtx,
  planId: Id<"paidSeatFullRefundPlans">,
  viewerId: string,
  stripe: Stripe
) {
  const attempt = await ctx.runMutation(internal.paidSeatFullRefunds.reserve, { planId, viewerId })
  try {
    // Dispatch is durable before the single POST. Unknown requests are never recreated.
    await ctx.runMutation(internal.paidSeatFullRefunds.dispatch, {
      attemptId: attempt._id,
      viewerId,
    })
    const data = await ctx.runQuery(internal.paidSeatFullRefunds.load, { planId })
    if (!data?.plan.capture) throw new Error("Capture snapshot missing")
    await stripe.refunds.create(
      {
        payment_intent: data.plan.capture.paymentIntentId,
        amount: attempt.requestedAmountCents,
        reverse_transfer: true,
        refund_application_fee: true,
        reason: "requested_by_customer",
        metadata: {
          bookingType: "paid_seat_full_refund_v1",
          fullSeatRefundAttemptId: attempt._id,
          paymentAttemptId: attempt.paymentAttemptId,
          fullSeatRefundPlanId: planId,
          phase: "full",
        },
      },
      { idempotencyKey: attempt.idempotencyKey }
    )
    // Never bind the create response. Only a fresh canonical refund list/read
    // may bind its exact charge, amount and durable recovery metadata.
    await syncFullSeatRefunds(ctx, planId, stripe)
    const after = await ctx.runQuery(internal.paidSeatFullRefunds.load, { planId })
    if (!after?.refunds.some((r) => r._id === attempt._id && r.refundId && r.observation))
      throw new Error("Original refund submission is not yet authoritatively observed")
  } catch {
    await ctx.runMutation(internal.paidSeatFullRefunds.markError, {
      planId,
      message:
        "Refund submission or response outcome uncertain; reconcile original durable attempt, never create another refund blindly",
    })
    throw new Error("Refund outcome requires operator reconciliation")
  }
}
export const requestRefund = action({
  args: { ...reviewArgs, confirmed: v.boolean() },
  handler: async (ctx, args): Promise<void> => {
    if (!args.confirmed) throw new Error("Explicit operator refund confirmation required")
    const { planId, version } = await beginReview(ctx, args),
      stripe = stripeClient()
    try {
      await syncFullSeatRefunds(ctx, planId, stripe, { version })
      await submitFullSeatRefund(ctx, planId, args.viewerId, stripe)
    } catch {
      await ctx.runMutation(internal.paidSeatFullRefunds.markError, {
        planId,
        message: "Full-payment refund execution requires review; no safe automatic retry",
      })
      throw new Error("Full-payment refund requires operator review")
    }
  },
})
export const syncRefundEvent = internalAction({
  args: {
    eventId: v.optional(v.string()),
    paymentIntentId: v.string(),
    expectedChargeId: v.optional(v.string()),
    requestedRefundId: v.optional(v.string()),
    eventLivemode: v.boolean(),
  },
  handler: async (ctx, a): Promise<{ routed: boolean }> => {
    const found = await ctx.runQuery(internal.paidSeatFullRefunds.find, {
      paymentIntentId: a.paymentIntentId,
    })
    if (!found) return { routed: false }
    if (
      found.paymentAttempt.livemode !== a.eventLivemode ||
      a.eventLivemode !== (process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") === true)
    )
      throw new Error("Full seat refund event mode mismatch")
    if (
      a.eventId &&
      (await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
        eventId: a.eventId,
        source: "stripe",
      }))
    )
      return { routed: true }
    // A manual refund cannot invent a cancellation entitlement. Keep the known
    // capture held and do not acknowledge reconciliation until a legitimate plan
    // exists; operator refresh will then adopt every canonical refund.
    if (!found.plan) {
      await ctx.runMutation(internal.paidSeatPayments.markReview, {
        attemptId: found.paymentAttempt._id,
        reason: "Unplanned full-payment refund requires operator cancellation/reconciliation",
      })
      throw new Error(
        "Known full-seat refund requires an explicit cancellation plan before reconciliation"
      )
    }
    try {
      await syncFullSeatRefunds(ctx, found.plan._id, stripeClient(), {
        expectedChargeId: a.expectedChargeId,
        requestedRefundId: a.requestedRefundId,
      })
    } catch {
      await ctx.runMutation(internal.paidSeatFullRefunds.markError, {
        planId: found.plan._id,
        message: "Refund webhook canonical read failed; retry remains unacknowledged",
      })
      throw new Error("Full seat refund event requires reconciliation")
    }
    if (a.eventId)
      await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
        eventId: a.eventId,
        source: "stripe",
        eventType: "paid_seat_full_refund",
      })
    return { routed: true }
  },
})

/** Bounded GET-only recovery; never creates a new refund request. */
export const sweep = internalAction({
  args: {},
  handler: async (ctx) => {
    const plans = await ctx.runQuery(internal.paidSeatFullRefunds.unresolved, {})
    if (!plans.length) return
    const stripe = stripeClient()
    for (const planId of plans) {
      try {
        await syncFullSeatRefunds(ctx, planId, stripe)
      } catch {
        await ctx.runMutation(internal.paidSeatFullRefunds.markError, {
          planId,
          message: "Read-only refund recovery requires operator review; no new refund submitted",
        })
      }
    }
  },
})
