import { internal } from "./_generated/api"
import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { reserveAccountOperation } from "./accountOperations"
import { parseLocalDate } from "./dateUtils"
import { isEnduranceRaceEvent } from "./seatHelpers"
import { ErrorCode, throwError } from "./errors"
import { calculateRefundAmount, grossUpForStripeCardFees } from "./pricing"
import { settlementEvidence } from "./rentalSettlementValidators"
import {
  isSeatCapability,
  isSeatOperator,
  requireSeatAccountAvailable,
  requireSeatOperator,
  requireSeatCapability,
} from "./seatAuthorization"

const EVENT_LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/
const phaseValidator = v.union(v.literal("deposit"), v.literal("balance"))
const preparationEvidence = v.object({
  observedAt: v.number(),
  chargeId: v.string(),
  paymentIntentId: v.string(),
  destinationAccountId: v.string(),
  capturedAmountCents: v.number(),
  currency: v.string(),
  refundIds: v.array(v.string()),
  bindingVerified: v.boolean(),
})

const bindingArgs = {
  bookingId: v.id("seatBookings"),
  phase: phaseValidator,
  paymentIntentId: v.string(),
  chargeId: v.string(),
  destinationAccountId: v.string(),
  capturedAmountCents: v.number(),
  currency: v.string(),
}
type Binding = {
  bookingId: Id<"seatBookings">
  phase: "deposit" | "balance"
  paymentIntentId: string
  chargeId: string
  destinationAccountId: string
  capturedAmountCents: number
  currency: string
}
type Attempt = Doc<"seatRefundAttempts">

function cents(amount: number, label: string) {
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throwError(ErrorCode.INVALID_AMOUNT, `${label} must be positive integer cents`)
}
function text(value: string, label: string) {
  if (!value.trim() || value.length > 2000)
    throwError(ErrorCode.INVALID_INPUT, `${label} is required (maximum 2000 characters)`)
}
function same(a: unknown, b: unknown): boolean {
  // Observation keys are projected by a validator before reaching this comparison.
  const normalize = (x: unknown): unknown => {
    if (!x || typeof x !== "object") return x
    if (Array.isArray(x)) return x.map(normalize)
    return Object.fromEntries(
      Object.entries(x)
        .filter(([, value]) => value !== undefined)
        .sort(([first], [second]) => first.localeCompare(second))
        .map(([key, value]) => [key, normalize(value)])
    )
  }
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))
}
async function bookingBinding(ctx: QueryCtx, args: Binding) {
  const booking = await ctx.db.get(args.bookingId)
  if (!booking) throwError(ErrorCode.NOT_FOUND, "Seat booking not found")
  const intent =
    args.phase === "deposit"
      ? booking.stripeDepositPaymentIntentId
      : booking.stripeBalancePaymentIntentId
  const base = args.phase === "deposit" ? booking.depositCents : booking.balanceCents
  cents(args.capturedAmountCents, "Captured amount")
  if (
    intent !== args.paymentIntentId ||
    args.currency !== "usd" ||
    !args.chargeId.startsWith("ch_") ||
    !args.destinationAccountId.startsWith("acct_") ||
    args.capturedAmountCents !== grossUpForStripeCardFees(base)
  )
    throwError(ErrorCode.CONFLICT, "Refund payment binding does not match the captured seat phase")
  return booking
}
function assertSameBinding(row: Attempt, args: Binding) {
  if (
    row.bookingId !== args.bookingId ||
    row.phase !== args.phase ||
    row.paymentIntentId !== args.paymentIntentId ||
    row.chargeId !== args.chargeId ||
    row.destinationAccountId !== args.destinationAccountId ||
    row.currency !== args.currency ||
    row.capturedAmountCents !== args.capturedAmountCents
  )
    throwError(ErrorCode.CONFLICT, "Refund binding is immutable")
}
async function audit(
  ctx: MutationCtx,
  row: Attempt,
  action: string,
  details: { actor?: string; [key: string]: unknown }
) {
  const { actor, ...data } = details
  await ctx.db.insert("auditLogs", {
    entityType: "seat_booking",
    entityId: row.bookingId,
    userId: actor,
    action,
    metadata: { attemptId: row._id, paymentIntentId: row.paymentIntentId, details: data },
    timestamp: Date.now(),
  })
}

async function hold(ctx: MutationCtx, row: Attempt, reason: string) {
  const review = await ctx.db
    .query("seatSettlementReviews")
    .withIndex("by_attempt", (q) => q.eq("attemptId", row._id))
    .unique()
  const now = Date.now()
  if (!review)
    return ctx.db.insert("seatSettlementReviews", {
      attemptId: row._id,
      bookingId: row.bookingId,
      teamId: row.teamId,
      sellerId: row.sellerId,
      driverId: row.driverId,
      phase: row.phase,
      status: "held",
      paymentIntentId: row.paymentIntentId,
      refundStatus: row.observation?.status ?? row.status,
      reason,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    })
  if (
    review.status !== "held" ||
    review.refundStatus !== (row.observation?.status ?? row.status) ||
    review.reason !== reason
  ) {
    await ctx.db.patch(review._id, {
      status: "held",
      resolvedBy: undefined,
      resolvedAt: undefined,
      refundStatus: row.observation?.status ?? row.status,
      reason,
      revision: review.revision + 1,
      updatedAt: now,
    })
  }
  return review._id
}
async function updateBooking(ctx: MutationCtx, bookingId: Id<"seatBookings">) {
  const booking = await ctx.db.get(bookingId)
  if (!booking) return
  const rows = await ctx.db
    .query("seatRefundAttempts")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect()
  const reviews = await ctx.db
    .query("seatSettlementReviews")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect()
  const settled = rows.reduce((n, row) => n + row.settledAmountCents, 0)
  const pending = rows.some((row) => row.status === "pending" || row.status === "requested")
  const review =
    reviews.some((row) => row.status === "held") || rows.some((row) => row.status === "review")
  const patch: Partial<Doc<"seatBookings">> = {
    seatRefundedCents: settled,
    seatDepositRefundedCents: rows
      .filter((row) => row.phase === "deposit")
      .reduce((sum, row) => sum + row.settledAmountCents, 0),
    seatBalanceRefundedCents: rows
      .filter((row) => row.phase === "balance")
      .reduce((sum, row) => sum + row.settledAmountCents, 0),
    seatRefundStatus: undefined,
    updatedAt: Date.now(),
  }
  if (settled) patch.seatRefundStatus = "partial"
  if (pending) patch.seatRefundStatus = "pending"
  if (review) patch.seatRefundStatus = "review"
  for (const phase of ["deposit", "balance"] as const) {
    const phases = rows.filter((row) => row.phase === phase)
    const first = phases[0]
    if (!first) continue
    const amount = phases.reduce((n, row) => n + row.settledAmountCents, 0)
    const full = amount === first.capturedAmountCents
    if (phase === "deposit") patch.depositPaymentStatus = full ? "refunded" : "paid"
    else patch.balancePaymentStatus = full ? "refunded" : "paid"
    if (phase === "deposit" && booking.balanceCents === 0 && !booking.stripeBalancePaymentIntentId)
      patch.balancePaymentStatus = full ? "refunded" : "paid"
  }
  const captured = (["deposit", "balance"] as const).reduce((sum, phase) => {
    const base = phase === "deposit" ? booking.depositCents : booking.balanceCents
    const status = phase === "deposit" ? booking.depositPaymentStatus : booking.balancePaymentStatus
    const hasCapture =
      rows.some((row) => row.phase === phase) || status === "paid" || status === "refunded"
    return sum + (hasCapture && base > 0 ? grossUpForStripeCardFees(base) : 0)
  }, 0)
  if (!(review || pending) && settled > 0 && settled === captured)
    patch.seatRefundStatus = "refunded"
  await ctx.db.patch(bookingId, patch)
  await completePlannedRefundOperations(ctx, booking, rows, reviews)
}

async function completePlannedRefundOperations(
  ctx: MutationCtx,
  booking: Doc<"seatBookings">,
  rows: Attempt[],
  reviews: Doc<"seatSettlementReviews">[]
) {
  if (
    booking.seatRefundPlanRecordedAt === undefined ||
    reviews.some((row) => row.status === "held") ||
    rows.some((row) => row.status !== "succeeded")
  )
    return
  const totals = { deposit: 0, balance: 0 }
  for (const row of rows) totals[row.phase] += row.settledAmountCents
  if (
    totals.deposit < (booking.seatDepositRefundEntitlementCents ?? 0) ||
    totals.balance < (booking.seatBalanceRefundEntitlementCents ?? 0)
  )
    return
  for (const key of [`seat-cancellation-refund:${booking._id}`, `seat-refund:${booking._id}`]) {
    const operations = await ctx.db
      .query("accountOperations")
      .withIndex("by_key", (q) => q.eq("key", key))
      .collect()
    for (const operation of operations)
      if (operation.status === "active")
        await ctx.db.patch(operation._id, { status: "completed", updatedAt: Date.now() })
  }
}

function refundPhasePlan(
  booking: Doc<"seatBookings">,
  phase: "deposit" | "balance",
  percentage: number
) {
  const isDeposit = phase === "deposit"
  const paymentIntentId = isDeposit
    ? booking.stripeDepositPaymentIntentId
    : booking.stripeBalancePaymentIntentId
  const status = isDeposit ? booking.depositPaymentStatus : booking.balancePaymentStatus
  if (!paymentIntentId || (status !== "paid" && status !== "refunded")) return null
  const previousIntent = isDeposit
    ? booking.seatDepositRefundPlanPaymentIntentId
    : booking.seatBalanceRefundPlanPaymentIntentId
  if (previousIntent && previousIntent !== paymentIntentId)
    throwError(ErrorCode.CONFLICT, "Refund plan payment identity changed; operator review required")
  const base = isDeposit ? booking.depositCents : booking.balanceCents
  if (base <= 0) return null
  const capturedAmountCents = grossUpForStripeCardFees(base)
  const previousTarget =
    (isDeposit
      ? booking.seatDepositRefundEntitlementCents
      : booking.seatBalanceRefundEntitlementCents) ?? 0
  const entitlementCents = Math.max(
    previousTarget,
    calculateRefundAmount(capturedAmountCents, percentage)
  )
  return { phase, paymentIntentId, capturedAmountCents, entitlementCents }
}

/** Capture every eligible phase target in one transaction before any provider I/O. */
export const planRefund = internalMutation({
  args: {
    bookingId: v.id("seatBookings"),
    percentage: v.number(),
    reason: v.string(),
    phase: v.optional(phaseValidator),
  },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId)
    if (!booking) throwError(ErrorCode.NOT_FOUND, "Seat booking not found")
    if (!Number.isFinite(args.percentage) || args.percentage < 0 || args.percentage > 100)
      throwError(ErrorCode.INVALID_AMOUNT, "Refund percentage must be between zero and 100")
    if (!["cancelled", "completed"].includes(booking.status))
      throwError(
        ErrorCode.CONFLICT,
        "Refund plan requires a canceled seat or completed-seat operator review"
      )
    text(args.reason, "Refund reason")
    const patch: Partial<Doc<"seatBookings">> = {
      seatRefundPlanRecordedAt: booking.seatRefundPlanRecordedAt ?? Date.now(),
      updatedAt: Date.now(),
    }
    const phases: Array<{
      phase: "deposit" | "balance"
      paymentIntentId: string
      capturedAmountCents: number
      entitlementCents: number
    }> = []
    for (const phase of ["deposit", "balance"] as const) {
      if (args.phase && phase !== args.phase) continue
      const planned = refundPhasePlan(booking, phase, args.percentage)
      if (!planned) continue
      const { paymentIntentId, entitlementCents } = planned
      if (phase === "deposit") {
        patch.seatDepositRefundEntitlementCents = entitlementCents
        patch.seatDepositRefundPlanPaymentIntentId = paymentIntentId
      } else {
        patch.seatBalanceRefundEntitlementCents = entitlementCents
        patch.seatBalanceRefundPlanPaymentIntentId = paymentIntentId
      }
      phases.push(planned)
    }
    await ctx.db.patch(booking._id, patch)
    await ctx.db.insert("auditLogs", {
      entityType: "seat_booking",
      entityId: booking._id,
      action: "seat_refund_plan_recorded",
      metadata: { percentage: args.percentage, reason: args.reason, phases },
      timestamp: Date.now(),
    })
    await updateBooking(ctx, booking._id)
    return { bookingId: booking._id, phases }
  },
})

/** Record the entitlement and stable provider key BEFORE any refund POST. */
export const reserveRefund = internalMutation({
  args: { ...bindingArgs, entitlementCents: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    const booking = await bookingBinding(ctx, args)
    cents(args.entitlementCents, "Cumulative entitlement")
    text(args.reason, "Refund reason")
    if (
      args.entitlementCents > args.capturedAmountCents ||
      (booking.status !== "cancelled" && booking.status !== "completed")
    )
      throwError(
        ErrorCode.CONFLICT,
        "Refund requires a canceled seat or explicit completed-seat review"
      )
    const rows = await ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_payment_intent", (q) => q.eq("paymentIntentId", args.paymentIntentId))
      .collect()
    for (const row of rows) assertSameBinding(row, args)
    const requestKey = `seat:${args.bookingId}:${args.phase}:${args.entitlementCents}`
    const existing = rows.find((row) => row.requestKey === requestKey)
    if (existing) return { attempt: existing, shouldSubmit: false }
    const heldReviews = await ctx.db
      .query("seatSettlementReviews")
      .withIndex("by_booking", (q) => q.eq("bookingId", args.bookingId))
      .collect()
    if (heldReviews.some((review) => review.status === "held"))
      return { attempt: rows.at(-1) ?? null, shouldSubmit: false }
    const reserved = rows.reduce((n, row) => n + row.requestedAmountCents, 0)
    if (reserved >= args.entitlementCents)
      return { attempt: rows.at(-1) ?? null, shouldSubmit: false }
    if (
      rows.some((row) =>
        ["requested", "pending", "failed", "canceled", "review"].includes(row.status)
      )
    )
      return { attempt: rows.at(-1) ?? null, shouldSubmit: false }
    const amount = args.entitlementCents - reserved
    const now = Date.now()
    const id = await ctx.db.insert("seatRefundAttempts", {
      ...args,
      teamId: booking.teamId,
      sellerId: booking.hostUserId,
      driverId: booking.driverId,
      source: "application",
      requestKey,
      idempotencyKey: rows.length ? `rf_${requestKey}` : `rf_seat_${args.phase}_${args.bookingId}`,
      requestedAmountCents: amount,
      settledAmountCents: 0,
      status: "requested",
      syncVersion: 0,
      observationVersion: -1,
      createdAt: now,
      updatedAt: now,
    })
    const attempt = await ctx.db.get(id)
    if (!attempt) throwError(ErrorCode.NOT_FOUND, "Reserved refund attempt is missing")
    await audit(ctx, attempt, "seat_refund_reserved", {
      entitlementCents: args.entitlementCents,
      requestedAmountCents: amount,
    })
    await updateBooking(ctx, booking._id)
    return { attempt, shouldSubmit: true }
  },
})

export const adoptRefund = internalMutation({
  args: { ...bindingArgs, refundId: v.string(), amountCents: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    const booking = await bookingBinding(ctx, args)
    cents(args.amountCents, "Refund amount")
    if (args.amountCents > args.capturedAmountCents)
      throwError(ErrorCode.CONFLICT, "Refund exceeds capture")
    const existing = await ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_refund", (q) => q.eq("refundId", args.refundId))
      .unique()
    if (existing) {
      assertSameBinding(existing, args)
      if (existing.requestedAmountCents !== args.amountCents)
        throwError(ErrorCode.CONFLICT, "Refund amount changed")
      return existing
    }
    const now = Date.now()
    const { refundId, amountCents, ...binding } = args
    const id = await ctx.db.insert("seatRefundAttempts", {
      ...binding,
      teamId: booking.teamId,
      sellerId: booking.hostUserId,
      driverId: booking.driverId,
      source: "external",
      refundId,
      requestKey: `external:${refundId}`,
      idempotencyKey: `external:${refundId}`,
      entitlementCents: amountCents,
      requestedAmountCents: amountCents,
      settledAmountCents: 0,
      status: "review",
      syncVersion: 0,
      observationVersion: -1,
      createdAt: now,
      updatedAt: now,
    })
    const attempt = await ctx.db.get(id)
    if (!attempt) throwError(ErrorCode.NOT_FOUND, "Reserved refund attempt is missing")
    await hold(ctx, attempt, "Externally created refund requires settlement review")
    await audit(ctx, attempt, "seat_external_refund_adopted", { refundId })
    await updateBooking(ctx, booking._id)
    return attempt
  },
})

export const beginSync = internalMutation({
  args: { attemptId: v.id("seatRefundAttempts") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attemptId)
    if (!row) throwError(ErrorCode.NOT_FOUND, "Seat refund attempt not found")
    const expectedVersion = row.syncVersion + 1
    await ctx.db.patch(row._id, { syncVersion: expectedVersion })
    return { attempt: row, expectedVersion }
  },
})

async function notifyRefundOutcome(ctx: MutationCtx, row: Attempt, status: string) {
  const notices: Record<string, { title: string; message: string }> = {
    succeeded: {
      title: "Seat refund processed",
      message: "Stripe reports this refund succeeded. Bank posting times may vary.",
    },
    pending: {
      title: "Seat refund pending",
      message: "Your refund is pending with the payment provider.",
    },
    failed: {
      title: "Seat refund needs review",
      message: "The refund did not complete. Support must review the payment and settlement.",
    },
    canceled: {
      title: "Seat refund needs review",
      message: "The refund did not complete. Support must review the payment and settlement.",
    },
  }
  const notice = notices[status]
  if (!notice) return
  await ctx.scheduler.runAfter(0, internal.notifications.createNotification, {
    userId: row.driverId,
    type: "seat_cancelled",
    ...notice,
    link: "/trips",
    metadata: { bookingId: row.bookingId },
  })
}

export const observeRefund = internalMutation({
  args: {
    attemptId: v.id("seatRefundAttempts"),
    expectedVersion: v.number(),
    observation: v.object({
      refundId: v.string(),
      status: v.string(),
      amount: v.number(),
      currency: v.string(),
      chargeId: v.string(),
      paymentIntentId: v.string(),
      destinationAccountId: v.string(),
      balanceTransactionId: v.optional(v.string()),
      failureBalanceTransactionId: v.optional(v.string()),
      failureReason: v.optional(v.string()),
      transferReversalId: v.optional(v.string()),
      sourceTransferReversalId: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attemptId)
    if (!row) throwError(ErrorCode.NOT_FOUND, "Seat refund attempt not found")
    if (args.expectedVersion !== row.syncVersion || args.expectedVersion <= row.observationVersion)
      return { applied: false, reason: "stale" }
    const o = args.observation
    if (
      o.paymentIntentId !== row.paymentIntentId ||
      o.chargeId !== row.chargeId ||
      o.destinationAccountId !== row.destinationAccountId ||
      o.currency !== row.currency ||
      o.amount !== row.requestedAmountCents ||
      (row.refundId && row.refundId !== o.refundId)
    )
      throwError(
        ErrorCode.CONFLICT,
        "Refund observation does not match its immutable payment binding"
      )
    const collision = await ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_refund", (q) => q.eq("refundId", o.refundId))
      .unique()
    if (collision && collision._id !== row._id)
      throwError(ErrorCode.CONFLICT, "Refund is already bound to another attempt")
    const { destinationAccountId: _destination, ...observation } = o
    const status = ["pending", "succeeded", "failed", "canceled"].includes(o.status)
      ? (o.status as "pending" | "succeeded" | "failed" | "canceled")
      : "review"
    if (
      row.observation?.status === "succeeded" &&
      !["succeeded", "failed", "canceled"].includes(o.status)
    )
      return { applied: false, reason: "terminal_regression" }
    const changed = !same(row.observation, observation)
    await ctx.db.patch(row._id, {
      refundId: o.refundId,
      status,
      observation,
      observationVersion: args.expectedVersion,
      settledAmountCents: status === "succeeded" ? o.amount : 0,
      updatedAt: Date.now(),
    })
    const updated = await ctx.db.get(row._id)
    if (!updated) throwError(ErrorCode.NOT_FOUND, "Refund attempt is missing")
    if (changed)
      await ctx.db.insert("seatRefundObservations", {
        attemptId: row._id,
        bookingId: row.bookingId,
        version: args.expectedVersion,
        observation,
        observedAt: Date.now(),
      })
    const review = await ctx.db
      .query("seatSettlementReviews")
      .withIndex("by_attempt", (q) => q.eq("attemptId", row._id))
      .unique()
    if (
      ["failed", "canceled", "review"].includes(status) ||
      row.source === "external" ||
      (review && changed)
    )
      await hold(
        ctx,
        updated,
        status === "failed" || status === "canceled"
          ? "Refund failed or canceled; host settlement requires review"
          : "Refund settlement requires operator review"
      )
    const all = await ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_payment_intent", (q) => q.eq("paymentIntentId", row.paymentIntentId))
      .collect()
    if (all.reduce((n, attempt) => n + attempt.settledAmountCents, 0) > row.capturedAmountCents)
      await hold(ctx, updated, "Observed refund totals exceed captured amount")
    if (changed) await notifyRefundOutcome(ctx, row, status)
    await updateBooking(ctx, row.bookingId)
    return { applied: true }
  },
})

export const markSubmissionError = internalMutation({
  args: { attemptId: v.id("seatRefundAttempts"), message: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attemptId)
    if (!row) throwError(ErrorCode.NOT_FOUND, "Seat refund attempt not found")
    text(args.message, "Provider error summary")
    if (row.observation) return
    await ctx.db.patch(row._id, {
      status: "review",
      providerError: args.message,
      updatedAt: Date.now(),
    })
    await hold(
      ctx,
      { ...row, status: "review" },
      "Refund request outcome is unknown; reconcile before any retry"
    )
    await audit(ctx, row, "seat_refund_submission_unknown", { message: args.message })
    await updateBooking(ctx, row.bookingId)
  },
})

export const getAttempt = internalQuery({
  args: { attemptId: v.id("seatRefundAttempts") },
  handler: (ctx, args) => ctx.db.get(args.attemptId),
})
export const getByPaymentIntent = internalQuery({
  args: { paymentIntentId: v.string() },
  handler: (ctx, args) =>
    ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_payment_intent", (q) => q.eq("paymentIntentId", args.paymentIntentId))
      .collect(),
})

export async function seatRefundSummary(ctx: QueryCtx, bookingId: Id<"seatBookings">) {
  const rows = await ctx.db
    .query("seatRefundAttempts")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect()
  const reviews = await ctx.db
    .query("seatSettlementReviews")
    .withIndex("by_booking", (q) => q.eq("bookingId", bookingId))
    .collect()
  return {
    requestedAmountCents: rows.reduce((n, row) => n + row.requestedAmountCents, 0),
    settledAmountCents: rows.reduce((n, row) => n + row.settledAmountCents, 0),
    requiresReview: reviews.some((row) => row.status === "held"),
    attempts: rows.map((row) => ({
      phase: row.phase,
      status: row.status,
      requestedAmountCents: row.requestedAmountCents,
      settledAmountCents: row.settledAmountCents,
      currency: row.currency,
      updatedAt: row.updatedAt,
    })),
  }
}
export const participantStatus = query({
  args: { bookingId: v.id("seatBookings") },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
    await requireSeatAccountAvailable(ctx, identity.subject)
    const booking = await ctx.db.get(args.bookingId)
    if (!booking) return null
    if (
      booking.driverId !== identity.subject &&
      booking.hostUserId !== identity.subject &&
      !(await isSeatCapability(ctx, booking.teamId, identity.subject, "view")) &&
      !(await isSeatOperator(ctx))
    )
      throwError(ErrorCode.FORBIDDEN, "Not authorized to view seat refund status")
    return seatRefundSummary(ctx, booking._id)
  },
})
async function operator(ctx: QueryCtx, viewerId: string) {
  const identity = await requireSeatOperator(ctx)
  if (identity.subject !== viewerId) throwError(ErrorCode.FORBIDDEN, "Operator account changed")
  return identity
}
export const operatorAccess = query({
  args: { viewerId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    return identity?.subject === args.viewerId && (await isSeatOperator(ctx))
  },
})
export const listReviews = query({
  args: { viewerId: v.string(), includeResolved: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await operator(ctx, args.viewerId)
    const rows = args.includeResolved
      ? await ctx.db.query("seatSettlementReviews").order("desc").take(200)
      : await ctx.db
          .query("seatSettlementReviews")
          .withIndex("by_status", (q) => q.eq("status", "held"))
          .order("desc")
          .take(200)
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        attempt: row.attemptId ? await ctx.db.get(row.attemptId) : null,
      }))
    )
  },
})
export const loadReview = internalQuery({
  args: { reviewId: v.id("seatSettlementReviews") },
  handler: async (ctx, args) => {
    const review = await ctx.db.get(args.reviewId)
    return review
      ? { review, attempt: review.attemptId ? await ctx.db.get(review.attemptId) : null }
      : null
  },
})

export const recordSettlementEvidence = internalMutation({
  args: {
    reviewId: v.id("seatSettlementReviews"),
    expectedRevision: v.number(),
    expectedRefundVersion: v.number(),
    evidence: settlementEvidence,
  },
  handler: async (ctx, args) => {
    const review = await ctx.db.get(args.reviewId)
    if (!review) throwError(ErrorCode.NOT_FOUND, "Seat settlement review not found")
    const row = review.attemptId ? await ctx.db.get(review.attemptId) : null
    if (
      !row ||
      review.revision !== args.expectedRevision ||
      row.observationVersion !== args.expectedRefundVersion ||
      row.syncVersion !== row.observationVersion
    )
      throwError(ErrorCode.CONFLICT, "Refund state changed; refresh review")
    const e = args.evidence
    if (
      !row.observation ||
      e.stripeChargeId !== row.chargeId ||
      e.stripePaymentIntentId !== row.paymentIntentId ||
      e.destinationAccountId !== row.destinationAccountId ||
      e.currency !== row.currency ||
      e.capturedAmount !== row.capturedAmountCents ||
      !e.refunds.some((o) => o.refundId === row.refundId && same(o, row.observation))
    )
      throwError(ErrorCode.CONFLICT, "Provider evidence does not match the refund")
    if (
      !Number.isFinite(e.observedAt) ||
      e.observedAt > Date.now() ||
      Date.now() - e.observedAt > 60_000
    )
      throwError(ErrorCode.CONFLICT, "Settlement evidence is stale; refresh provider state")
    const observed = (
      await ctx.db
        .query("seatRefundAttempts")
        .withIndex("by_payment_intent", (q) => q.eq("paymentIntentId", row.paymentIntentId))
        .collect()
    ).filter((a) => a.observation)
    if (
      e.refunds.length !== observed.length ||
      e.refunds.some((o) => !observed.some((a) => same(a.observation, o)))
    )
      throwError(ErrorCode.CONFLICT, "Other refund observations changed; refresh provider state")
    const changed = !same(review.evidence && { ...review.evidence, observedAt: 0 }, {
      ...e,
      observedAt: 0,
    })
    await ctx.db.patch(review._id, {
      evidence: e,
      evidenceRefundVersion: row.observationVersion,
      status: changed ? "held" : review.status,
      ...(changed ? { resolvedBy: undefined, resolvedAt: undefined } : {}),
      revision: review.revision + (changed ? 1 : 0),
      updatedAt: Date.now(),
    })
    return review._id
  },
})
export const resolveReview = mutation({
  args: {
    viewerId: v.string(),
    reviewId: v.id("seatSettlementReviews"),
    expectedRevision: v.number(),
    evidenceRef: v.string(),
    notes: v.string(),
    disposition: v.union(
      v.literal("keep_held"),
      v.literal("allocation_verified"),
      v.literal("preparation_verified")
    ),
  },
  handler: async (ctx, args) => {
    const actor = await operator(ctx, args.viewerId)
    text(args.evidenceRef, "Evidence reference")
    text(args.notes, "Operator notes")
    const review = await ctx.db.get(args.reviewId)
    if (!review) throwError(ErrorCode.NOT_FOUND, "Seat settlement review not found")
    const row = review.attemptId ? await ctx.db.get(review.attemptId) : null
    if (review.revision !== args.expectedRevision)
      throwError(ErrorCode.CONFLICT, "Review changed; refresh before resolution")
    if (args.disposition === "preparation_verified") await assertPreparationResolution(ctx, review)
    const resolved = args.disposition !== "keep_held"
    const e = review.evidence
    if (
      args.disposition === "allocation_verified" &&
      (!(row && e) ||
        review.evidenceRefundVersion !== row.observationVersion ||
        row.syncVersion !== row.observationVersion ||
        e.observedAt > Date.now() ||
        Date.now() - e.observedAt > 60_000 ||
        !e.bindingVerified ||
        !e.allocationVerifiable ||
        e.differenceCents !== 0 ||
        !["succeeded", "failed", "canceled"].includes(row.observation?.status ?? ""))
    )
      throwError(
        ErrorCode.CONFLICT,
        "Verified current allocation evidence is required; review remains held"
      )
    await ctx.db.patch(review._id, {
      status: resolved ? "resolved" : "held",
      evidenceRef: args.evidenceRef,
      notes: args.notes,
      revision: review.revision + 1,
      resolvedBy: resolved ? actor.subject : undefined,
      resolvedAt: resolved ? Date.now() : undefined,
      updatedAt: Date.now(),
    })
    if (row)
      await audit(ctx, row, "seat_settlement_review_disposition", {
        actor: actor.subject,
        reviewId: review._id,
        disposition: args.disposition,
        evidenceRef: args.evidenceRef,
        notes: args.notes,
        revision: review.revision,
      })
    if (!row)
      await ctx.db.insert("auditLogs", {
        entityType: "seat_booking",
        entityId: review.bookingId,
        userId: actor.subject,
        action: "seat_refund_preparation_review_note",
        metadata: { reviewId: review._id, evidenceRef: args.evidenceRef, notes: args.notes },
        timestamp: Date.now(),
      })
    await updateBooking(ctx, review.bookingId)
    return review._id
  },
})

/** Provider-read/binding errors remain durable before a charge can be verified. */
export const recordPreparationError = internalMutation({
  args: {
    bookingId: v.id("seatBookings"),
    phase: phaseValidator,
    paymentIntentId: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    text(args.message, "Preparation error summary")
    const booking = await ctx.db.get(args.bookingId)
    if (!booking) throwError(ErrorCode.NOT_FOUND, "Seat booking not found")
    const pi =
      args.phase === "deposit"
        ? booking.stripeDepositPaymentIntentId
        : booking.stripeBalancePaymentIntentId
    if (pi !== args.paymentIntentId)
      throwError(ErrorCode.CONFLICT, "Preparation error does not match seat payment")
    const existing = (
      await ctx.db
        .query("seatSettlementReviews")
        .withIndex("by_booking", (q) => q.eq("bookingId", args.bookingId))
        .collect()
    ).find(
      (r) => !r.attemptId && r.phase === args.phase && r.paymentIntentId === args.paymentIntentId
    )
    const now = Date.now()
    let id = existing?._id
    if (existing)
      await ctx.db.patch(existing._id, {
        status: "held",
        preparationEvidence: undefined,
        resolvedAt: undefined,
        resolvedBy: undefined,
        reason: args.message,
        revision: existing.revision + 1,
        updatedAt: now,
      })
    else
      id = await ctx.db.insert("seatSettlementReviews", {
        bookingId: booking._id,
        teamId: booking.teamId,
        sellerId: booking.hostUserId,
        driverId: booking.driverId,
        phase: args.phase,
        paymentIntentId: args.paymentIntentId,
        status: "held",
        refundStatus: "unverified",
        reason: args.message,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      })
    await ctx.db.insert("auditLogs", {
      entityType: "seat_booking",
      entityId: booking._id,
      action: "seat_refund_preparation_failed",
      metadata: {
        reviewId: id,
        phase: args.phase,
        paymentIntentId: args.paymentIntentId,
        message: args.message,
      },
      timestamp: now,
    })
    await updateBooking(ctx, booking._id)
    return id
  },
})

/** Action-safe authorization boundary; Convex propagates the signed caller. */
export const assertOperator = internalQuery({
  args: { viewerId: v.string() },
  handler: async (ctx, args) => {
    const actor = await operator(ctx, args.viewerId)
    return { subject: actor.subject }
  },
})

function freshPreparation(e: { observedAt: number; bindingVerified: boolean }) {
  return (
    e.bindingVerified &&
    Number.isFinite(e.observedAt) &&
    e.observedAt <= Date.now() &&
    Date.now() - e.observedAt <= 60_000
  )
}
async function preparationAttempts(
  ctx: QueryCtx,
  review: Doc<"seatSettlementReviews">,
  refundIds: string[]
) {
  const attempts = await ctx.db
    .query("seatRefundAttempts")
    .withIndex("by_payment_intent", (q) => q.eq("paymentIntentId", review.paymentIntentId))
    .collect()
  if (
    attempts.some(
      (row) =>
        row.bookingId !== review.bookingId ||
        row.phase !== review.phase ||
        !row.refundId ||
        !row.observation ||
        row.syncVersion !== row.observationVersion ||
        ["requested", "pending", "review"].includes(row.status)
    )
  )
    throwError(
      ErrorCode.CONFLICT,
      "Unknown or pending refund attempts require reconciliation before preparation clearance"
    )
  const known = attempts.flatMap((row) => (row.refundId ? [row.refundId] : []))
  if (
    new Set(refundIds).size !== refundIds.length ||
    known.length !== refundIds.length ||
    refundIds.some((id) => !known.includes(id))
  )
    throwError(ErrorCode.CONFLICT, "Provider refunds are not completely bound to the ledger")
  return attempts
}
async function assertPreparationResolution(ctx: QueryCtx, review: Doc<"seatSettlementReviews">) {
  const e = review.preparationEvidence
  if (review.attemptId || !e || !freshPreparation(e))
    throwError(ErrorCode.CONFLICT, "Fresh verified preparation evidence is required")
  const booking = await bookingBinding(ctx, {
    bookingId: review.bookingId,
    phase: review.phase,
    paymentIntentId: e.paymentIntentId,
    chargeId: e.chargeId,
    destinationAccountId: e.destinationAccountId,
    capturedAmountCents: e.capturedAmountCents,
    currency: e.currency,
  })
  if (booking._id !== review.bookingId || e.paymentIntentId !== review.paymentIntentId)
    throwError(ErrorCode.CONFLICT, "Preparation evidence payment changed")
  await preparationAttempts(ctx, review, e.refundIds)
}
export const recordPreparationEvidence = internalMutation({
  args: {
    reviewId: v.id("seatSettlementReviews"),
    expectedRevision: v.number(),
    evidence: preparationEvidence,
  },
  handler: async (ctx, args) => {
    const review = await ctx.db.get(args.reviewId)
    if (!review || review.attemptId)
      throwError(ErrorCode.CONFLICT, "Preparation review without an attempt is required")
    if (review.revision !== args.expectedRevision)
      throwError(ErrorCode.CONFLICT, "Preparation review changed; refresh")
    const e = args.evidence
    if (!freshPreparation(e) || e.paymentIntentId !== review.paymentIntentId)
      throwError(ErrorCode.CONFLICT, "Fresh verified preparation evidence is required")
    await bookingBinding(ctx, {
      bookingId: review.bookingId,
      phase: review.phase,
      paymentIntentId: e.paymentIntentId,
      chargeId: e.chargeId,
      destinationAccountId: e.destinationAccountId,
      capturedAmountCents: e.capturedAmountCents,
      currency: e.currency,
    })
    const attempts = await preparationAttempts(ctx, review, e.refundIds)
    if (
      attempts.some(
        (row) =>
          row.chargeId !== e.chargeId ||
          row.destinationAccountId !== e.destinationAccountId ||
          row.currency !== e.currency ||
          row.capturedAmountCents !== e.capturedAmountCents
      )
    )
      throwError(ErrorCode.CONFLICT, "Preparation refund identity does not match provider evidence")
    await ctx.db.patch(review._id, {
      preparationEvidence: e,
      status: "held",
      revision: review.revision + 1,
      updatedAt: Date.now(),
      resolvedBy: undefined,
      resolvedAt: undefined,
    })
    return review._id
  },
})

/** Invalidate every old proof atomically before the operator's provider GETs. */
export const beginReviewRefresh = internalMutation({
  args: {
    reviewId: v.id("seatSettlementReviews"),
    expectedRevision: v.number(),
    viewerId: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await operator(ctx, args.viewerId)
    const review = await ctx.db.get(args.reviewId)
    if (!review) throwError(ErrorCode.NOT_FOUND, "Seat settlement review not found")
    if (review.revision !== args.expectedRevision)
      throwError(ErrorCode.CONFLICT, "Review changed; refresh before reading provider state")
    const revision = review.revision + 1
    await ctx.db.patch(review._id, {
      status: "held",
      revision,
      evidence: undefined,
      evidenceRefundVersion: undefined,
      preparationEvidence: undefined,
      resolvedBy: undefined,
      resolvedAt: undefined,
      updatedAt: Date.now(),
    })
    await ctx.db.insert("auditLogs", {
      entityType: "seat_booking",
      entityId: review.bookingId,
      userId: actor.subject,
      action: "seat_settlement_refresh_started",
      metadata: { reviewId: review._id, priorRevision: review.revision, revision },
      timestamp: Date.now(),
    })
    await updateBooking(ctx, review.bookingId)
    return { reviewId: review._id, revision }
  },
})

/** Cancel this team's participation only; other teams and financial holds are untouched. */
export const cancelTeamEvent = mutation({
  args: { teamId: v.id("teams"), raceEventId: v.id("raceEvents"), reason: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
    text(args.reason, "Event cancellation reason")
    if (!(await isSeatOperator(ctx)))
      await requireSeatCapability(ctx, args.teamId, identity.subject, "manage")
    const team = await ctx.db.get(args.teamId)
    if (!team) throwError(ErrorCode.NOT_FOUND, "Team not found")
    const event = await ctx.db.get(args.raceEventId)
    const today = new Date().toISOString().slice(0, 10)
    if (
      !(
        isEnduranceRaceEvent(event) &&
        EVENT_LOCAL_DATE.test(event.startDate) &&
        parseLocalDate(event.startDate)
      ) ||
      event.startDate <= today
    )
      throwError(
        ErrorCode.CONFLICT,
        "Only a future event can use team-event cancellation; review started or uncertain events individually"
      )
    const [bookings, offerings] = await Promise.all([
      ctx.db
        .query("seatBookings")
        .withIndex("by_event", (q) => q.eq("raceEventId", args.raceEventId))
        .filter((q) => q.eq(q.field("teamId"), args.teamId))
        .take(201),
      ctx.db
        .query("seatOfferings")
        .withIndex("by_event", (q) => q.eq("raceEventId", args.raceEventId))
        .filter((q) => q.eq(q.field("teamId"), args.teamId))
        .take(201),
    ])
    if (bookings.length > 200 || offerings.length > 200)
      throwError(
        ErrorCode.CONFLICT,
        "Event cancellation exceeds the 200-record review limit; no changes were applied"
      )
    await ctx.runMutation(internal.paidSeatInventory.cancelTeamEvent, {
      ...args,
      actorId: identity.subject,
    })
    const now = Date.now()
    for (const offering of offerings)
      if (offering.isActive) await ctx.db.patch(offering._id, { isActive: false, updatedAt: now })
    const open = new Set(["pending", "waitlisted", "approved", "deposit_paid", "confirmed"])
    const canceled: Id<"seatBookings">[] = []
    const refundRequested: Id<"seatBookings">[] = []
    for (const booking of bookings) {
      if (!open.has(booking.status)) continue
      await ctx.db.patch(booking._id, {
        status: "cancelled",
        cancellationReason: args.reason,
        updatedAt: now,
      })
      canceled.push(booking._id)
      const captured = [
        booking.stripeDepositPaymentIntentId &&
          (booking.depositPaymentStatus === "paid" || booking.depositPaymentStatus === "refunded"),
        booking.stripeBalancePaymentIntentId &&
          (booking.balancePaymentStatus === "paid" || booking.balancePaymentStatus === "refunded"),
      ].some(Boolean)
      if (captured) {
        await reserveAccountOperation(
          ctx,
          `seat-cancellation-refund:${booking._id}`,
          [booking.driverId, booking.hostUserId],
          true
        )
        await ctx.runMutation(internal.seatRefunds.planRefund, {
          bookingId: booking._id,
          percentage: 100,
          reason: args.reason,
        })
        await ctx.scheduler.runAfter(0, internal.seatPayments.refundSeatBooking, {
          bookingId: booking._id,
          reason: args.reason,
          refundPercentage: 100,
        })
        refundRequested.push(booking._id)
      }
      await ctx.scheduler.runAfter(0, internal.notifications.createNotification, {
        userId: booking.driverId,
        type: "seat_cancelled",
        title: "Team event seat canceled",
        message: captured
          ? "The team canceled this event seat. A full refund has been requested; funds are not confirmed returned until the provider outcome is reconciled."
          : "The team canceled this event seat. No payment refund is required for this unpaid request.",
        link: "/trips",
        metadata: { bookingId: booking._id },
      })
    }
    if (canceled.length || offerings.some((offering) => offering.isActive))
      await ctx.db.insert("auditLogs", {
        entityType: "seat_booking",
        entityId: args.teamId,
        userId: identity.subject,
        action: "seat_team_event_canceled",
        metadata: {
          teamId: args.teamId,
          raceEventId: args.raceEventId,
          reason: args.reason,
          canceledBookingIds: canceled,
          refundRequestedBookingIds: refundRequested,
          closedOfferingIds: offerings
            .filter((offering) => offering.isActive)
            .map((offering) => offering._id),
        },
        timestamp: now,
      })
    return { canceledBookingIds: canceled, refundRequestedBookingIds: refundRequested }
  },
})
