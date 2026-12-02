import type { SettlementEvidence } from "./rentalSettlementValidators"
import Stripe from "stripe"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { action, internalAction, internalQuery, type ActionCtx } from "./_generated/server"
import { ErrorCode, throwError } from "./errors"
import { grossUpForStripeCardFees, calculateRefundAmount } from "./pricing"
import { readRefunds } from "./rentalRefunds"
import { refundObservations, readChargeSettlementEvidence } from "./rentalSettlementProvider"

export function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id
}
const STRIPE_KEY_MODE = /^sk_(test|live)_/
export function seatRefundStripe() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!(key && STRIPE_KEY_MODE.test(key)))
    throw new Error("Stripe payment environment is unavailable")
  return new Stripe(key, { apiVersion: "2025-08-27.basil" })
}
export const findPayment = internalQuery({
  args: { paymentIntentId: v.string() },
  handler: async (ctx, args) => {
    const [deposit, balance] = await Promise.all([
      ctx.db
        .query("seatBookings")
        .withIndex("by_stripe_deposit_payment_intent", (q) =>
          q.eq("stripeDepositPaymentIntentId", args.paymentIntentId)
        )
        .unique(),
      ctx.db
        .query("seatBookings")
        .withIndex("by_stripe_balance_payment_intent", (q) =>
          q.eq("stripeBalancePaymentIntentId", args.paymentIntentId)
        )
        .unique(),
    ])
    if (deposit && balance) throw new Error("Seat payment phase is ambiguous")
    const booking = deposit ?? balance
    return booking
      ? { booking, phase: deposit ? ("deposit" as const) : ("balance" as const) }
      : null
  },
})

export type SeatPaymentBinding = {
  booking: Doc<"seatBookings">
  phase: "deposit" | "balance"
}
/** Provider reads bind the charge to its original booking/parties, not today's payout link. */
export async function readSeatCharge(
  stripe: Stripe,
  binding: SeatPaymentBinding,
  expectedChargeId?: string
) {
  const { booking, phase } = binding
  const intentId =
    phase === "deposit"
      ? booking.stripeDepositPaymentIntentId
      : booking.stripeBalancePaymentIntentId
  if (!intentId) throw new Error("Seat payment reference is missing")
  const pi = await stripe.paymentIntents.retrieve(intentId)
  const chargeId = stripeId(pi.latest_charge)
  if (!chargeId || (expectedChargeId && chargeId !== expectedChargeId))
    throw new Error("Seat refund charge does not match the payment")
  const charge = await stripe.charges.retrieve(chargeId)
  const live = process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") === true
  const base = phase === "deposit" ? booking.depositCents : booking.balanceCents
  const metadataMatches = (m: Stripe.Metadata) =>
    m.bookingType === "seat" &&
    m.phase === phase &&
    m.seatBookingId === booking._id &&
    m.driverId === booking.driverId &&
    m.hostUserId === booking.hostUserId
  const destination = stripeId(charge.transfer_data?.destination)
  if (
    pi.id !== intentId ||
    pi.status !== "succeeded" ||
    pi.currency !== "usd" ||
    pi.livemode !== live ||
    pi.amount_received !== grossUpForStripeCardFees(base) ||
    !metadataMatches(pi.metadata) ||
    charge.id !== chargeId ||
    !charge.paid ||
    charge.livemode !== live ||
    stripeId(charge.payment_intent) !== intentId ||
    charge.currency !== "usd" ||
    charge.amount_captured !== pi.amount_received ||
    !metadataMatches(charge.metadata) ||
    !destination?.startsWith("acct_")
  )
    throw new Error("Stripe capture does not match the seat payment binding")
  const platformFee = Number(pi.metadata.platformFee)
  const processingFee = charge.amount_captured - base
  if (
    !Number.isSafeInteger(platformFee) ||
    platformFee < 0 ||
    platformFee > base ||
    pi.metadata.processingFee !== String(processingFee) ||
    charge.application_fee_amount !== platformFee + processingFee
  )
    throw new Error("Seat captured fee allocation is unverified")
  return { charge, pi, destination, platformFee, processingFee, base }
}

function bindingArgs(binding: SeatPaymentBinding, charge: Stripe.Charge, destination: string) {
  return {
    bookingId: binding.booking._id,
    phase: binding.phase,
    paymentIntentId: stripeId(charge.payment_intent)!,
    chargeId: charge.id,
    destinationAccountId: destination,
    capturedAmountCents: charge.amount_captured,
    currency: charge.currency,
  }
}
function observation(refund: Stripe.Refund, charge: Stripe.Charge, destination: string) {
  const normalized = refundObservations([refund], charge)[0]
  if (!normalized) throw new Error("Provider refund observation is missing")
  return {
    ...normalized,
    paymentIntentId: stripeId(charge.payment_intent)!,
    destinationAccountId: destination,
  }
}

/** Always refresh provider state. Webhook arrival order is not financial truth. */
export async function syncSeatPaymentRefunds(
  ctx: ActionCtx,
  binding: SeatPaymentBinding,
  expectedChargeId?: string,
  requestedRefundId?: string
): Promise<void> {
  const stripe = seatRefundStripe()
  const captured = await readSeatCharge(stripe, binding, expectedChargeId)
  const refunds = await readRefunds(stripe, captured.charge.id)
  const intentId = captured.pi.id
  const rows: Doc<"seatRefundAttempts">[] = await ctx.runQuery(
    internal.seatRefunds.getByPaymentIntent,
    { paymentIntentId: intentId }
  )
  if (requestedRefundId && !refunds.some((r) => r.id === requestedRefundId))
    throw new Error("Event refund is not present on the verified seat charge")
  for (const listed of refunds) {
    let attempt = rows.find(
      (r) => r.refundId === listed.id || r._id === listed.metadata?.seatRefundAttemptId
    )
    if (attempt && (attempt.bookingId !== binding.booking._id || attempt.phase !== binding.phase))
      throw new Error("Refund metadata belongs to another seat attempt")
    if (!attempt) {
      // Adopt pre-existing/manual refunds under review before considering another POST.
      observation(listed, captured.charge, captured.destination)
      attempt = await ctx.runMutation(internal.seatRefunds.adoptRefund, {
        ...bindingArgs(binding, captured.charge, captured.destination),
        refundId: listed.id,
        amountCents: listed.amount,
        reason: "Provider refund discovered during authoritative reconciliation",
      })
    }
    if (!attempt) throw new Error("Seat refund attempt is missing")
    const version = await ctx.runMutation(internal.seatRefunds.beginSync, {
      attemptId: attempt._id,
    })
    const fresh = await stripe.refunds.retrieve(listed.id)
    await ctx.runMutation(internal.seatRefunds.observeRefund, {
      attemptId: attempt._id,
      expectedVersion: version.expectedVersion,
      observation: observation(fresh, captured.charge, captured.destination),
    })
  }
}
export const syncSeatRefunds = internalAction({
  args: {
    paymentIntentId: v.string(),
    expectedChargeId: v.optional(v.string()),
    requestedRefundId: v.optional(v.string()),
    eventLivemode: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ routed: boolean }> => {
    const binding = await ctx.runQuery(internal.seatRefundProvider.findPayment, {
      paymentIntentId: args.paymentIntentId,
    })
    if (!binding) return { routed: false }
    if (
      args.eventLivemode !== undefined &&
      args.eventLivemode !== (process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") === true)
    )
      throw new Error("Seat refund event mode mismatch")
    try {
      await syncSeatPaymentRefunds(ctx, binding, args.expectedChargeId, args.requestedRefundId)
    } catch {
      await ctx.runMutation(internal.seatRefunds.recordPreparationError, {
        bookingId: binding.booking._id,
        phase: binding.phase,
        paymentIntentId: args.paymentIntentId,
        message:
          "Provider refund reconciliation could not verify the seat capture; operator review required",
      })
      throw new Error("Seat refund reconciliation requires operator review")
    }
    return { routed: true }
  },
})

/** Submission only for a durable, bounded reservation; exceptions never imply reimbursement. */
export async function requestSeatPhaseRefund(
  ctx: ActionCtx,
  binding: SeatPaymentBinding,
  percentage: number,
  reason: string
) {
  const stripe = seatRefundStripe()
  const paymentIntentId =
    binding.phase === "deposit"
      ? binding.booking.stripeDepositPaymentIntentId
      : binding.booking.stripeBalancePaymentIntentId
  if (!paymentIntentId) return
  try {
    await syncSeatPaymentRefunds(ctx, binding)
    const capture = await readSeatCharge(stripe, binding)
    const target = Math.max(
      calculateRefundAmount(capture.charge.amount_captured, percentage),
      (binding.phase === "deposit"
        ? binding.booking.seatDepositRefundEntitlementCents
        : binding.booking.seatBalanceRefundEntitlementCents) ?? 0
    )
    if (!target) return
    const reservation = await ctx.runMutation(internal.seatRefunds.reserveRefund, {
      ...bindingArgs(binding, capture.charge, capture.destination),
      entitlementCents: target,
      reason,
    })
    if (!(reservation.shouldSubmit && reservation.attempt)) {
      if (reservation.attempt?.status === "requested" && !reservation.attempt.observation)
        await ctx.runMutation(internal.seatRefunds.markSubmissionError, {
          attemptId: reservation.attempt._id,
          message:
            "A prior reserved request has no provider observation; operator reconciliation is required before retry",
        })
      return
    }
    const attempt = reservation.attempt
    try {
      await stripe.refunds.create(
        {
          payment_intent: paymentIntentId,
          amount: attempt.requestedAmountCents,
          reverse_transfer: true,
          refund_application_fee: true,
          reason: "requested_by_customer",
          metadata: {
            bookingType: "seat_refund",
            seatRefundAttemptId: attempt._id,
            seatBookingId: binding.booking._id,
            phase: binding.phase,
          },
        },
        { idempotencyKey: attempt.idempotencyKey }
      )
      // GET reconciliation, not the create response, establishes refund truth.
      await syncSeatPaymentRefunds(ctx, binding)
      const recorded = await ctx.runQuery(internal.seatRefunds.getAttempt, {
        attemptId: attempt._id,
      })
      if (!recorded?.observation)
        await ctx.runMutation(internal.seatRefunds.markSubmissionError, {
          attemptId: attempt._id,
          message:
            "Provider accepted submission but no authoritative refund observation is available yet",
        })
    } catch {
      await ctx.runMutation(internal.seatRefunds.markSubmissionError, {
        attemptId: attempt._id,
        message:
          "Provider submission or response outcome is uncertain; reconcile the original attempt before retry",
      })
    }
  } catch {
    await ctx.runMutation(internal.seatRefunds.recordPreparationError, {
      bookingId: binding.booking._id,
      phase: binding.phase,
      paymentIntentId,
      message: "Refund capture or entitlement could not be verified before submission",
    })
  }
}

/** Compare actual host funds with an independent agreed-price allocation. */
export function verifySeatSettlementAllocation(
  evidence: SettlementEvidence,
  baseCents: number,
  platformFeeCents: number
) {
  if (!(evidence.bindingVerified && evidence.allocationVerifiable) || evidence.verificationError)
    return
  const successful = evidence.refunds
    .filter((r) => r.status === "succeeded")
    .reduce((n, r) => n + r.amount, 0)
  if (
    successful > evidence.capturedAmount ||
    evidence.capturedAmount <= 0 ||
    evidence.currentHostAllocation === null
  ) {
    evidence.allocationVerifiable = false
    evidence.verificationError = "Captured/refunded host allocation cannot be verified"
    return
  }
  evidence.expectedHostAllocation = Math.round(
    (baseCents - platformFeeCents) * (1 - successful / evidence.capturedAmount)
  )
  evidence.differenceCents = evidence.currentHostAllocation - evidence.expectedHostAllocation
  evidence.allocationVerifiable = evidence.refunds.every((r) =>
    ["succeeded", "failed", "canceled"].includes(r.status)
  )
}

export const refreshReview = action({
  args: {
    reviewId: v.id("seatSettlementReviews"),
    expectedRevision: v.number(),
    viewerId: v.string(),
  },
  handler: async (ctx, args): Promise<void> => {
    const operator = await ctx.runQuery(internal.seatRefunds.assertOperator, {
      viewerId: args.viewerId,
    })
    if (operator.subject !== args.viewerId)
      throwError(ErrorCode.FORBIDDEN, "Operator account changed")
    const current = await ctx.runQuery(internal.seatRefunds.loadReview, { reviewId: args.reviewId })
    if (!current || current.review.revision !== args.expectedRevision)
      throw new Error("Review changed; reload before refresh")
    await ctx.runMutation(internal.seatRefunds.beginReviewRefresh, {
      reviewId: args.reviewId,
      expectedRevision: args.expectedRevision,
      viewerId: args.viewerId,
    })
    const paymentIntentId = current.attempt?.paymentIntentId ?? current.review.paymentIntentId
    if (!paymentIntentId) throw new Error("Review has no verified payment reference")
    const binding = await ctx.runQuery(internal.seatRefundProvider.findPayment, { paymentIntentId })
    if (!binding) throw new Error("Seat payment is unavailable for review")
    await syncSeatPaymentRefunds(ctx, binding)
    const refreshed = await ctx.runQuery(internal.seatRefunds.loadReview, {
      reviewId: args.reviewId,
    })
    if (!refreshed) throw new Error("Seat review is unavailable")
    const stripe = seatRefundStripe()
    if (!refreshed.attempt) {
      const capture = await readSeatCharge(stripe, binding)
      const refunds = await readRefunds(stripe, capture.charge.id)
      for (const refund of refunds) observation(refund, capture.charge, capture.destination)
      await ctx.runQuery(internal.seatRefunds.assertOperator, { viewerId: args.viewerId })
      await ctx.runMutation(internal.seatRefunds.recordPreparationEvidence, {
        reviewId: args.reviewId,
        expectedRevision: refreshed.review.revision,
        evidence: {
          observedAt: Date.now(),
          chargeId: capture.charge.id,
          paymentIntentId,
          destinationAccountId: capture.destination,
          capturedAmountCents: capture.charge.amount_captured,
          currency: capture.charge.currency,
          refundIds: refunds.map((r) => r.id).sort(),
          bindingVerified: true,
        },
      })
      return
    }
    if (!refreshed.attempt.refundId)
      throw new Error("The original submission remains uncertain; keep held")
    const capture = await readSeatCharge(stripe, binding, refreshed.attempt.chargeId)
    const evidence = await readChargeSettlementEvidence(
      stripe,
      {
        _id: binding.booking._id,
        ownerId: binding.booking.hostUserId,
        currency: "usd",
        stripeAccountId: refreshed.attempt.destinationAccountId,
        stripeTransferId: stripeId(capture.charge.transfer),
        platformFee: capture.platformFee,
        processingFee: capture.processingFee,
        ownerAmount: capture.base - capture.platformFee,
      },
      capture.charge,
      { refundId: refreshed.attempt.refundId }
    )
    verifySeatSettlementAllocation(evidence, capture.base, capture.platformFee)
    await ctx.runQuery(internal.seatRefunds.assertOperator, { viewerId: args.viewerId })
    await ctx.runMutation(internal.seatRefunds.recordSettlementEvidence, {
      reviewId: args.reviewId,
      expectedRevision: refreshed.review.revision,
      expectedRefundVersion: refreshed.attempt.observationVersion,
      evidence,
    })
  },
})
