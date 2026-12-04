import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

export function bounded<T>(rows: T[]): T[] {
  if (rows.length > 200)
    throw new Error("Inventory requires operator review: safety limit exceeded")
  return rows
}
export async function isEventCancelled(
  ctx: QueryCtx,
  teamId: Id<"teams">,
  raceEventId: Id<"raceEvents">
) {
  return !!(await ctx.db
    .query("paidSeatEventCancellations")
    .withIndex("by_team_event", (q) => q.eq("teamId", teamId).eq("raceEventId", raceEventId))
    .first())
}
export async function getPoolForCar(ctx: QueryCtx, teamCarId: Id<"teamCars">) {
  const rows = bounded(
    await ctx.db
      .query("paidSeatPools")
      .withIndex("by_car", (q) => q.eq("teamCarId", teamCarId))
      .take(201)
  )
  if (rows.length > 1) throw new Error("Conflicting paid-seat inventory pools")
  return rows[0] ?? null
}
export async function assertLegacyAdmission(ctx: QueryCtx, teamCarId: Id<"teamCars">) {
  const car = await ctx.db.get(teamCarId)
  if (car && (await isEventCancelled(ctx, car.teamId, car.raceEventId)))
    throw new Error("This team event has been cancelled")
  if (await getPoolForCar(ctx, teamCarId))
    throw new Error("This car uses versioned paid-seat inventory; legacy admissions are closed")
}
export const occupiesCapacity = (row: Doc<"paidSeatHolds">, now = Date.now()) =>
  row.status === "confirmed" ||
  row.status === "review" ||
  (row.status === "held" && now < row.expiresAt)
export const LIVE_HOLD_STATUSES = ["held", "confirmed", "review", "waitlisted", "ready"] as const

export async function poolHolds(ctx: QueryCtx, poolId: Id<"paidSeatPools">) {
  const rows: Doc<"paidSeatHolds">[] = []
  for (const status of LIVE_HOLD_STATUSES) {
    rows.push(
      ...(await ctx.db
        .query("paidSeatHolds")
        .withIndex("by_pool_status", (q) => q.eq("poolId", poolId).eq("status", status))
        .take(201))
    )
    bounded(rows)
  }
  return rows
}
export async function liveOfferHolds(ctx: QueryCtx, offerId: Id<"paidSeatOffers">) {
  const rows: Doc<"paidSeatHolds">[] = []
  for (const status of LIVE_HOLD_STATUSES) {
    rows.push(
      ...(await ctx.db
        .query("paidSeatHolds")
        .withIndex("by_offer_status", (q) => q.eq("offerId", offerId).eq("status", status))
        .take(201))
    )
    bounded(rows)
  }
  return rows
}
export async function assertListingEditable(ctx: QueryCtx, listingId: Id<"paidSeatListings">) {
  const listing = await ctx.db.get(listingId)
  if (!listing) throw new Error("Listing unavailable")
  const pool = await getPoolForCar(ctx, listing.teamCarId)
  if (pool && (await poolHolds(ctx, pool._id)).some((h) => occupiesCapacity(h))) {
    throw new Error("Release live inventory holds before changing this listing")
  }
}
export async function offerInventorySummary(ctx: QueryCtx, offerId: Id<"paidSeatOffers">) {
  const offer = await ctx.db.get(offerId)
  if (!offer?.currentVersionId) return { status: "none" as const, holdsInventory: false }
  const versionId = offer.currentVersionId
  const row = await ctx.db
    .query("paidSeatHolds")
    .withIndex("by_offer_version", (q) => q.eq("offerId", offerId).eq("offerVersionId", versionId))
    .unique()
  if (!row) return { status: "none" as const, holdsInventory: false }
  const projectedExpired =
    ["held", "waitlisted", "ready"].includes(row.status) && Date.now() >= row.expiresAt
  return {
    status: projectedExpired ? ("expired" as const) : row.status,
    holdId: row._id,
    expiresAt: row.expiresAt,
    approvedAt: row.approvedAt,
    reason: row.reason,
    holdsInventory: occupiesCapacity(row),
  }
}
