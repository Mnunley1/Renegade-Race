import { v } from "convex/values"
import {
  query,
  mutation,
  internalQuery,
  internalMutation,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import {
  requireSeatOperator,
  requireSeatAccountAvailable,
  requireSeatCapability,
  isSeatCapability,
} from "./seatAuthorization"
import { requireIdentity } from "./seatHelpers"
import { reserveAccountOperation } from "./accountOperations"
import { refundObservation, settlementEvidence } from "./rentalSettlementValidators"
import { fullCaptureProof } from "./paidSeatFullRefundValidators"
import { calculateRefundAmount } from "./pricing"

type Plan = Doc<"paidSeatFullRefundPlans">
const DAY = 86400000
export function cancellationPercentage(
  kind: "driver" | "team" | "event" | "invalid_capture",
  checkInAt: number,
  now = Date.now()
) {
  if (!(Number.isFinite(checkInAt) && Number.isFinite(now)))
    throw new Error("Reliable check-in required")
  if (kind === "invalid_capture") return 100
  if (kind !== "driver") {
    if (now >= checkInAt) throw new Error("Event underway; operator dispute review required")
    return 100
  }
  return checkInAt - now >= 14 * DAY ? 100 : checkInAt - now >= 7 * DAY ? 50 : 0
}
function text(value: string) {
  if (!value.trim() || value.length > 2000)
    throw new Error("Evidence/reason text required, maximum 2000 characters")
}
function cents(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid cents")
}
const operationKey = (id: Id<"paidSeatFullRefundPlans">) => `paid-seat-full-refund:${id}`
function same(a: unknown, b: unknown): boolean {
  const norm = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(norm)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.entries(x)
              .filter(([, v]) => v !== undefined)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => [k, norm(v)])
          )
        : x
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}
async function audit(
  ctx: MutationCtx,
  plan: Plan,
  action: string,
  { actor, metadata = {} }: { actor: string; metadata?: Record<string, unknown> }
) {
  await ctx.db.insert("auditLogs", {
    entityType: "seat_booking",
    entityId: plan.offerId,
    userId: actor,
    action,
    metadata: { planId: plan._id, paymentAttemptId: plan.paymentAttemptId, ...metadata },
    timestamp: Date.now(),
  })
}
function reviewFor(ctx: QueryCtx, planId: Id<"paidSeatFullRefundPlans">) {
  return ctx.db
    .query("paidSeatFullRefundReviews")
    .withIndex("by_plan", (q) => q.eq("planId", planId))
    .unique()
}
async function attempts(ctx: QueryCtx, planId: Id<"paidSeatFullRefundPlans">) {
  const rows = await ctx.db
    .query("paidSeatFullRefundAttempts")
    .withIndex("by_plan", (q) => q.eq("planId", planId))
    .take(201)
  if (rows.length > 200) throw new Error("Refund safety limit exceeded")
  return rows
}
async function operator(ctx: QueryCtx, viewerId: string) {
  const actor = await requireSeatOperator(ctx)
  if (actor.subject !== viewerId) throw new Error("Operator account changed")
  return actor
}
async function invalidate(ctx: MutationCtx, plan: Plan, reason: string) {
  const r = await reviewFor(ctx, plan._id)
  if (!r) throw new Error("Refund review missing")
  await ctx.db.patch(r._id, {
    status: "held",
    reason,
    evidence: undefined,
    evidenceVersion: undefined,
    resolvedAt: undefined,
    resolvedBy: undefined,
    revision: r.revision + 1,
    updatedAt: Date.now(),
  })
  await reserveAccountOperation(ctx, operationKey(plan._id), [plan.driverId, plan.sellerId], true)
}
export async function planFullRefund(
  ctx: MutationCtx,
  paymentAttemptId: Id<"paidSeatPaymentAttempts">,
  {
    kind,
    reason,
    actorId,
    purchaseId,
  }: {
    kind: "driver" | "team" | "event" | "invalid_capture"
    reason: string
    actorId: string
    purchaseId?: Id<"paidSeatPurchases">
  }
) {
  text(reason)
  const previous = await ctx.db
    .query("paidSeatFullRefundPlans")
    .withIndex("by_payment_attempt", (q) => q.eq("paymentAttemptId", paymentAttemptId))
    .unique()
  // The original cancellation determines a single immutable cumulative entitlement.
  if (previous) return previous._id
  const a = await ctx.db.get(paymentAttemptId),
    purchase = purchaseId ? await ctx.db.get(purchaseId) : null
  if (!(a?.sessionId && a.intentId && a.customerId))
    throw new Error("Bound original full-payment capture required")
  if (
    purchase &&
    (purchase.attemptId !== a._id ||
      purchase.offerVersionId !== a.offerVersionId ||
      purchase.intentId !== a.intentId ||
      purchase.sessionId !== a.sessionId)
  )
    throw new Error("Purchase binding changed")
  const actualPurchase = await ctx.db
    .query("paidSeatPurchases")
    .withIndex("by_attempt", (q) => q.eq("attemptId", paymentAttemptId))
    .unique()
  if ((!purchase && actualPurchase) || (purchase && actualPurchase?._id !== purchase._id))
    throw new Error("An existing purchase must use its original cancellation policy")
  if (!purchase && kind !== "invalid_capture") throw new Error("Confirmed purchase required")
  if (!purchase && a.status !== "review") throw new Error("Known capture review required")
  const version = await ctx.db.get(a.offerVersionId)
  if (!version) throw new Error("Original offer version missing")
  const listingVersion = await ctx.db.get(version.listingVersionId)
  if (!listingVersion) throw new Error("Original listing snapshot missing")
  if (kind !== "invalid_capture" && Date.now() >= listingVersion.context.checkInAt)
    throw new Error("Seat underway or delivered; operator dispute review required")
  const percentage = cancellationPercentage(kind, listingVersion.context.checkInAt)
  const entitlementCents = calculateRefundAmount(a.quote.totalCents, percentage)
  const id = await ctx.db.insert("paidSeatFullRefundPlans", {
    paymentAttemptId: a._id,
    purchaseId: purchase?._id,
    offerId: a.offerId,
    offerVersionId: a.offerVersionId,
    holdId: a.holdId,
    teamId: a.teamId,
    driverId: a.driverId,
    sellerId: a.sellerId,
    kind,
    reason,
    actorId,
    percentage,
    entitlementCents,
    capturedAmountCents: a.quote.totalCents,
    cancelledAt: Date.now(),
    checkInAt: listingVersion.context.checkInAt,
    syncVersion: 0,
    observationVersion: -1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })
  await ctx.db.insert("paidSeatFullRefundReviews", {
    planId: id,
    paymentAttemptId: a._id,
    offerId: a.offerId,
    teamId: a.teamId,
    driverId: a.driverId,
    sellerId: a.sellerId,
    reason: "Refund plan requires verified capture and settlement",
    status: "held",
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })
  await ctx.db.patch(a._id, {
    status: "review",
    reason: "Cancellation/refund review",
    updatedAt: Date.now(),
  })
  const h = await ctx.db.get(a.holdId)
  if (h && ["held", "confirmed", "review"].includes(h.status))
    await ctx.db.patch(h._id, {
      status: "review",
      reason: "Canceled purchase; financial review remains held",
      updatedAt: Date.now(),
    })
  if (purchase) await ctx.db.patch(purchase._id, { status: "review", updatedAt: Date.now() })
  const plan = (await ctx.db.get(id))!
  await reserveAccountOperation(ctx, operationKey(id), [a.driverId, a.sellerId], true)
  await audit(ctx, plan, "paid_seat_full_refund_planned", {
    actor: actorId,
    metadata: {
      kind,
      percentage,
      entitlementCents,
      reason,
    },
  })
  return id
}
export const cancelPurchase = mutation({
  args: {
    purchaseId: v.id("paidSeatPurchases"),
    kind: v.union(v.literal("driver"), v.literal("team")),
    reason: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await requireIdentity(ctx)
    await requireSeatAccountAvailable(ctx, actor.subject)
    const p = await ctx.db.get(a.purchaseId)
    if (!p) throw new Error("Purchase unavailable")
    const existing = await ctx.db
      .query("paidSeatFullRefundPlans")
      .withIndex("by_payment_attempt", (q) => q.eq("paymentAttemptId", p.attemptId))
      .unique()
    if (p.status !== "confirmed" && !existing)
      throw new Error("Purchase is under financial review; operator resolution required")
    if (a.kind === "driver") {
      if (p.driverId !== actor.subject)
        throw new Error("Only this driver can request driver cancellation")
    } else await requireSeatCapability(ctx, p.teamId, actor.subject, "manage")
    return planFullRefund(ctx, p.attemptId, {
      kind: a.kind,
      reason: a.reason,
      actorId: actor.subject,
      purchaseId: p._id,
    })
  },
})
export const prepareInvalidCapture = mutation({
  args: {
    viewerId: v.string(),
    paymentReviewId: v.id("paidSeatPaymentReviews"),
    reason: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await operator(ctx, a.viewerId),
      r = await ctx.db.get(a.paymentReviewId)
    if (!r?.attemptId) throw new Error("Unknown capture cannot be automatically refunded")
    const payment = await ctx.db.get(r.attemptId)
    if (!(payment && r.paymentIntentId) || payment.intentId !== r.paymentIntentId)
      throw new Error("Review does not prove original capture binding")
    return planFullRefund(ctx, payment._id, {
      kind: "invalid_capture",
      reason: a.reason,
      actorId: actor.subject,
    })
  },
})
export const assertOperator = internalQuery({
  args: { viewerId: v.string() },
  handler: async (ctx, a) => ({ subject: (await operator(ctx, a.viewerId)).subject }),
})
export const load = internalQuery({
  args: { planId: v.id("paidSeatFullRefundPlans") },
  handler: async (ctx, a) => {
    const plan = await ctx.db.get(a.planId)
    if (!plan) return null
    return {
      plan,
      paymentAttempt: await ctx.db.get(plan.paymentAttemptId),
      purchase: plan.purchaseId ? await ctx.db.get(plan.purchaseId) : null,
      review: await reviewFor(ctx, plan._id),
      refunds: await attempts(ctx, plan._id),
    }
  },
})
export const loadReview = internalQuery({
  args: { reviewId: v.id("paidSeatFullRefundReviews") },
  handler: async (ctx, a) => {
    const review = await ctx.db.get(a.reviewId)
    return review ? { review, plan: await ctx.db.get(review.planId) } : null
  },
})
export const find = internalQuery({
  args: { paymentIntentId: v.string() },
  handler: async (ctx, a) => {
    const payment = await ctx.db
      .query("paidSeatPaymentAttempts")
      .withIndex("by_intent", (q) => q.eq("intentId", a.paymentIntentId))
      .unique()
    if (!payment) return null
    const plan = await ctx.db
      .query("paidSeatFullRefundPlans")
      .withIndex("by_payment_attempt", (q) => q.eq("paymentAttemptId", payment._id))
      .unique()
    return { paymentAttempt: payment, plan }
  },
})
export const beginSync = internalMutation({
  args: { planId: v.id("paidSeatFullRefundPlans") },
  handler: async (ctx, a) => {
    const p = await ctx.db.get(a.planId)
    if (!p) throw new Error("Plan unavailable")
    const version = p.syncVersion + 1
    await ctx.db.patch(p._id, { syncVersion: version, updatedAt: Date.now() })
    await invalidate(ctx, p, "Provider refresh in progress; prior closing evidence invalidated")
    return version
  },
})
export const beginReviewRefresh = internalMutation({
  args: {
    reviewId: v.id("paidSeatFullRefundReviews"),
    viewerId: v.string(),
    expectedRevision: v.number(),
  },
  handler: async (ctx, a) => {
    await operator(ctx, a.viewerId)
    const r = await ctx.db.get(a.reviewId)
    if (!r || r.revision !== a.expectedRevision) throw new Error("Review changed; reload")
    const p = await ctx.db.get(r.planId)
    if (!p) throw new Error("Plan unavailable")
    const version = p.syncVersion + 1
    await ctx.db.patch(p._id, { syncVersion: version, updatedAt: Date.now() })
    await invalidate(ctx, p, "Provider refresh in progress; prior closing evidence invalidated")
    return { planId: p._id, version }
  },
})
export const observe = internalMutation({
  args: {
    planId: v.id("paidSeatFullRefundPlans"),
    version: v.number(),
    capture: fullCaptureProof,
    refunds: v.array(refundObservation),
  },
  handler: async (ctx, a) => {
    const p = await ctx.db.get(a.planId)
    if (!p || p.syncVersion !== a.version || p.observationVersion === a.version) return false
    const payment = await ctx.db.get(p.paymentAttemptId),
      proof = a.capture
    if (
      !payment ||
      proof.paymentAttemptId !== payment._id ||
      proof.sessionId !== payment.sessionId ||
      proof.paymentIntentId !== payment.intentId ||
      proof.customerId !== payment.customerId ||
      proof.destinationAccountId !== payment.destination ||
      proof.capturedAmountCents !== p.capturedAmountCents ||
      proof.livemode !== payment.livemode ||
      proof.currency !== "usd" ||
      (p.capture && !same(p.capture, proof))
    )
      throw new Error("Original capture binding mismatch")
    const old = await attempts(ctx, p._id),
      seen = new Set<string>()
    for (const o of a.refunds) {
      cents(o.amount)
      if (
        o.amount <= 0 ||
        o.currency !== "usd" ||
        o.chargeId !== proof.chargeId ||
        o.paymentIntentId !== proof.paymentIntentId ||
        seen.has(o.refundId)
      )
        throw new Error("Refund binding mismatch")
      seen.add(o.refundId)
    }
    if (old.some((r) => r.refundId && !seen.has(r.refundId)))
      throw new Error("Previously observed refund missing from provider snapshot")
    let total = 0
    for (const o of a.refunds) {
      if (!["failed", "canceled"].includes(o.status)) total += o.amount
      const row = old.find((r) => r.refundId === o.refundId)
      const status = ["pending", "succeeded", "failed", "canceled"].includes(o.status)
        ? (o.status as "pending" | "succeeded" | "failed" | "canceled")
        : "review"
      if (row?.status === "succeeded" && !["succeeded", "failed", "canceled"].includes(status))
        throw new Error("Settled refund cannot regress to a nonterminal state")
      if (row && row.requestedAmountCents !== o.amount) throw new Error("Refund amount changed")
      if (row)
        await ctx.db.patch(row._id, {
          observation: o,
          status,
          settledAmountCents: status === "succeeded" ? o.amount : 0,
          updatedAt: Date.now(),
        })
      else
        await ctx.db.insert("paidSeatFullRefundAttempts", {
          planId: p._id,
          paymentAttemptId: p.paymentAttemptId,
          requestedAmountCents: o.amount,
          settledAmountCents: status === "succeeded" ? o.amount : 0,
          status,
          source: "external",
          idempotencyKey: `external:${o.refundId}`,
          refundId: o.refundId,
          observation: o,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })
    }
    if (total > p.capturedAmountCents) throw new Error("Refunds exceed original capture")
    await ctx.db.patch(p._id, {
      capture: proof,
      observationVersion: a.version,
      updatedAt: Date.now(),
    })
    const rows = await attempts(ctx, p._id)
    await invalidate(
      ctx,
      p,
      rows.some((r) => ["failed", "canceled", "review"].includes(r.status))
        ? "Refund failed or uncertain; settlement requires operator review"
        : rows.some((r) => r.source === "external")
          ? "External refund discovered; operator settlement verification required"
          : "Customer refund state refreshed; settlement remains under review"
    )
    return true
  },
})
export const bindRefund = internalMutation({
  args: { attemptId: v.id("paidSeatFullRefundAttempts"), refundId: v.string() },
  handler: async (ctx, a) => {
    const r = await ctx.db.get(a.attemptId)
    if (!r || (r.refundId && r.refundId !== a.refundId)) throw new Error("Refund identity mismatch")
    const other = await ctx.db
      .query("paidSeatFullRefundAttempts")
      .withIndex("by_refund", (q) => q.eq("refundId", a.refundId))
      .unique()
    if (other && other._id !== r._id) throw new Error("Refund already bound")
    await ctx.db.patch(r._id, { refundId: a.refundId, updatedAt: Date.now() })
  },
})
export const reserve = internalMutation({
  args: { planId: v.id("paidSeatFullRefundPlans"), viewerId: v.string() },
  handler: async (ctx, a) => {
    const actor = await operator(ctx, a.viewerId),
      p = await ctx.db.get(a.planId)
    if (!p?.capture || p.syncVersion !== p.observationVersion)
      throw new Error("Fresh original capture/refund snapshot required")
    const rows = await attempts(ctx, p._id),
      r = await reviewFor(ctx, p._id)
    if (rows.some((x) => ["requested", "pending", "review"].includes(x.status)))
      throw new Error("Prior refund remains unresolved; no replacement permitted")
    if (
      rows.some((x) => ["failed", "canceled"].includes(x.status)) &&
      !(
        r?.evidence?.bindingVerified &&
        r.evidence.allocationVerifiable &&
        !r.evidence.verificationError &&
        r.evidence.differenceCents === 0 &&
        Number.isFinite(r.evidence.observedAt) &&
        r.evidence.observedAt <= Date.now() &&
        Date.now() - r.evidence.observedAt <= 60000 &&
        r.evidenceVersion === p.observationVersion
      )
    )
      throw new Error(
        "Failed refund requires fresh verified balanced allocation evidence before retry"
      )
    const settled = rows.reduce((sum, x) => sum + x.settledAmountCents, 0),
      amount = p.entitlementCents - settled
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount + settled > p.capturedAmountCents)
      throw new Error("No unreserved refund entitlement")
    const id = await ctx.db.insert("paidSeatFullRefundAttempts", {
      planId: p._id,
      paymentAttemptId: p.paymentAttemptId,
      requestedAmountCents: amount,
      settledAmountCents: 0,
      status: "requested",
      source: "application",
      idempotencyKey: "reserved",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    await ctx.db.patch(id, { idempotencyKey: `paid-seat-full-refund-v1:${id}` })
    await invalidate(ctx, p, "Refund reserved; submission has not established reimbursement")
    await audit(ctx, p, "paid_seat_full_refund_reserved", {
      actor: actor.subject,
      metadata: {
        refundAttemptId: id,
        amountCents: amount,
      },
    })
    return (await ctx.db.get(id))!
  },
})
export const dispatch = internalMutation({
  args: { attemptId: v.id("paidSeatFullRefundAttempts"), viewerId: v.string() },
  handler: async (ctx, a) => {
    await operator(ctx, a.viewerId)
    const r = await ctx.db.get(a.attemptId)
    if (!r || r.status !== "requested" || r.dispatchedAt)
      throw new Error("Refund submission already dispatched or unavailable")
    await ctx.db.patch(r._id, { dispatchedAt: Date.now(), updatedAt: Date.now() })
  },
})
export const markError = internalMutation({
  args: { planId: v.id("paidSeatFullRefundPlans"), message: v.string() },
  handler: async (ctx, a) => {
    const p = await ctx.db.get(a.planId)
    if (!p) throw new Error("Plan unavailable")
    await invalidate(ctx, p, a.message.slice(0, 1000))
    await audit(ctx, p, "paid_seat_full_refund_error", {
      actor: "system",
      metadata: {
        message: a.message.slice(0, 1000),
      },
    })
  },
})
export const recordEvidence = internalMutation({
  args: {
    planId: v.id("paidSeatFullRefundPlans"),
    version: v.number(),
    evidence: settlementEvidence,
  },
  handler: async (ctx, a) => {
    const p = await ctx.db.get(a.planId)
    if (!p || p.syncVersion !== a.version || p.observationVersion !== a.version || !p.capture)
      throw new Error("Newer provider observation; refresh again")
    const e = a.evidence,
      rows = await attempts(ctx, p._id),
      observed = rows.filter((r) => r.observation)
    if (
      e.stripeChargeId !== p.capture.chargeId ||
      e.stripePaymentIntentId !== p.capture.paymentIntentId ||
      e.destinationAccountId !== p.capture.destinationAccountId ||
      e.capturedAmount !== p.capture.capturedAmountCents ||
      e.currency !== "usd" ||
      !Number.isFinite(e.observedAt) ||
      e.observedAt > Date.now() ||
      Date.now() - e.observedAt > 60000 ||
      e.refunds.length !== observed.length ||
      e.refunds.some((o) => !observed.some((r) => same(o, r.observation)))
    )
      throw new Error("Settlement evidence does not match current refund snapshot")
    const r = await reviewFor(ctx, p._id)
    if (!r) throw new Error("Review unavailable")
    await ctx.db.patch(r._id, {
      evidence: e,
      evidenceVersion: a.version,
      revision: r.revision + 1,
      updatedAt: Date.now(),
    })
  },
})
export const resolveReview = mutation({
  args: {
    viewerId: v.string(),
    reviewId: v.id("paidSeatFullRefundReviews"),
    expectedRevision: v.number(),
    disposition: v.union(
      v.literal("keep_held"),
      v.literal("allocation_verified"),
      v.literal("preparation_verified")
    ),
    evidenceRef: v.string(),
    notes: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await operator(ctx, a.viewerId)
    text(a.evidenceRef)
    text(a.notes)
    const r = await ctx.db.get(a.reviewId)
    if (!r || r.revision !== a.expectedRevision) throw new Error("Review changed; reload")
    const p = await ctx.db.get(r.planId)
    if (!p) throw new Error("Plan unavailable")
    if (a.disposition !== "keep_held") {
      const e = r.evidence,
        rows = await attempts(ctx, p._id)
      if (
        !e ||
        r.evidenceVersion !== p.observationVersion ||
        p.syncVersion !== p.observationVersion ||
        !Number.isFinite(e.observedAt) ||
        e.observedAt > Date.now() ||
        Date.now() - e.observedAt > 60000 ||
        !e.bindingVerified ||
        !e.allocationVerifiable ||
        !!e.verificationError ||
        e.differenceCents !== 0 ||
        rows.some((x) => ["requested", "pending", "review"].includes(x.status))
      )
        throw new Error("Fresh complete balanced evidence required; all other holds remain")
      if (a.disposition === "preparation_verified" && rows.length)
        throw new Error("Preparation clearance requires no refund attempts")
    }
    const resolved = a.disposition !== "keep_held"
    await ctx.db.patch(r._id, {
      status: resolved ? "resolved" : "held",
      evidenceRef: a.evidenceRef,
      notes: a.notes,
      revision: r.revision + 1,
      resolvedAt: resolved ? Date.now() : undefined,
      resolvedBy: resolved ? actor.subject : undefined,
      updatedAt: Date.now(),
    })
    await audit(ctx, p, "paid_seat_full_refund_disposition", {
      actor: actor.subject,
      metadata: {
        disposition: a.disposition,
        evidenceRef: a.evidenceRef,
        notes: a.notes,
        reviewId: r._id,
        reviewRevision: r.revision,
      },
    })
    return r._id
  },
})
async function summary(ctx: QueryCtx, p: Plan) {
  const rows = await attempts(ctx, p._id),
    review = await reviewFor(ctx, p._id)
  const settledCents = rows.reduce((n, r) => n + r.settledAmountCents, 0),
    requestedCents = rows.reduce((n, r) => n + r.requestedAmountCents, 0)
  return {
    plan: {
      kind: p.kind,
      percentage: p.percentage,
      entitlementCents: p.entitlementCents,
      cancelledAt: p.cancelledAt,
    },
    requestedCents,
    settledCents,
    status: rows.some((r) => r.status === "pending" || r.status === "requested")
      ? "pending"
      : rows.some((r) => ["failed", "canceled", "review"].includes(r.status)) ||
          review?.status === "held"
        ? "review"
        : p.entitlementCents === 0 && settledCents === 0
          ? "no_refund_due"
          : settledCents >= p.entitlementCents
            ? "refunded"
            : "partial",
    attempts: rows.map((r) => ({
      id: r._id,
      status: r.status,
      requestedAmountCents: r.requestedAmountCents,
      settledAmountCents: r.settledAmountCents,
      updatedAt: r.updatedAt,
    })),
  }
}
export const participantStatus = query({
  args: { offerId: v.id("paidSeatOffers") },
  handler: async (ctx, a) => {
    const actor = await requireIdentity(ctx)
    await requireSeatAccountAvailable(ctx, actor.subject)
    const offer = await ctx.db.get(a.offerId)
    if (!offer) throw new Error("Offer unavailable")
    if (actor.subject !== offer.driverId && actor.subject !== offer.sellerId)
      await requireSeatCapability(ctx, offer.teamId, actor.subject, "view")
    const p = await ctx.db
      .query("paidSeatFullRefundPlans")
      .withIndex("by_offer", (q) => q.eq("offerId", a.offerId))
      .unique()
    const purchase = await ctx.db
      .query("paidSeatPurchases")
      .withIndex("by_offer", (q) => q.eq("offerId", offer._id))
      .unique()
    const payment = purchase ? await ctx.db.get(purchase.attemptId) : null
    const version = payment ? await ctx.db.get(payment.offerVersionId) : null
    const listing = version ? await ctx.db.get(version.listingVersionId) : null
    const cancellable =
      !p && purchase?.status === "confirmed" && !!listing && Date.now() < listing.context.checkInAt
    const capabilities = {
      purchaseId: purchase?._id ?? null,
      canCancelDriver: !!cancellable && actor.subject === offer.driverId,
      canCancelTeam:
        !!cancellable && (await isSeatCapability(ctx, offer.teamId, actor.subject, "manage")),
    }
    return {
      ...capabilities,
      ...(p
        ? await summary(ctx, p)
        : { plan: null, requestedCents: 0, settledCents: 0, status: "none", attempts: [] }),
    }
  },
})
export const listReviews = query({
  args: { viewerId: v.string(), includeResolved: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    await operator(ctx, a.viewerId)
    const rows = a.includeResolved
      ? await ctx.db.query("paidSeatFullRefundReviews").order("desc").take(200)
      : await ctx.db
          .query("paidSeatFullRefundReviews")
          .withIndex("by_status", (q) => q.eq("status", "held"))
          .order("desc")
          .take(200)
    return Promise.all(
      rows.map(async (r) => {
        const plan = (await ctx.db.get(r.planId))!
        return {
          ...r,
          plan,
          paymentAttempt: await ctx.db.get(r.paymentAttemptId),
          purchase: plan.purchaseId ? await ctx.db.get(plan.purchaseId) : null,
          refunds: await attempts(ctx, plan._id),
        }
      })
    )
  },
})

export const unresolved = internalQuery({
  args: {},
  handler: async (ctx) => {
    const reviews = await ctx.db
      .query("paidSeatFullRefundReviews")
      .withIndex("by_status_updated", (q) => q.eq("status", "held"))
      .take(20)
    return reviews.map((r) => r.planId)
  },
})
