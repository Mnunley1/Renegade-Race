import { v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { query, type QueryCtx } from "./_generated/server"
import { displayContext, displayText, isCurrentOffer } from "./paidSeatOffers"
import { offerInventorySummary } from "./paidSeatInventoryRules"
import {
  isSeatCapability,
  isSeatOperator,
  requireSeatAccountAvailable,
  requireSeatCapability,
} from "./seatAuthorization"
import { requireIdentity } from "./seatHelpers"
import { seatRefundSummary } from "./seatRefunds"

const LIMIT = 100

async function offerSummary(ctx: QueryCtx, offer: Doc<"paidSeatOffers">) {
  const version = offer.currentVersionId ? await ctx.db.get(offer.currentVersionId) : null
  const listing = version ? await ctx.db.get(version.listingVersionId) : null
  if (!version || version.offerId !== offer._id || !listing)
    throw new Error("Seat offer history is unavailable")
  const context = displayContext(listing.context)
  const inventory = await offerInventorySummary(ctx, offer._id)
  return {
    _id: offer._id,
    revision: offer.revision,
    driverAccountName: displayText(version.driverAccountName),
    status: offer.status,
    current: await isCurrentOffer(ctx, offer, version),
    teamName: context.teamName,
    eventName: context.eventName,
    eventStartDate: context.eventStartDate,
    eventEndDate: context.eventEndDate,
    carLabel: [context.carMake, context.carModel].filter(Boolean).join(" "),
    venue: context.venue,
    checkInAt: context.checkInAt,
    timeZone: context.timeZone,
    priceCents: version.quote.priceCents,
    cardFeeCents: version.quote.cardFeeCents,
    totalCents: version.quote.totalCents,
    inventory: {
      status: inventory.status,
      expiresAt: inventory.expiresAt,
      holdsInventory: inventory.holdsInventory,
    },
    updatedAt: offer.updatedAt,
    canSign: false as const,
    canPay: false as const,
  }
}

/** Explicit display projection: no provider identifiers, private messages or financial evidence. */
async function bookingSummary(ctx: QueryCtx, row: Doc<"seatBookings">, subject: string) {
  const [teamRow, event, car, conversations, refundSummary, driverAccount] = await Promise.all([
    ctx.db.get(row.teamId),
    ctx.db.get(row.raceEventId),
    ctx.db.get(row.teamCarId),
    ctx.db
      .query("conversations")
      .withIndex("by_seat_booking", (q) => q.eq("seatBookingId", row._id))
      .collect(),
    seatRefundSummary(ctx, row._id),
    ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", row.driverId))
      .unique(),
  ])
  const conversation = conversations.find(
    (c) =>
      c.isActive &&
      ((c.renterId === subject && !c.deletedByRenter) ||
        (c.ownerId === subject && !c.deletedByOwner))
  )
  return {
    _id: row._id,
    status: row.status,
    driverAccountName: driverAccount
      ? displayText(driverAccount.name).trim() || "Driver account"
      : "Driver account",
    teamName: teamRow ? displayText(teamRow.name) : "Team unavailable",
    eventName: event ? displayText(event.name) : "Event unavailable",
    carLabel: car
      ? [car.make, car.model].filter(Boolean).map(displayText).join(" ")
      : "Car unavailable",
    startDate: row.availableStartDate,
    endDate: row.availableEndDate,
    priceCents: row.priceCents,
    depositCents: row.depositCents,
    balanceCents: row.balanceCents,
    depositPaymentStatus: row.depositPaymentStatus,
    balancePaymentStatus: row.balancePaymentStatus,
    refundSummary,
    ...(conversation ? { conversationId: conversation._id } : {}),
    createdAt: row.createdAt,
    canSign: false as const,
    canPay: false as const,
  }
}

export const driver = query({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx)
    await requireSeatAccountAvailable(ctx, identity.subject)
    const [offers, bookings] = await Promise.all([
      ctx.db
        .query("paidSeatOffers")
        .withIndex("by_driver", (q) => q.eq("driverId", identity.subject))
        .order("desc")
        .take(LIMIT),
      ctx.db
        .query("seatBookings")
        .withIndex("by_driver", (q) => q.eq("driverId", identity.subject))
        .order("desc")
        .take(LIMIT),
    ])
    return {
      offers: await Promise.all(offers.map((offer) => offerSummary(ctx, offer))),
      bookings: await Promise.all(
        bookings.map((row) => bookingSummary(ctx, row, identity.subject))
      ),
      limit: LIMIT,
    }
  },
})

export const team = query({
  args: { teamId: v.id("teams") },
  handler: async (ctx, { teamId }) => {
    const identity = await requireIdentity(ctx)
    await requireSeatCapability(ctx, teamId, identity.subject, "view")
    const [offers, bookings] = await Promise.all([
      ctx.db
        .query("paidSeatOffers")
        .withIndex("by_team", (q) => q.eq("teamId", teamId))
        .order("desc")
        .take(LIMIT),
      ctx.db
        .query("seatBookings")
        .withIndex("by_team", (q) => q.eq("teamId", teamId))
        .order("desc")
        .take(LIMIT),
    ])
    return {
      offers: await Promise.all(offers.map((offer) => offerSummary(ctx, offer))),
      bookings: await Promise.all(
        bookings.map((row) => bookingSummary(ctx, row, identity.subject))
      ),
      limit: LIMIT,
    }
  },
})

export const booking = query({
  args: { bookingId: v.id("seatBookings") },
  handler: async (ctx, { bookingId }) => {
    const identity = await requireIdentity(ctx)
    await requireSeatAccountAvailable(ctx, identity.subject)
    const row = await ctx.db.get(bookingId)
    if (!row) return null
    if (
      row.driverId !== identity.subject &&
      row.hostUserId !== identity.subject &&
      !(await isSeatCapability(ctx, row.teamId, identity.subject, "view")) &&
      !(await isSeatOperator(ctx))
    )
      throw new Error("Private seat booking access required")
    return bookingSummary(ctx, row, identity.subject)
  },
})
