import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  query,
  internalQuery,
  internalMutation,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import { reserveAccountOperation, completeAccountOperation } from "./accountOperations"
import { liveReservation } from "./paidSeatInventory"
import { bounded, poolHolds, occupiesCapacity } from "./paidSeatInventoryRules"
import { requirePayableSeatAgreement } from "./paidSeatPaymentAuthorization"
import { checkoutExpiry, CREATE_RETRY_WINDOW_MS, evaluateCheckout } from "./paidSeatPaymentRules"
import { seatCheckoutObservation } from "./paidSeatPaymentValidators"
import {
  requireSeatAccountAvailable,
  requireSeatCapability,
  requireSeatOperator,
  requireSeatSeller,
} from "./seatAuthorization"
import { requireIdentity } from "./seatHelpers"
import { assertRecoveryPaymentAllowed } from "./payoutRecovery"
import { accountRevocation } from "./stripeRevocations"
import { buildDestinationChargeAmounts } from "./pricing"

const CUSTOMER_ID_RE = /^cus_[A-Za-z0-9]+$/
const INTENT_ID_RE = /^pi_[A-Za-z0-9]+$/

type Attempt = Doc<"paidSeatPaymentAttempts">
export const paymentOperationKey = (id: Id<"paidSeatPaymentAttempts">) => `paid-seat-full:${id}`
async function viewOffer(ctx: QueryCtx, offerId: Id<"paidSeatOffers">, driverOnly = false) {
  const actor = await requireIdentity(ctx)
  await requireSeatAccountAvailable(ctx, actor.subject)
  const offer = await ctx.db.get(offerId)
  if (!offer) throw new Error("Private seat offer unavailable")
  if (offer.driverId !== actor.subject) {
    if (driverOnly) throw new Error("Only this offer's driver may start or recover Checkout")
    if (offer.sellerId !== actor.subject)
      await requireSeatCapability(ctx, offer.teamId, actor.subject, "view")
  }
  return { offer, actor }
}
function latest(ctx: QueryCtx, offerId: Id<"paidSeatOffers">) {
  return ctx.db
    .query("paidSeatPaymentAttempts")
    .withIndex("by_offer", (q) => q.eq("offerId", offerId))
    .order("desc")
    .first()
}
async function eligible(ctx: QueryCtx, offerId: Id<"paidSeatOffers">, livemode: boolean) {
  const offer = await ctx.db.get(offerId)
  if (!offer?.currentVersionId) throw new Error("Current seat offer required")
  const version = await ctx.db.get(offer.currentVersionId)
  const h = await ctx.db
    .query("paidSeatHolds")
    .withIndex("by_offer_version", (q) =>
      q.eq("offerId", offerId).eq("offerVersionId", offer.currentVersionId!)
    )
    .unique()
  if (!(version && h)) throw new Error("Live approved seat hold required")
  await liveReservation(ctx, h._id, version._id)
  const agreement = await requirePayableSeatAgreement(ctx, {
    offerVersionId: version._id,
    holdId: h._id,
    driverId: offer.driverId,
    sellerId: offer.sellerId,
  })
  if (
    agreement.offerVersionId !== version._id ||
    agreement.holdId !== h._id ||
    agreement.driverId !== offer.driverId ||
    agreement.sellerId !== offer.sellerId ||
    agreement.livemode !== livemode ||
    agreement.expiresAt < h.expiresAt ||
    !agreement.agreementRef ||
    !agreement.evidenceVersion
  )
    throw new Error("Exact payable agreement binding required")
  if (process.env.PAID_SEAT_CHECKOUT_ENABLED !== "true")
    throw new Error("Seat Checkout release is unavailable")
  const seller = await requireSeatSeller(ctx, offer.teamId, offer.sellerId)
  await requireSeatAccountAvailable(ctx, offer.driverId)
  await assertRecoveryPaymentAllowed(ctx, offer.sellerId)
  if (await accountRevocation(ctx, version.stripeAccountId))
    throw new Error("Payout access was revoked")
  if (
    seller.association._id !== version.associationId ||
    seller.association.stripeAccountId !== version.stripeAccountId
  )
    throw new Error("Seat payment destination changed")
  const quote = version.quote
  if (
    seller.seller.platformFeeCapPercentage !== undefined &&
    (!Number.isFinite(seller.seller.platformFeeCapPercentage) ||
      quote.platformFeePercentage > seller.seller.platformFeeCapPercentage)
  )
    throw new Error("Seller fee cap changed; a fresh signed offer is required")
  const amounts = buildDestinationChargeAmounts({
    listingAmountCents: quote.priceCents,
    platformFeeCents: quote.platformFeeCents,
  })
  if (
    ![
      quote.priceCents,
      quote.platformFeeCents,
      quote.cardFeeCents,
      quote.totalCents,
      quote.sellerNetCents,
    ].every(Number.isSafeInteger) ||
    quote.priceCents < 100 ||
    quote.priceCents > 5_000_000 ||
    quote.platformFeeCents < 0 ||
    quote.platformFeeCents > quote.priceCents ||
    quote.currency !== "usd" ||
    quote.cardFeeSchedule !== "us-card-2.9pct-30c-gross-up-v1" ||
    quote.totalCents !== amounts.chargeAmountCents ||
    quote.cardFeeCents !== amounts.processingFeeCents ||
    quote.sellerNetCents !== amounts.ownerAmountCents
  )
    throw new Error("Signed seat quote is inconsistent")
  return { offer, version, hold: h, agreement }
}
async function sameEligibility(ctx: QueryCtx, a: Attempt) {
  const e = await eligible(ctx, a.offerId, a.livemode)
  if (
    e.hold._id !== a.holdId ||
    e.version._id !== a.offerVersionId ||
    e.hold.paymentAttemptId !== a._id ||
    e.hold.expiresAt !== a.holdExpiresAt ||
    e.agreement.agreementRef !== a.agreementRef ||
    e.agreement.evidenceVersion !== a.agreementEvidenceVersion ||
    e.version.stripeAccountId !== a.destination ||
    JSON.stringify(e.version.quote) !== JSON.stringify(a.quote)
  )
    throw new Error("Payment attempt context changed")
  return e
}
async function audit(ctx: MutationCtx, a: Attempt, action: string) {
  await ctx.db.insert("auditLogs", {
    entityType: "seat_booking",
    entityId: a.offerId,
    action,
    userId: "system",
    metadata: { attemptId: a._id, offerVersionId: a.offerVersionId },
    timestamp: Date.now(),
  })
}
export async function holdPaymentReview(ctx: MutationCtx, a: Attempt, reason: string) {
  const old = await ctx.db
    .query("paidSeatPaymentReviews")
    .withIndex("by_attempt", (q) => q.eq("attemptId", a._id))
    .first()
  if (!old)
    await ctx.db.insert("paidSeatPaymentReviews", {
      attemptId: a._id,
      offerId: a.offerId,
      holdId: a.holdId,
      driverId: a.driverId,
      sellerId: a.sellerId,
      paymentIntentId: a.intentId,
      reason,
      status: "held",
      createdAt: Date.now(),
    })
  await ctx.db.patch(a._id, { status: "review", reason, updatedAt: Date.now() })
  const h = await ctx.db.get(a.holdId)
  if (h?.status === "confirmed" || (h?.status === "held" && Date.now() < h.expiresAt))
    await ctx.db.patch(h._id, { status: "review", reason, updatedAt: Date.now() })
  const purchase = await ctx.db
    .query("paidSeatPurchases")
    .withIndex("by_attempt", (q) => q.eq("attemptId", a._id))
    .unique()
  if (purchase) await ctx.db.patch(purchase._id, { status: "review", updatedAt: Date.now() })
  // An uncertain provider operation stays durable; no automatic hold release.
  await reserveAccountOperation(ctx, paymentOperationKey(a._id), [a.driverId, a.sellerId], true)
  if (!old) await audit(ctx, a, "paid_seat_payment_review")
}
export const status = query({
  args: { offerId: v.id("paidSeatOffers") },
  handler: async (ctx, { offerId }) => {
    const { offer, actor } = await viewOffer(ctx, offerId)
    const version = offer.currentVersionId ? await ctx.db.get(offer.currentVersionId) : null
    const a = await latest(ctx, offerId)
    let canStart = false
    let message =
      "Both signatures and a payable agreement must be verified before Checkout is available."
    try {
      await eligible(ctx, offerId, a?.livemode ?? false)
      canStart =
        actor.subject === offer.driverId &&
        (!a || ["open", "creating", "expired"].includes(a.status))
      message = "Review the full USD total before opening secure Checkout."
    } catch {
      /* Missing prerequisites never become client capabilities. */
    }
    const messages = {
      creating:
        "Checkout creation is unresolved. Recover this same attempt; do not start another charge.",
      open: "An existing Checkout session is available. Recover it instead of creating a second attempt.",
      processing: "Stripe is processing this attempt. No replacement or confirmed seat yet.",
      expired:
        "The provider proved this attempt cannot charge. A new attempt still requires the original live signed offer.",
      paid: "Full payment and capacity were verified. Your seat purchase is confirmed.",
      review:
        "Payment requires operator review. Do not pay again; no automatic refund or payout release is implied.",
    }
    const quote = a?.quote ?? version?.quote
    return {
      quote: quote
        ? {
            priceCents: quote.priceCents,
            cardFeeCents: quote.cardFeeCents,
            totalCents: quote.totalCents,
          }
        : null,
      status: a?.status ?? (canStart ? ("ready" as const) : ("requires_agreement" as const)),
      message: a ? messages[a.status] : message,
      canStart,
      canRecover:
        actor.subject === offer.driverId &&
        !!a &&
        !["paid", "review", "expired"].includes(a.status),
      attemptId: a?._id ?? null,
      expiresAt: a?.expiresAt ?? null,
    }
  },
})
export const prepare = internalMutation({
  args: { offerId: v.id("paidSeatOffers"), expectedRevision: v.number(), livemode: v.boolean() },
  handler: async (ctx, args) => {
    const { offer } = await viewOffer(ctx, args.offerId, true)
    if (offer.revision !== args.expectedRevision)
      throw new Error("Offer changed; refresh before Checkout")
    const prior = await latest(ctx, offer._id)
    if (prior && prior.status !== "expired") return prior._id
    const e = await eligible(ctx, offer._id, args.livemode)
    if (
      await ctx.db
        .query("paidSeatPurchases")
        .withIndex("by_offer", (q) => q.eq("offerId", offer._id))
        .first()
    )
      throw new Error("This offer already has a purchase")
    const now = Date.now()
    const id = await ctx.db.insert("paidSeatPaymentAttempts", {
      offerId: offer._id,
      offerVersionId: e.version._id,
      holdId: e.hold._id,
      teamId: offer.teamId,
      driverId: offer.driverId,
      sellerId: offer.sellerId,
      destination: e.version.stripeAccountId,
      agreementRef: e.agreement.agreementRef,
      agreementEvidenceVersion: e.agreement.evidenceVersion,
      quote: e.version.quote,
      title: "Race seat — full payment",
      livemode: args.livemode,
      status: "creating",
      expiresAt: checkoutExpiry(e.hold.expiresAt),
      holdExpiresAt: e.hold.expiresAt,
      creationRetryUntil: now + CREATE_RETRY_WINDOW_MS,
      observationVersion: 0,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.patch(e.hold._id, { paymentAttemptId: id })
    await reserveAccountOperation(ctx, paymentOperationKey(id), [offer.driverId, offer.sellerId])
    await audit(ctx, (await ctx.db.get(id))!, "paid_seat_payment_attempt_reserved")
    return id
  },
})
export const load = internalQuery({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: (ctx, a) => ctx.db.get(a.attemptId),
})
export const forDriver = internalQuery({
  args: { offerId: v.id("paidSeatOffers"), attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, a) => {
    await viewOffer(ctx, a.offerId, true)
    const row = await ctx.db.get(a.attemptId)
    if (!row || row.offerId !== a.offerId) throw new Error("Payment attempt unavailable")
    return row
  },
})
export const checkDispatch = internalQuery({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, { attemptId }) => {
    const a = await ctx.db.get(attemptId)
    if (!(a && ["creating", "open"].includes(a.status)))
      throw new Error("Payment attempt is not payable")
    await viewOffer(ctx, a.offerId, true)
    await sameEligibility(ctx, a)
    if (Date.now() >= a.expiresAt || (!a.sessionId && Date.now() >= a.creationRetryUntil))
      throw new Error("Attempt retry window ended; operator review required")
    return a
  },
})
export const assertProviderContext = internalQuery({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, { attemptId }) => {
    const a = await ctx.db.get(attemptId)
    if (!a) throw new Error("Payment attempt unavailable")
    await sameEligibility(ctx, a)
    return true
  },
})
export const dispatch = internalMutation({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, { attemptId }) => {
    const a = await ctx.db.get(attemptId)
    if (
      !a ||
      a.status !== "creating" ||
      !a.customerId ||
      a.sessionId ||
      Date.now() >= a.creationRetryUntil ||
      a.expiresAt - Date.now() < 31 * 60 * 1000
    )
      throw new Error("Checkout dispatch is not safe; recover this attempt")
    await sameEligibility(ctx, a)
    if (!a.dispatchedAt) await ctx.db.patch(a._id, { dispatchedAt: Date.now() })
  },
})
export const abortUndispatched = internalMutation({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, { attemptId }) => {
    const a = await ctx.db.get(attemptId)
    if (!a || a.status !== "creating" || a.dispatchedAt || a.sessionId || a.intentId) return
    await ctx.db.patch(a._id, {
      status: "expired",
      reason: "No Checkout request was dispatched",
      updatedAt: Date.now(),
    })
    await completeAccountOperation(ctx, paymentOperationKey(a._id))
  },
})
export const bindCustomer = internalMutation({
  args: {
    attemptId: v.id("paidSeatPaymentAttempts"),
    customerId: v.string(),
    returnOrigin: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.attemptId)
    if (!row || row.status !== "creating") throw new Error("Attempt changed")
    await sameEligibility(ctx, row)
    if (!CUSTOMER_ID_RE.test(a.customerId) || (row.customerId && row.customerId !== a.customerId))
      throw new Error("Billing customer changed")
    if (a.returnOrigin) {
      const url = new URL(a.returnOrigin)
      if (
        url.protocol !== "https:" ||
        url.origin !== a.returnOrigin ||
        url.username ||
        url.password ||
        (row.returnOrigin && row.returnOrigin !== a.returnOrigin)
      )
        throw new Error("Checkout return origin changed")
    }
    await ctx.db.patch(row._id, {
      customerId: a.customerId,
      ...(a.returnOrigin ? { returnOrigin: a.returnOrigin } : {}),
    })
  },
})
export const beginObservation = internalMutation({
  args: { attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (ctx, { attemptId }) => {
    const a = await ctx.db.get(attemptId)
    if (!a) throw new Error("Payment attempt unavailable")
    const revision = a.observationVersion + 1
    await ctx.db.patch(a._id, { observationVersion: revision })
    return { attempt: a, revision }
  },
})
export const markReview = internalMutation({
  args: {
    attemptId: v.id("paidSeatPaymentAttempts"),
    reason: v.string(),
    expectedStatus: v.optional(v.string()),
    expectedObservationVersion: v.optional(v.number()),
  },
  handler: async (ctx, { attemptId, reason, expectedStatus, expectedObservationVersion }) => {
    const a = await ctx.db.get(attemptId)
    if (
      a &&
      ((expectedStatus !== undefined && a.status !== expectedStatus) ||
        (expectedObservationVersion !== undefined &&
          a.observationVersion !== expectedObservationVersion))
    )
      return
    if (a) await holdPaymentReview(ctx, a, reason.slice(0, 1000))
  },
})
export const observe = internalMutation({
  args: {
    attemptId: v.id("paidSeatPaymentAttempts"),
    revision: v.number(),
    observation: seatCheckoutObservation,
    providerEligible: v.boolean(),
  },
  handler: async (ctx, { attemptId, revision, observation: o, providerEligible }) => {
    const a = await ctx.db.get(attemptId)
    if (!a || a.observationVersion !== revision) return { applied: false }
    // Review is sticky; no callback or successful retry can release it.
    if (a.status === "review") {
      const r = await ctx.db
        .query("paidSeatPaymentReviews")
        .withIndex("by_attempt", (q) => q.eq("attemptId", a._id))
        .first()
      if (r && o.intent && INTENT_ID_RE.test(o.intent.id) && !r.paymentIntentId)
        await ctx.db.patch(r._id, {
          paymentIntentId: o.intent.id,
          amountCents: o.intent.receivedCents,
          currency: o.intent.currency,
        })
      return { applied: true }
    }
    const result = evaluateCheckout(a, o)
    if (result.status === "review") {
      await holdPaymentReview(ctx, { ...a, intentId: o.intent?.id ?? a.intentId }, result.reason)
      return { applied: true }
    }
    if (a.status === "paid") {
      if (result.status !== "paid")
        await holdPaymentReview(ctx, a, "A confirmed payment has conflicting provider evidence")
      return { applied: true }
    }
    if (a.status === "expired" && result.status !== "expired" && result.status !== "paid") {
      await holdPaymentReview(ctx, a, "A terminal attempt changed unexpectedly")
      return { applied: true }
    }
    const h = await ctx.db.get(a.holdId)
    if (result.status === "paid") {
      try {
        if (!providerEligible) throw new Error("Provider destination no longer eligible")
        await sameEligibility(ctx, a)
        if (a.status === "expired") throw new Error("A retired attempt captured payment")
        const pool = h ? await ctx.db.get(h.poolId) : null
        if (
          !pool ||
          (await poolHolds(ctx, pool._id)).filter((r) => occupiesCapacity(r)).length > pool.capacity
        )
          throw new Error("Seat capacity is inconsistent")
        if (
          await ctx.db
            .query("paidSeatPurchases")
            .withIndex("by_offer", (q) => q.eq("offerId", a.offerId))
            .first()
        )
          throw new Error("A purchase already exists for this offer")
        if (
          await ctx.db
            .query("paidSeatPurchases")
            .withIndex("by_intent", (q) => q.eq("intentId", o.intent!.id))
            .first()
        )
          throw new Error("This payment already belongs to a purchase")
      } catch {
        // A canonically bound capture still needs a durable original reference
        // when signatures/capacity became invalid. It is refundable under review,
        // never a confirmed seat and never inferred from mutable metadata alone.
        await ctx.db.patch(a._id, {
          sessionId: o.sessionId,
          intentId: o.intent!.id,
          lastObservedAt: Date.now(),
          updatedAt: Date.now(),
        })
        await holdPaymentReview(
          ctx,
          { ...a, intentId: o.intent?.id },
          "Captured payment has stale signatures, authority, payout eligibility or capacity; operator refund/review required"
        )
        return { applied: true }
      }
      const pi = o.intent!,
        c = pi.charge!
      const purchaseId = await ctx.db.insert("paidSeatPurchases", {
        attemptId: a._id,
        offerId: a.offerId,
        offerVersionId: a.offerVersionId,
        holdId: a.holdId,
        teamId: a.teamId,
        driverId: a.driverId,
        sellerId: a.sellerId,
        destination: a.destination,
        agreementRef: a.agreementRef,
        agreementEvidenceVersion: a.agreementEvidenceVersion,
        quote: a.quote,
        livemode: a.livemode,
        sessionId: o.sessionId,
        intentId: pi.id,
        chargeId: c.id,
        chargeCreatedAt: c.chargeCreatedAt,
        captureObservedAt: Date.now(),
        status: "confirmed",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      await ctx.db.patch(a.holdId, { status: "confirmed", purchaseId, updatedAt: Date.now() })
      await audit(ctx, a, "paid_seat_full_payment_confirmed")
      await ctx.scheduler.runAfter(0, internal.notifications.createNotification, {
        userId: a.driverId,
        type: "seat_approved",
        title: "Seat purchase confirmed",
        message: "Your seat purchase was verified. Review your private booking workspace.",
        link: "/motorsports/bookings",
        metadata: { offerId: a.offerId },
      })
    }
    await ctx.db.patch(a._id, {
      status: result.status,
      reason: result.reason,
      sessionId: o.sessionId,
      intentId: o.intent?.id ?? a.intentId,
      lastObservedAt: Date.now(),
      updatedAt: Date.now(),
    })
    if (result.status === "paid" || result.status === "expired")
      await completeAccountOperation(ctx, paymentOperationKey(a._id))
    return { applied: true }
  },
})
export const find = internalQuery({
  args: {
    sessionId: v.optional(v.string()),
    intentId: v.optional(v.string()),
    metadataAttemptId: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const bySession = a.sessionId
      ? await ctx.db
          .query("paidSeatPaymentAttempts")
          .withIndex("by_session", (q) => q.eq("sessionId", a.sessionId))
          .unique()
      : null
    const byIntent = a.intentId
      ? await ctx.db
          .query("paidSeatPaymentAttempts")
          .withIndex("by_intent", (q) => q.eq("intentId", a.intentId))
          .unique()
      : null
    const id = a.metadataAttemptId
      ? ctx.db.normalizeId("paidSeatPaymentAttempts", a.metadataAttemptId)
      : null
    const byMetadata = id ? await ctx.db.get(id) : null
    const rows = [bySession, byIntent, byMetadata].filter((r): r is Attempt => !!r)
    // Existing provider-ID bindings outrank mutable metadata. The full evidence
    // validator then records a mismatch as review instead of trusting the new tag.
    return rows[0] ?? null
  },
})
export const recordUnmatched = internalMutation({
  args: {
    paymentIntentId: v.string(),
    eventId: v.string(),
    amountCents: v.number(),
    currency: v.string(),
  },
  handler: async (ctx, a) => {
    if (
      !(INTENT_ID_RE.test(a.paymentIntentId) && Number.isSafeInteger(a.amountCents)) ||
      a.amountCents <= 0
    )
      throw new Error("Invalid unmatched payment")
    const old = await ctx.db
      .query("paidSeatPaymentReviews")
      .withIndex("by_intent", (q) => q.eq("paymentIntentId", a.paymentIntentId))
      .first()
    if (!old)
      await ctx.db.insert("paidSeatPaymentReviews", {
        ...a,
        reason: "Unmatched full-seat payment; operator reconciliation required",
        status: "held",
        createdAt: Date.now(),
      })
  },
})
export const reviewQueue = query({
  args: {},
  handler: async (ctx) => {
    await requireSeatOperator(ctx)
    return bounded(await ctx.db.query("paidSeatPaymentReviews").take(201))
  },
})
export const unresolved = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows: Attempt[] = []
    for (const status of ["creating", "open", "processing"] as const)
      rows.push(
        ...(await ctx.db
          .query("paidSeatPaymentAttempts")
          .withIndex("by_status_updated", (q) => q.eq("status", status))
          .take(20))
      )
    return rows
  },
})
