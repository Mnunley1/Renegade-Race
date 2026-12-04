import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  mutation,
  query,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { authorityKey, isCurrentOffer } from "./paidSeatOffers"
import {
  bounded,
  getPoolForCar,
  isEventCancelled,
  liveOfferHolds,
  occupiesCapacity,
  poolHolds,
  offerInventorySummary,
} from "./paidSeatInventoryRules"
import {
  requireCurrentSeatAuthority,
  requireSeatCapability,
  requireSeatOperator,
} from "./seatAuthorization"
import { requireIdentity } from "./seatHelpers"
import { hasOutstandingSeatRefunds, hasPlannedSeatRefundDue } from "./seatRefundLiability"
import { reserveAccountOperation } from "./accountOperations"
import { planFullRefund } from "./paidSeatFullRefunds"

const HOLD_MS = 48 * 60 * 60 * 1000
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9]+$/
const queueStatus = (s: string) => s === "waitlisted" || s === "ready"
async function audit(
  ctx: MutationCtx,
  id: string,
  action: string,
  details: { actor?: string; metadata?: Record<string, unknown> } = {}
) {
  await ctx.db.insert("auditLogs", {
    entityType: "seat_booking",
    entityId: id,
    action,
    userId: details.actor ?? "system",
    metadata: details.metadata ?? {},
    timestamp: Date.now(),
  })
}
async function notify(
  ctx: MutationCtx,
  hold: Doc<"paidSeatHolds">,
  type: "seat_approved" | "seat_declined" | "seat_spot_available",
  content: string | { message: string; userId: string }
) {
  await ctx.scheduler.runAfter(0, internal.notifications.createNotification, {
    userId: typeof content === "string" ? hold.driverId : content.userId,
    type,
    title: "Paid-seat inventory",
    message: typeof content === "string" ? content : content.message,
    link: `/motorsports/offers/${hold.offerId}`,
    metadata: { offerId: hold.offerId, holdId: hold._id },
  })
}
async function assertNoLegacyLiability(ctx: QueryCtx, teamCarId: Id<"teamCars">) {
  const offerings = bounded(
    await ctx.db
      .query("seatOfferings")
      .withIndex("by_team_car", (q) => q.eq("teamCarId", teamCarId))
      .take(201)
  )
  if (offerings.some((o) => o.isActive))
    throw new Error("Close active legacy seat offerings before activating versioned inventory")
  const bookings = bounded(
    await ctx.db
      .query("seatBookings")
      .withIndex("by_team_car", (q) => q.eq("teamCarId", teamCarId))
      .take(201)
  )
  for (const booking of bookings) {
    const refunds = bounded(
      await ctx.db
        .query("seatRefundAttempts")
        .withIndex("by_booking", (q) => q.eq("bookingId", booking._id))
        .take(201)
    )
    const reviews = bounded(
      await ctx.db
        .query("seatSettlementReviews")
        .withIndex("by_booking", (q) => q.eq("bookingId", booking._id))
        .take(201)
    )
    if (
      ["pending", "waitlisted", "approved", "deposit_paid", "confirmed"].includes(booking.status) ||
      [booking.depositPaymentStatus, booking.balancePaymentStatus].some(
        (s) => s === "pending" || s === "paid"
      ) ||
      (booking.stripeDepositCheckoutSessionId && booking.depositPaymentStatus !== "refunded") ||
      (booking.stripeBalanceCheckoutSessionId && booking.balancePaymentStatus !== "refunded") ||
      (booking.stripeDepositPaymentIntentId && booking.depositPaymentStatus !== "refunded") ||
      (booking.stripeBalancePaymentIntentId && booking.balancePaymentStatus !== "refunded") ||
      booking.seatRefundStatus === "review" ||
      booking.seatRefundStatus === "pending" ||
      hasPlannedSeatRefundDue(booking) ||
      hasOutstandingSeatRefunds(refunds) ||
      reviews.some((r) => r.status === "held")
    ) {
      throw new Error(
        "Resolve existing legacy bookings and financial obligations before activating versioned inventory"
      )
    }
  }
}
export async function scheduleHoldExpiry(
  ctx: MutationCtx,
  holdId: Id<"paidSeatHolds">,
  expiresAt: number
) {
  // Convex limits how far into the future a function can be scheduled. Exact
  // jobs cover actual 48-hour reservations and nearby check-in deadlines;
  // distant waitlist deadlines are enforced by read guards and the cron sweep.
  if (expiresAt > Date.now() + HOLD_MS) return
  await ctx.scheduler.runAt(expiresAt, internal.paidSeatInventory.expireHold, {
    holdId,
    expectedExpiresAt: expiresAt,
  })
}
async function expireRows(ctx: MutationCtx, poolId: Id<"paidSeatPools">, now: number) {
  for (const h of await poolHolds(ctx, poolId)) {
    if ((h.status === "held" || queueStatus(h.status)) && now >= h.expiresAt) {
      await ctx.db.patch(h._id, {
        status: "expired",
        releasedAt: now,
        reason: "Reservation deadline reached",
        updatedAt: now,
      })
      await audit(ctx, h._id, "paid_seat_expired")
      await notify(
        ctx,
        h,
        "seat_declined",
        "Your seat reservation deadline has passed. Request a fresh offer to continue."
      )
    }
  }
}
async function promote(ctx: MutationCtx, poolId: Id<"paidSeatPools">) {
  const pool = await ctx.db.get(poolId)
  if (!pool || pool.status !== "active") return
  if (await isEventCancelled(ctx, pool.teamId, pool.raceEventId)) return
  const now = Date.now()
  await expireRows(ctx, poolId, now)
  let rows = await poolHolds(ctx, poolId)
  // A ready notification cannot monopolize the review queue after its offer is
  // invalidated. This never changes a live held reservation or a money review.
  for (const h of rows.filter((h) => h.status === "ready")) {
    const offer = await ctx.db.get(h.offerId),
      version = await ctx.db.get(h.offerVersionId)
    if (offer && version && (await isCurrentOffer(ctx, offer, version))) continue
    await ctx.db.patch(h._id, {
      status: "released",
      releasedAt: now,
      reason: "Offer context changed before approval",
      updatedAt: now,
    })
    await audit(ctx, h._id, "paid_seat_stale_ready_released")
    await notify(
      ctx,
      h,
      "seat_declined",
      "This offer changed before approval. Request a fresh offer to continue."
    )
  }
  rows = await poolHolds(ctx, poolId)
  // Ready rows reserve a place in the review queue, never physical inventory.
  let available =
    pool.capacity -
    rows.filter((h) => occupiesCapacity(h, now)).length -
    rows.filter((h) => h.status === "ready").length
  const queue = rows
    .filter((h) => h.status === "waitlisted")
    .sort((a, b) => a.queuedAt - b.queuedAt || a._id.localeCompare(b._id))
  for (const h of queue) {
    if (available <= 0) break
    const offer = await ctx.db.get(h.offerId),
      version = await ctx.db.get(h.offerVersionId)
    if (!(offer && version && (await isCurrentOffer(ctx, offer, version)))) continue
    await ctx.db.patch(h._id, { status: "ready", readyNotifiedAt: now, updatedAt: now })
    if (!h.readyNotifiedAt) {
      await notify(
        ctx,
        h,
        "seat_spot_available",
        "A seat is available for review. A team financial manager must approve a fresh reservation; no seat or payment is confirmed."
      )
      if (h.sellerId !== h.driverId)
        await notify(ctx, h, "seat_spot_available", {
          message:
            "A waitlisted driver is ready for review. A current financial manager must approve a new reservation; the notification does not reserve inventory or start the 48-hour deadline.",
          userId: h.sellerId,
        })
    }
    await audit(ctx, h._id, "paid_seat_ready")
    available--
  }
}
export const approve = mutation({
  args: { offerId: v.id("paidSeatOffers"), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const actor = await requireIdentity(ctx),
      offer = await ctx.db.get(args.offerId)
    if (!offer || offer.revision !== args.expectedRevision || !offer.currentVersionId)
      throw new Error("Offer changed; refresh before approval")
    const auth = await requireSeatCapability(ctx, offer.teamId, actor.subject, "manage")
    const version = await ctx.db.get(offer.currentVersionId)
    if (!(version && (await isCurrentOffer(ctx, offer, version))))
      throw new Error("Offer is stale, expired or unavailable; issue a fresh offer")
    const listing = await ctx.db.get(offer.listingId),
      listingVersion = await ctx.db.get(version.listingVersionId)
    if (!(listing && listingVersion)) throw new Error("Listing unavailable")
    if (await isEventCancelled(ctx, offer.teamId, listing.raceEventId))
      throw new Error("This team event has been cancelled")
    const now = Date.now(),
      checkInAt = listingVersion.context.checkInAt
    if (now >= checkInAt) throw new Error("Event check-in has passed")
    let pool = await getPoolForCar(ctx, listing.teamCarId)
    if (!pool) {
      await assertNoLegacyLiability(ctx, listing.teamCarId)
      const id = await ctx.db.insert("paidSeatPools", {
        teamCarId: listing.teamCarId,
        raceEventId: listing.raceEventId,
        teamId: listing.teamId,
        listingId: listing._id,
        capacity: listingVersion.terms.seatCount,
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      pool = (await ctx.db.get(id))!
    }
    if (
      pool.status !== "active" ||
      pool.listingId !== listing._id ||
      pool.raceEventId !== listing.raceEventId ||
      pool.teamId !== offer.teamId
    )
      throw new Error("Inventory pool unavailable")
    await expireRows(ctx, pool._id, now)
    let rows = await poolHolds(ctx, pool._id)
    const existing = rows.find((h) => h.offerVersionId === version._id)
    if (existing?.status === "held") {
      await liveReservation(ctx, existing._id, version._id)
      return await offerInventorySummary(ctx, offer._id)
    }
    if (existing && !queueStatus(existing.status))
      throw new Error("This reservation is terminal; issue a fresh offer")
    if (pool.capacity !== listingVersion.terms.seatCount) {
      if (rows.some((h) => occupiesCapacity(h, now)))
        throw new Error("Cannot change capacity while reservations hold inventory")
      await ctx.db.patch(pool._id, { capacity: listingVersion.terms.seatCount, updatedAt: now })
      pool = { ...pool, capacity: listingVersion.terms.seatCount }
    }
    await promote(ctx, pool._id)
    rows = await poolHolds(ctx, pool._id)
    const queued = existing ? rows.find((h) => h._id === existing._id)! : null
    if (!queued && rows.length >= 200)
      throw new Error("Inventory requires operator review: active reservation safety limit reached")
    const physicalFree = pool.capacity - rows.filter((h) => occupiesCapacity(h, now)).length
    const otherReady = rows.filter((h) => h.status === "ready" && h._id !== queued?._id).length
    const canHold =
      physicalFree > 0 &&
      (queued?.status === "ready" || otherReady === 0) &&
      queued?.status !== "waitlisted"
    const expiresAt = canHold ? Math.min(now + HOLD_MS, checkInAt) : checkInAt
    const values = {
      status: canHold
        ? ("held" as const)
        : queued?.status === "ready"
          ? ("ready" as const)
          : ("waitlisted" as const),
      expiresAt,
      updatedAt: now,
      ...(canHold
        ? { approvedAt: now, approvedBy: actor.subject, approvalAuthorityKey: authorityKey(auth) }
        : {}),
    }
    let holdId: Id<"paidSeatHolds">
    if (queued) {
      holdId = queued._id
      await ctx.db.patch(holdId, values)
    } else
      holdId = await ctx.db.insert("paidSeatHolds", {
        ...values,
        poolId: pool._id,
        offerId: offer._id,
        offerVersionId: version._id,
        listingVersionId: version.listingVersionId,
        teamId: offer.teamId,
        driverId: offer.driverId,
        sellerId: offer.sellerId,
        queuedAt: now,
        createdAt: now,
      })
    await scheduleHoldExpiry(ctx, holdId, expiresAt)
    await audit(ctx, holdId, canHold ? "paid_seat_approved" : "paid_seat_waitlisted", {
      actor: actor.subject,
      metadata: { expiresAt, offerVersionId: version._id },
    })
    if (canHold) {
      await ctx.scheduler.runAt(
        Math.max(now, expiresAt - 60 * 60 * 1000),
        internal.paidSeatInventory.remindExpiry,
        { holdId, expectedExpiresAt: expiresAt }
      )
      await notify(
        ctx,
        (await ctx.db.get(holdId))!,
        "seat_approved",
        "Your seat is reserved temporarily. Review the deadline; signing and payment are not enabled yet."
      )
    }
    return await offerInventorySummary(ctx, offer._id)
  },
})
export async function releaseOfferInventory(
  ctx: MutationCtx,
  offerId: Id<"paidSeatOffers">,
  actorId: string,
  reason: string
) {
  const rows = await liveOfferHolds(ctx, offerId)
  if (rows.some((h) => h.status === "confirmed" || (h.status === "review" && !!h.purchaseId)))
    throw new Error(
      "A confirmed purchase requires operator cancellation/refund review; it cannot be withdrawn"
    )
  for (const h of rows) {
    if (h.status === "review" || ["released", "expired"].includes(h.status)) continue
    await ctx.db.patch(h._id, {
      status: "released",
      releasedAt: Date.now(),
      reason,
      updatedAt: Date.now(),
    })
    await audit(ctx, h._id, "paid_seat_released", { actor: actorId, metadata: { reason } })
    await notify(ctx, h, "seat_declined", "This seat reservation has been released.")
  }
  for (const id of new Set(rows.map((h) => h.poolId))) await promote(ctx, id)
}
export const releaseForOffer = internalMutation({
  args: { offerId: v.id("paidSeatOffers"), actorId: v.string(), reason: v.string() },
  handler: async (ctx, a) => releaseOfferInventory(ctx, a.offerId, a.actorId, a.reason),
})
export async function cancelEventInventory(
  ctx: MutationCtx,
  {
    teamId,
    raceEventId,
    actorId,
    reason,
  }: { teamId: Id<"teams">; raceEventId: Id<"raceEvents">; actorId: string; reason: string }
) {
  if (!(await isEventCancelled(ctx, teamId, raceEventId))) {
    await ctx.db.insert("paidSeatEventCancellations", {
      teamId,
      raceEventId,
      actorId,
      reason,
      cancelledAt: Date.now(),
    })
    await audit(ctx, raceEventId, "paid_seat_event_cancellation_recorded", {
      actor: actorId,
      metadata: { teamId, reason },
    })
  }
  const pools = bounded(
    await ctx.db
      .query("paidSeatPools")
      .withIndex("by_team_event", (q) => q.eq("teamId", teamId).eq("raceEventId", raceEventId))
      .take(201)
  )
  for (const p of pools) {
    if (p.status !== "cancelled") {
      await ctx.db.patch(p._id, { status: "cancelled", updatedAt: Date.now() })
      await audit(ctx, p._id, "paid_seat_event_cancelled", { actor: actorId, metadata: { reason } })
    }
    for (const h of await poolHolds(ctx, p._id)) {
      if (h.status === "confirmed" || (h.status === "review" && !!h.purchaseId)) {
        const purchase = h.purchaseId ? await ctx.db.get(h.purchaseId) : null
        if (!purchase) throw new Error("Confirmed seat purchase evidence is missing")
        await planFullRefund(ctx, purchase.attemptId, {
          kind: "event",
          reason,
          actorId,
          purchaseId: purchase._id,
        })
        const old = await ctx.db
          .query("paidSeatPaymentReviews")
          .withIndex("by_attempt", (q) => q.eq("attemptId", purchase.attemptId))
          .first()
        if (!old)
          await ctx.db.insert("paidSeatPaymentReviews", {
            attemptId: purchase.attemptId,
            offerId: h.offerId,
            holdId: h._id,
            driverId: h.driverId,
            sellerId: h.sellerId,
            paymentIntentId: purchase.intentId,
            amountCents: purchase.quote.totalCents,
            currency: "usd",
            reason: "Event canceled; full-payment refund requires operator review",
            status: "held",
            createdAt: Date.now(),
          })
        await ctx.db.patch(purchase._id, { status: "review", updatedAt: Date.now() })
        const reviewReason = "Event canceled; full-payment refund requires operator review"
        await ctx.db.patch(h._id, { status: "review", reason: reviewReason, updatedAt: Date.now() })
        const attempt = await ctx.db.get(purchase.attemptId)
        if (!attempt) throw new Error("Confirmed payment attempt evidence is missing")
        await ctx.db.patch(attempt._id, {
          status: "review",
          reason: reviewReason,
          updatedAt: Date.now(),
        })
        await reserveAccountOperation(
          ctx,
          `paid-seat-full:${attempt._id}`,
          [attempt.driverId, attempt.sellerId],
          true
        )
        if (!old)
          await audit(ctx, purchase.offerId, "paid_seat_payment_review", {
            metadata: { attemptId: attempt._id, reason: reviewReason },
          })
        continue
      }
      if (h.status === "review" || ["released", "expired"].includes(h.status)) continue
      await ctx.db.patch(h._id, {
        status: "released",
        reason,
        releasedAt: Date.now(),
        updatedAt: Date.now(),
      })
      await audit(ctx, h._id, "paid_seat_released", { actor: actorId, metadata: { reason } })
      await notify(
        ctx,
        h,
        "seat_declined",
        "The team event has been cancelled; your reservation is released."
      )
    }
  }
}
export const cancelTeamEvent = internalMutation({
  args: {
    teamId: v.id("teams"),
    raceEventId: v.id("raceEvents"),
    actorId: v.string(),
    reason: v.string(),
  },
  handler: cancelEventInventory,
})
/** One private in-app reminder per actual held version; never extends or releases a hold. */
export const remindExpiry = internalMutation({
  args: { holdId: v.id("paidSeatHolds"), expectedExpiresAt: v.number() },
  handler: async (ctx, { holdId, expectedExpiresAt }) => {
    const h = await ctx.db.get(holdId)
    const now = Date.now()
    if (
      !h ||
      h.status !== "held" ||
      h.expiresAt !== expectedExpiresAt ||
      h.expiryReminderSentAt !== undefined ||
      now >= h.expiresAt ||
      now < h.expiresAt - 60 * 60 * 1000
    )
      return
    const offer = await ctx.db.get(h.offerId)
    const version = await ctx.db.get(h.offerVersionId)
    if (
      !(offer && version) ||
      offer.currentVersionId !== h.offerVersionId ||
      !(await isCurrentOffer(ctx, offer, version))
    )
      return
    await ctx.db.patch(h._id, { expiryReminderSentAt: now })
    await notify(
      ctx,
      h,
      "seat_approved",
      "Your temporary seat hold expires within an hour. Review the exact deadline in your workspace. Signing and payment remain unavailable; this reminder does not extend your hold."
    )
  },
})
export const expireHold = internalMutation({
  args: { holdId: v.id("paidSeatHolds"), expectedExpiresAt: v.number() },
  handler: async (ctx, a) => {
    const h = await ctx.db.get(a.holdId)
    if (
      !h ||
      h.expiresAt !== a.expectedExpiresAt ||
      Date.now() < h.expiresAt ||
      !["held", "waitlisted", "ready"].includes(h.status)
    )
      return
    await expireRows(ctx, h.poolId, Date.now())
    await promote(ctx, h.poolId)
  },
})
export const sweepExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now(),
      pools = new Set<Id<"paidSeatPools">>()
    let budget = 200
    for (const status of ["held", "waitlisted", "ready"] as const) {
      if (!budget) break
      const rows = await ctx.db
        .query("paidSeatHolds")
        .withIndex("by_status_expiry", (q) => q.eq("status", status).lte("expiresAt", now))
        .take(budget)
      budget -= rows.length
      for (const h of rows) {
        await ctx.db.patch(h._id, {
          status: "expired",
          releasedAt: now,
          reason: "Reservation deadline reached",
          updatedAt: now,
        })
        await audit(ctx, h._id, "paid_seat_expired")
        await notify(ctx, h, "seat_declined", "Your seat reservation deadline has passed.")
        pools.add(h.poolId)
      }
    }
    // The global sweep transitions at most 200 rows. Each pool is reconciled in
    // its own bounded transaction, rather than expanding this sweep's writes.
    for (const poolId of pools)
      await ctx.scheduler.runAfter(0, internal.paidSeatInventory.reconcilePool, { poolId })
  },
})
export const reconcilePool = internalMutation({
  args: { poolId: v.id("paidSeatPools") },
  handler: async (ctx, { poolId }) => promote(ctx, poolId),
})
export async function liveReservation(
  ctx: QueryCtx,
  holdId: Id<"paidSeatHolds">,
  offerVersionId: Id<"paidSeatOfferVersions">
) {
  const h = await ctx.db.get(holdId)
  if (
    !h ||
    h.offerVersionId !== offerVersionId ||
    h.status !== "held" ||
    Date.now() >= h.expiresAt ||
    !h.approvedBy ||
    !h.approvalAuthorityKey
  )
    throw new Error("Live seat reservation required")
  const pool = await ctx.db.get(h.poolId),
    offer = await ctx.db.get(h.offerId),
    version = await ctx.db.get(offerVersionId)
  if (
    !pool ||
    pool.status !== "active" ||
    !offer ||
    !version ||
    !(await isCurrentOffer(ctx, offer, version))
  )
    throw new Error("Seat reservation context changed")
  if (await isEventCancelled(ctx, pool.teamId, pool.raceEventId))
    throw new Error("This team event has been cancelled")
  if (
    pool.listingId !== offer.listingId ||
    pool.teamId !== h.teamId ||
    offer.teamId !== h.teamId ||
    offer.driverId !== h.driverId ||
    offer.sellerId !== h.sellerId ||
    version.driverId !== h.driverId ||
    version.sellerId !== h.sellerId ||
    version.listingVersionId !== h.listingVersionId
  )
    throw new Error("Seat reservation binding changed")
  const auth = await requireCurrentSeatAuthority(ctx, h.teamId, h.approvedBy, "manage")
  if (authorityKey(auth) !== h.approvalAuthorityKey)
    throw new Error("Seat approval authority changed")
  return h
}
export const assertLiveReservation = internalQuery({
  args: { holdId: v.id("paidSeatHolds"), offerVersionId: v.id("paidSeatOfferVersions") },
  handler: liveReservationArgs,
})
async function liveReservationArgs(
  ctx: QueryCtx,
  a: { holdId: Id<"paidSeatHolds">; offerVersionId: Id<"paidSeatOfferVersions"> }
) {
  return await liveReservation(ctx, a.holdId, a.offerVersionId)
}
export const listCaptureReviews = query({
  args: {},
  handler: async (ctx) => {
    await requireSeatOperator(ctx)
    return bounded(await ctx.db.query("paidSeatCaptureReviews").take(201))
  },
})
export const recordCaptureForReview = internalMutation({
  args: {
    holdId: v.id("paidSeatHolds"),
    offerVersionId: v.id("paidSeatOfferVersions"),
    paymentAttemptId: v.string(),
    stripePaymentIntentId: v.string(),
    amountCents: v.number(),
    currency: v.string(),
    capturedAt: v.number(),
    observedAt: v.number(),
  },
  handler: async (ctx, a) => {
    const existing = await ctx.db
      .query("paidSeatCaptureReviews")
      .withIndex("by_payment", (q) => q.eq("stripePaymentIntentId", a.stripePaymentIntentId))
      .unique()
    if (existing) {
      if (
        existing.holdId !== a.holdId ||
        existing.offerVersionId !== a.offerVersionId ||
        existing.paymentAttemptId !== a.paymentAttemptId ||
        existing.amountCents !== a.amountCents ||
        existing.currency !== a.currency
      )
        throw new Error("Conflicting capture evidence")
      return existing._id
    }
    const h = await ctx.db.get(a.holdId),
      version = await ctx.db.get(a.offerVersionId)
    if (
      !h ||
      h.offerVersionId !== a.offerVersionId ||
      !version ||
      version.offerId !== h.offerId ||
      !a.paymentAttemptId.trim() ||
      !PAYMENT_INTENT_ID.test(a.stripePaymentIntentId) ||
      !Number.isSafeInteger(a.amountCents) ||
      a.amountCents <= 0 ||
      a.currency !== "usd" ||
      !Number.isSafeInteger(a.capturedAt) ||
      a.capturedAt < 0 ||
      !Number.isSafeInteger(a.observedAt) ||
      a.capturedAt > a.observedAt ||
      a.observedAt > Date.now()
    )
      throw new Error("Invalid capture evidence")
    let reason = "Captured payment requires operator reconciliation; no booking confirmed"
    try {
      await liveReservation(ctx, h._id, h.offerVersionId)
    } catch {
      reason =
        "Late or invalid-context capture requires operator reconciliation; no capacity reacquired"
    }
    // Only already-live capacity can enter review. Terminal rows remain terminal.
    if (h.status === "held" && Date.now() < h.expiresAt)
      await ctx.db.patch(h._id, { status: "review", reason, updatedAt: Date.now() })
    const id = await ctx.db.insert("paidSeatCaptureReviews", {
      ...a,
      offerId: h.offerId,
      teamId: h.teamId,
      driverId: h.driverId,
      sellerId: h.sellerId,
      status: "held",
      reason,
      createdAt: Date.now(),
    })
    await audit(ctx, h._id, "paid_seat_capture_review", { metadata: { reviewId: id, reason } })
    if (h.status === "held" && Date.now() >= h.expiresAt) {
      await expireRows(ctx, h.poolId, Date.now())
      await promote(ctx, h.poolId)
    }
    return id
  },
})
