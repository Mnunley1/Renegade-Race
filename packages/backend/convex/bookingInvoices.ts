import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { ErrorCode, throwError } from "./errors"
import { publicDisplayName } from "./userProfile"
import { formatVehicleTitle } from "./vehicleYear"

export const bookingTypeValidator = v.union(v.literal("rental"), v.literal("coaching"))
export const bookingLinkValidator = v.object({
  type: bookingTypeValidator,
  id: v.string(),
  purpose: v.literal("additional"),
})
export type InvoiceBookingLink = { type: "rental" | "coaching"; id: string; purpose: "additional" }
type ReadCtx = Pick<QueryCtx, "db">
type Line = { description: string; quantity: number; unitAmount: number; amount: number }
export type DraftPayload = {
  recipientId: string
  senderTeamId?: Id<"teams">
  title: string
  description?: string
  lineItems: Line[]
  taxAmount?: number
  discountAmount?: number
  paymentMethods: string[]
  relatedEntity?: { type: string; id: string }
  bookingLink?: InvoiceBookingLink
  depositVehicleId?: Id<"vehicles">
  dueDate?: string
  notes?: string
}
const ACTIVE_STATUSES = new Set([
  "draft",
  "sent",
  "viewed",
  "payment_pending",
  "processing",
  "overdue",
])
const CONSUMED_STATUSES = new Set(["paid", "refunded"])
const SPACE = /\s+/g
export const BOOKING_OPTION_CANDIDATE_LIMIT = 200
export const BOOKING_INVOICE_HISTORY_LIMIT = 100
export type BookingInvoiceContext = {
  type: "rental" | "coaching"
  id: string
  title: string
  recipientId: string
  recipientName: string
  startDate: string
  endDate: string
  status: string
  paymentStatus?: string
  baseAmount: number
  canDraft: boolean
  canSendAdditional: boolean
  eligibilityReason?: string
  managementHref: string
  checkoutHref: string
  relatedInvoices: {
    _id: Id<"invoices">
    title: string
    status: Doc<"invoices">["status"]
    total: number
  }[]
}
type BookingSource = Omit<
  BookingInvoiceContext,
  "canDraft" | "canSendAdditional" | "relatedInvoices" | "recipientName"
> & { senderId: string; key: string }

function key(link: Pick<InvoiceBookingLink, "type" | "id">) {
  return `${link.type}:${link.id}`
}
function text(value: string) {
  return value.normalize("NFKC").trim().replace(SPACE, " ").toLowerCase()
}
async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value))
  )
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")
}
export function chargeFingerprint(
  link: InvoiceBookingLink,
  fields: { lineItems: Line[]; taxAmount?: number; discountAmount?: number }
) {
  const lines = fields.lineItems
    .map((item) => [text(item.description), item.quantity, item.unitAmount, item.amount])
    .map((item) => JSON.stringify(item))
    .sort()
  return digest([
    "additional-charge-v1",
    key(link),
    "usd",
    lines,
    fields.taxAmount ?? 0,
    fields.discountAmount ?? 0,
  ])
}
export function draftFingerprint(fields: DraftPayload) {
  return digest([
    "invoice-request-v1",
    fields.recipientId,
    fields.senderTeamId ?? null,
    fields.title.trim(),
    fields.description?.trim() || null,
    fields.lineItems.map((item) => [
      item.description.trim(),
      item.quantity,
      item.unitAmount,
      item.amount,
    ]),
    fields.taxAmount ?? 0,
    fields.discountAmount ?? 0,
    [...fields.paymentMethods].sort(),
    fields.relatedEntity ? [fields.relatedEntity.type, fields.relatedEntity.id] : null,
    fields.bookingLink
      ? [fields.bookingLink.type, fields.bookingLink.id, fields.bookingLink.purpose]
      : null,
    fields.depositVehicleId ?? null,
    fields.dueDate ?? null,
    fields.notes ?? null,
  ])
}
export function canonicalRelated(link: InvoiceBookingLink) {
  return { type: link.type, id: link.id }
}
export function hasLegacyBookingReference(
  invoice: Pick<Doc<"invoices">, "relatedEntity" | "bookingLink">
) {
  return (
    !invoice.bookingLink &&
    (invoice.relatedEntity?.type === "rental" || invoice.relatedEntity?.type === "coaching")
  )
}
export function validateLinkedMetadata(
  fields: Pick<DraftPayload, "bookingLink" | "relatedEntity" | "senderTeamId" | "depositVehicleId">
) {
  if (!fields.bookingLink) {
    if (fields.relatedEntity?.type === "rental" || fields.relatedEntity?.type === "coaching")
      throwError(ErrorCode.INVALID_INPUT, "Choose a booking to create an additional-charge invoice")
    return
  }
  if (fields.senderTeamId || fields.depositVehicleId)
    throwError(
      ErrorCode.INVALID_INPUT,
      "Booking extras cannot add a team sender or a second booking deposit"
    )
  if (
    fields.relatedEntity &&
    (fields.relatedEntity.type !== fields.bookingLink.type ||
      fields.relatedEntity.id !== fields.bookingLink.id)
  )
    throwError(ErrorCode.INVALID_INPUT, "Invoice booking connection cannot be changed")
}

async function source(
  ctx: ReadCtx,
  link: Pick<InvoiceBookingLink, "type" | "id">
): Promise<BookingSource | null> {
  let senderId: string,
    recipientId: string,
    title: string,
    startDate: string,
    endDate: string,
    status: string,
    paymentStatus: string | undefined,
    baseAmount: number,
    reviewReason: string | undefined
  if (link.type === "rental") {
    const id = ctx.db.normalizeId("reservations", link.id)
    const booking = id ? await ctx.db.get(id) : null
    if (!booking) return null
    senderId = booking.ownerId
    recipientId = booking.renterId
    startDate = booking.startDate
    endDate = booking.endDate
    status = booking.status
    paymentStatus = booking.paymentStatus
    baseAmount = booking.totalAmount
    const vehicle = await ctx.db.get(booking.vehicleId)
    title = vehicle ? formatVehicleTitle(vehicle) : "Rental booking"
    if (booking.paymentId) {
      const payment = await ctx.db.get(booking.paymentId)
      if (
        !payment ||
        payment.reservationId !== booking._id ||
        payment.ownerId !== senderId ||
        payment.renterId !== recipientId ||
        payment.currency !== "usd" ||
        !["succeeded", "partially_refunded"].includes(payment.status) ||
        payment.settlementReviewStatus === "held"
      )
        reviewReason = "The booking payment needs review before additional charges can be sent"
    }
  } else {
    const id = ctx.db.normalizeId("coachingBookings", link.id)
    const booking = id ? await ctx.db.get(id) : null
    if (!booking) return null
    senderId = booking.coachUserId
    recipientId = booking.renterId
    startDate = booking.startDate
    endDate = booking.endDate
    status = booking.status
    paymentStatus = booking.paymentStatus
    baseAmount = booking.totalAmount
    const coach = await ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", senderId))
      .first()
    title = coach ? `Coaching with ${publicDisplayName(coach)}` : "Coaching booking"
  }
  let eligibilityReason = reviewReason
  if (!["confirmed", "completed"].includes(status)) {
    eligibilityReason = "Additional charges can be sent after this booking is paid and confirmed"
  } else if (paymentStatus !== "paid") {
    eligibilityReason =
      "Pay the original booking through its normal checkout before sending additional charges"
  }
  return {
    type: link.type,
    id: link.id,
    key: key(link),
    senderId,
    recipientId,
    title,
    startDate,
    endDate,
    status,
    paymentStatus,
    baseAmount,
    eligibilityReason,
    managementHref:
      link.type === "rental" ? `/host/reservations?reservationId=${link.id}` : "/coach/dashboard",
    checkoutHref:
      link.type === "rental"
        ? `/checkout/pay?reservationId=${link.id}`
        : `/checkout/pay-coaching?bookingId=${link.id}`,
  }
}
export async function bookingSourceForSender(
  ctx: ReadCtx,
  link: InvoiceBookingLink,
  senderId: string,
  recipientId: string
) {
  const booking = await source(ctx, link)
  if (!booking) throwError(ErrorCode.NOT_FOUND, "Booking not found")
  if (booking.senderId !== senderId || booking.recipientId !== recipientId)
    throwError(ErrorCode.FORBIDDEN, "Only the booking provider can invoice its actual renter")
  return booking
}
async function relatedInvoices(ctx: ReadCtx, booking: BookingSource) {
  const [canonical, legacy] = await Promise.all([
    ctx.db
      .query("invoices")
      .withIndex("by_booking", (q) => q.eq("bookingKey", booking.key))
      .take(BOOKING_INVOICE_HISTORY_LIMIT + 1),
    ctx.db
      .query("invoices")
      .withIndex("by_sender_related", (q) =>
        q
          .eq("senderId", booking.senderId)
          .eq("relatedEntity.type", booking.type)
          .eq("relatedEntity.id", booking.id)
      )
      .take(BOOKING_INVOICE_HISTORY_LIMIT + 1),
  ])
  return {
    rows: [
      ...new Map([...canonical, ...legacy].map((invoice) => [invoice._id, invoice])).values(),
    ].filter((invoice) => invoice.senderId === booking.senderId),
    overflow:
      canonical.length > BOOKING_INVOICE_HISTORY_LIMIT ||
      legacy.length > BOOKING_INVOICE_HISTORY_LIMIT,
  }
}
export async function invoiceBookingContext(
  ctx: ReadCtx,
  link: Pick<InvoiceBookingLink, "type" | "id">,
  viewer: string
): Promise<BookingInvoiceContext | null> {
  const booking = await source(ctx, link)
  if (!booking) return null
  if (viewer !== booking.senderId && viewer !== booking.recipientId)
    throwError(ErrorCode.FORBIDDEN, "Not authorized to view this booking")
  const [recipient, history] = await Promise.all([
    ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", booking.recipientId))
      .first(),
    relatedInvoices(ctx, booking),
  ])
  const rows = history.rows
  const legacyConflict = rows.some(
    (invoice) =>
      hasLegacyBookingReference(invoice) &&
      (ACTIVE_STATUSES.has(invoice.status) || CONSUMED_STATUSES.has(invoice.status))
  )
  const { senderId, key: _key, ...context } = booking
  let eligibilityReason = booking.eligibilityReason
  if (history.overflow) {
    eligibilityReason = "Booking invoice history needs review before additional charges can be sent"
  } else if (legacyConflict) {
    eligibilityReason =
      "An existing booking-related invoice needs review before another charge can be sent"
  }
  return {
    ...context,
    recipientName: recipient ? publicDisplayName(recipient) : "Renter",
    canDraft: viewer === senderId,
    canSendAdditional: !eligibilityReason,
    eligibilityReason,
    relatedInvoices: rows
      .filter((invoice) => invoice.recipientId === booking.recipientId || viewer === senderId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20)
      .map((invoice) => ({
        _id: invoice._id,
        title: invoice.title,
        status: invoice.status,
        total: invoice.total,
      })),
  }
}

export async function reusableBookingInvoice(
  ctx: ReadCtx,
  booking: BookingSource,
  fingerprint: string,
  exclude?: Id<"invoices">
) {
  const history = await relatedInvoices(ctx, booking)
  if (history.overflow)
    throwError(ErrorCode.CONFLICT, "Booking invoice history needs review before another charge")
  const rows = history.rows.filter((invoice) => invoice._id !== exclude)
  if (
    rows.some(
      (invoice) =>
        hasLegacyBookingReference(invoice) &&
        (ACTIVE_STATUSES.has(invoice.status) || CONSUMED_STATUSES.has(invoice.status))
    )
  )
    throwError(
      ErrorCode.CONFLICT,
      "An existing booking-related invoice needs review before another invoice can be created"
    )
  const same = rows.find(
    (invoice) =>
      invoice.bookingLink &&
      invoice.bookingChargeFingerprint === fingerprint &&
      (ACTIVE_STATUSES.has(invoice.status) || CONSUMED_STATUSES.has(invoice.status))
  )
  if (same) return same
  if (rows.some((invoice) => ACTIVE_STATUSES.has(invoice.status)))
    throwError(
      ErrorCode.CONFLICT,
      "This booking already has an active additional-charge invoice. Open that invoice instead"
    )
  return null
}
export async function assertBookingInvoiceReady(ctx: ReadCtx, invoice: Doc<"invoices">) {
  if (hasLegacyBookingReference(invoice))
    throwError(
      ErrorCode.INVALID_STATUS,
      "This legacy booking-related invoice needs review before payment"
    )
  if (!invoice.bookingLink) return
  validateLinkedMetadata(invoice)
  const booking = await bookingSourceForSender(
    ctx,
    invoice.bookingLink,
    invoice.senderId,
    invoice.recipientId
  )
  if (booking.eligibilityReason) throwError(ErrorCode.INVALID_STATUS, booking.eligibilityReason)
  if (
    invoice.bookingKey !== booking.key ||
    !invoice.bookingChargeFingerprint ||
    invoice.bookingChargeFingerprint !== (await chargeFingerprint(invoice.bookingLink, invoice))
  )
    throwError(ErrorCode.INVALID_STATUS, "The invoice booking connection or charge needs review")
  const duplicate = await reusableBookingInvoice(
    ctx,
    booking,
    invoice.bookingChargeFingerprint,
    invoice._id
  )
  if (duplicate) throwError(ErrorCode.CONFLICT, "This booking charge already has an invoice")
}

export function validateRequestKey(value: string | undefined, required: boolean) {
  if (value === undefined) {
    if (required)
      throwError(ErrorCode.INVALID_INPUT, "A stable request key is required for booking invoices")
    return
  }
  if (value.length < 8 || value.length > 128 || value !== value.trim())
    throwError(ErrorCode.INVALID_INPUT, "Invalid invoice request key")
}
export async function retryDraft(
  ctx: ReadCtx,
  senderId: string,
  requestKey: string,
  requestFingerprint: string
) {
  const request = await ctx.db
    .query("invoiceDraftRequests")
    .withIndex("by_sender_request", (q) => q.eq("senderId", senderId).eq("requestKey", requestKey))
    .unique()
  if (!request) return null
  const invoice = await ctx.db.get(request.invoiceId)
  if (
    !invoice ||
    invoice.senderId !== senderId ||
    request.requestFingerprint !== requestFingerprint ||
    request.invoiceFingerprint !== (await draftFingerprint(invoice))
  )
    throwError(
      ErrorCode.CONFLICT,
      "This invoice request changed. Review the existing invoice before retrying"
    )
  return invoice._id
}
export async function recordDraftRequest(
  ctx: MutationCtx,
  request: { senderId: string; requestKey: string; requestFingerprint: string },
  invoice: Doc<"invoices">
) {
  const { senderId, requestKey, requestFingerprint } = request
  await ctx.db.insert("invoiceDraftRequests", {
    senderId,
    requestKey,
    requestFingerprint,
    invoiceFingerprint: await draftFingerprint(invoice),
    invoiceId: invoice._id,
    createdAt: Date.now(),
  })
}
export async function bookingContextForInvoice(
  ctx: ReadCtx,
  invoice: Doc<"invoices">,
  viewer: string
) {
  const related = invoice.relatedEntity
  const link =
    invoice.bookingLink ??
    (related && (related.type === "rental" || related.type === "coaching")
      ? { type: related.type, id: related.id }
      : null)
  if (!link) return null
  try {
    return await invoiceBookingContext(ctx, link, viewer)
  } catch {
    return null
  }
}

export async function listBookingInvoiceOptions(
  ctx: ReadCtx,
  senderId: string,
  search?: string,
  limit = 20
) {
  const capped = Math.max(1, Math.min(Number.isFinite(limit) ? Math.floor(limit) : 20, 20))
  const [rentals, coaching] = await Promise.all([
    ctx.db
      .query("reservations")
      .withIndex("by_owner", (q) => q.eq("ownerId", senderId))
      .order("desc")
      .take(BOOKING_OPTION_CANDIDATE_LIMIT),
    ctx.db
      .query("coachingBookings")
      .withIndex("by_coach_user", (q) => q.eq("coachUserId", senderId))
      .order("desc")
      .take(BOOKING_OPTION_CANDIDATE_LIMIT),
  ])
  const candidates = [
    ...rentals.map((booking) => ({
      type: "rental" as const,
      id: booking._id,
      createdAt: booking.createdAt,
    })),
    ...coaching.map((booking) => ({
      type: "coaching" as const,
      id: booking._id,
      createdAt: booking.createdAt,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt)
  const result: BookingInvoiceContext[] = []
  const term = search?.trim().toLowerCase()
  for (const candidate of candidates) {
    const booking = await source(ctx, candidate)
    if (!booking) continue
    const recipient = await ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", booking.recipientId))
      .first()
    const recipientName = recipient ? publicDisplayName(recipient) : "Renter"
    if (
      term &&
      ![booking.title, recipientName, booking.startDate, booking.endDate, booking.status]
        .join(" ")
        .toLowerCase()
        .includes(term)
    )
      continue
    const context = await invoiceBookingContext(ctx, candidate, senderId)
    if (context) result.push(context)
    if (result.length >= capped) break
  }
  return result
}

export async function bookingInvoiceEligibilityError(ctx: ReadCtx, invoice: Doc<"invoices">) {
  if (!(invoice.bookingLink || hasLegacyBookingReference(invoice))) return
  try {
    await assertBookingInvoiceReady(ctx, invoice)
    return
  } catch {
    return "This booking invoice needs review or a paid, confirmed booking before it can be sent or paid."
  }
}
