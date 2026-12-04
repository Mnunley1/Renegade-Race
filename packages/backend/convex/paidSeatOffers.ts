import { v } from "convex/values"
import { internal } from "./_generated/api"
import {
  assertListingEditable,
  offerInventorySummary,
  isEventCancelled,
} from "./paidSeatInventoryRules"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { paidSeatTerms } from "./paidSeatValidators"
import {
  requireSeatAccountAvailable,
  requireSeatCapability,
  isSeatCapability,
  requireSeatSeller,
  requireCurrentSeatAuthority,
} from "./seatAuthorization"
import {
  assertEventDateRange,
  assertMoneyCents,
  assertSpotCount,
  getActivePlatformFeePercentage,
  isEnduranceRaceEvent,
  requireIdentity,
} from "./seatHelpers"
import {
  buildDestinationChargeAmounts,
  calculatePlatformFeeAmount,
  resolvePlatformFeePercentage,
} from "./pricing"
import { sanitizeMessage } from "./sanitize"
import { rateLimiter } from "./rateLimiter"

export function authorityKey(auth: Awaited<ReturnType<typeof requireCurrentSeatAuthority>>) {
  return auth.role === "seller"
    ? `seller:${auth.association._id}:${auth.association.sellerMembershipId ?? "legacy"}`
    : `grant:${auth.grant._id}:${auth.grant.revision ?? 0}:${auth.grant.membershipId}`
}
// Storage follows the shared HTML-escaping convention. React consumes plain text;
// decode exactly once at this boundary, never by injecting HTML into the page.
export function displayText(value: string) {
  const entities: Record<string, string> = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#x27;": "'",
    "&#x2F;": "/",
    "&#x60;": "`",
    "&#x3D;": "=",
  }
  return value.replace(
    /&(?:amp|lt|gt|quot|#x27|#x2F|#x60|#x3D);/g,
    (entity) => entities[entity] ?? entity
  )
}
function displayTerms(value: Doc<"paidSeatListingVersions">["terms"]) {
  return {
    ...value,
    title: displayText(value.title),
    description: displayText(value.description),
    eligibility: displayText(value.eligibility),
    entitlement: displayText(value.entitlement),
    inclusions: displayText(value.inclusions),
    exclusions: displayText(value.exclusions),
  }
}
export function displayContext(value: Doc<"paidSeatListingVersions">["context"]) {
  // Endurance names/car fields have one upstream escape pass. A free-text
  // event venue has that pass plus the snapshot's own escape; catalog tracks
  // start as raw text and have only the snapshot pass.
  return {
    ...value,
    venue: value.trackId ? displayText(value.venue) : displayText(displayText(value.venue)),
    eventName: displayText(value.eventName),
    seriesName: displayText(value.seriesName),
    carMake: displayText(value.carMake),
    carModel: displayText(value.carModel),
    carClass: value.carClass === undefined ? undefined : displayText(value.carClass),
    carNumber: value.carNumber === undefined ? undefined : displayText(value.carNumber),
  }
}
const levels = ["beginner", "intermediate", "advanced", "professional"]
const disabledMessage =
  "Inventory approval reserves a bounded seat hold. Signatures and payment are not enabled."
function text(value: string, label: string, max = 3000) {
  const clean = sanitizeMessage(value).trim()
  if (!clean || clean.length > max)
    throw new Error(`${label} is required (maximum ${max} characters)`)
  return clean
}
function terms(input: Doc<"paidSeatListingVersions">["terms"]) {
  assertSpotCount(input.seatCount)
  assertMoneyCents(input.priceCents, "Full seat price")
  return {
    ...input,
    title: text(input.title, "Title", 120),
    description: text(input.description, "Description"),
    eligibility: text(input.eligibility, "Eligibility requirements"),
    entitlement: text(input.entitlement, "Seat entitlement"),
    inclusions: text(input.inclusions, "Inclusions"),
    exclusions: text(input.exclusions, "Exclusions"),
  }
}
function localDate(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant)
  const part = (key: string) => parts.find((p) => p.type === key)?.value
  return `${part("year")}-${part("month")}-${part("day")}`
}

/** Explicit, immutable Grid → endurance car/event identity. Dates/names never select a record. */
async function context(
  ctx: QueryCtx,
  args: {
    teamCarId: Id<"teamCars">
    teamEventId: Id<"teamEvents">
    checkInAt: number
    timeZone: string
  }
) {
  const { teamEventId, checkInAt, timeZone } = args
  const car = await ctx.db.get(args.teamCarId),
    grid = await ctx.db.get(teamEventId)
  if (
    !(
      car?.isActive &&
      grid &&
      grid.teamId === car.teamId &&
      ["race", "practice"].includes(grid.type)
    )
  )
    throw new Error("Choose an active car and this team's race/practice")
  const event = await ctx.db.get(car.raceEventId),
    team = await ctx.db.get(car.teamId)
  if (!(isEnduranceRaceEvent(event) && event.isActive && team?.isActive))
    throw new Error("Active endurance event and team required")
  if (await isEventCancelled(ctx, car.teamId, car.raceEventId))
    throw new Error("This team event has been cancelled")
  const series = await ctx.db.get(event.seriesId)
  if (!series?.isActive) throw new Error("Race series unavailable")
  if (
    !Number.isSafeInteger(checkInAt) ||
    checkInAt <= Date.now() ||
    !timeZone ||
    timeZone.length > 100
  )
    throw new Error("Explicit future check-in instant and timezone required")
  let day: string
  try {
    day = localDate(checkInAt, timeZone)
  } catch {
    throw new Error("Valid event timezone required")
  }
  // The explicit link must describe the same dates, rather than silently linking unrelated calendars.
  if (
    grid.date !== event.startDate ||
    (grid.endDate ?? grid.date) !== event.endDate ||
    day !== event.startDate
  )
    throw new Error("Grid and endurance dates/check-in must agree")
  assertEventDateRange(event.startDate, event.endDate)
  const track = event.trackId ? await ctx.db.get(event.trackId) : null
  if (event.trackId && !track?.isActive) throw new Error("Event track unavailable")
  const venue = text(track?.name ?? event.trackName ?? "", "Event venue", 250)
  return {
    car,
    team,
    snapshot: {
      teamName: team.name,
      teamEventTitle: grid.title,
      teamEventDate: grid.date,
      teamEventEndDate: grid.endDate,
      eventName: event.name,
      eventStartDate: event.startDate,
      eventEndDate: event.endDate,
      venue,
      trackId: event.trackId,
      seriesId: series._id,
      seriesName: series.name,
      teamEventUpdatedAt: grid.updatedAt,
      eventUpdatedAt: event.updatedAt,
      carUpdatedAt: car.updatedAt,
      seriesUpdatedAt: series.updatedAt,
      carMake: car.make,
      carModel: car.model,
      carClass: car.carClass,
      carNumber: car.carNumber,
      checkInAt,
      timeZone,
    },
  }
}
function sameContext(
  a: Doc<"paidSeatListingVersions">["context"],
  b: Doc<"paidSeatListingVersions">["context"]
) {
  return Object.keys({ ...a, ...b }).every(
    (key) => a[key as keyof typeof a] === b[key as keyof typeof b]
  )
}
async function currentListing(ctx: QueryCtx, listing: Doc<"paidSeatListings">) {
  const version = listing.currentVersionId ? await ctx.db.get(listing.currentVersionId) : null
  if (!version || version.listingId !== listing._id || version.revision !== listing.revision)
    throw new Error("Listing version unavailable")
  const p = await context(ctx, {
    teamCarId: listing.teamCarId,
    teamEventId: listing.teamEventId,
    checkInAt: version.context.checkInAt,
    timeZone: version.context.timeZone,
  })
  const { association } = await requireSeatSeller(ctx, listing.teamId, listing.sellerId)
  if (
    listing.raceEventId !== p.car.raceEventId ||
    listing.teamId !== p.car.teamId ||
    listing.sellerId !== p.car.hostUserId ||
    listing.associationId !== association._id ||
    !sameContext(version.context, p.snapshot)
  )
    throw new Error("Listing context changed; publish a fresh revision")
  return { version, ...p }
}
async function audit(
  ctx: MutationCtx,
  actor: string,
  id: string,
  metadata: { action: string; [key: string]: unknown }
) {
  await ctx.db.insert("auditLogs", {
    entityType: "seat_offering",
    entityId: id,
    userId: actor,
    action: metadata.action,
    metadata,
    timestamp: Date.now(),
  })
}

export const saveListing = mutation({
  args: {
    teamCarId: v.id("teamCars"),
    teamEventId: v.id("teamEvents"),
    checkInAt: v.number(),
    timeZone: v.string(),
    expectedRevision: v.number(),
    terms: paidSeatTerms,
  },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx)
    const p = await context(ctx, args)
    const { association } = await requireSeatCapability(
      ctx,
      p.car.teamId,
      identity.subject,
      "manage"
    )
    if (p.car.hostUserId !== association.sellerId) throw new Error("Car seller mismatch")
    await rateLimiter.limit(ctx, "updateVehicle", { key: identity.subject, throws: true })
    const clean = terms(args.terms)
    const existing = await ctx.db
      .query("paidSeatListings")
      .withIndex("by_car", (q) => q.eq("teamCarId", args.teamCarId))
      .unique()
    if (args.expectedRevision !== (existing?.revision ?? 0))
      throw new Error("Listing changed; reload before editing")
    if (
      existing &&
      (existing.teamEventId !== args.teamEventId ||
        existing.associationId !== association._id ||
        existing.raceEventId !== p.car.raceEventId)
    )
      throw new Error("Listing event and seller links are immutable")
    if (existing) await assertListingEditable(ctx, existing._id)
    const now = Date.now(),
      revision = (existing?.revision ?? 0) + 1
    const listingId =
      existing?._id ??
      (await ctx.db.insert("paidSeatListings", {
        teamId: p.car.teamId,
        teamCarId: p.car._id,
        teamEventId: args.teamEventId,
        raceEventId: p.car.raceEventId,
        associationId: association._id,
        sellerId: association.sellerId,
        status: "draft",
        revision: 0,
        createdAt: now,
        updatedAt: now,
      }))
    const versionId = await ctx.db.insert("paidSeatListingVersions", {
      listingId,
      revision,
      terms: clean,
      context: p.snapshot,
      createdBy: identity.subject,
      createdAt: now,
    })
    await ctx.db.patch(listingId, {
      currentVersionId: versionId,
      revision,
      status: "draft",
      updatedAt: now,
    })
    // Older issued versions stay immutable. Their current-action projection becomes stale immediately.
    await audit(ctx, identity.subject, listingId, {
      action: "paid_seat_listing_revision",
      revision,
      versionId,
    })
    return { listingId, revision }
  },
})
export const setListingStatus = mutation({
  args: {
    listingId: v.id("paidSeatListings"),
    expectedRevision: v.number(),
    status: v.union(v.literal("published"), v.literal("closed")),
  },
  handler: async (ctx, args) => {
    const listing = await ctx.db.get(args.listingId),
      identity = await requireIdentity(ctx)
    if (!listing || listing.revision !== args.expectedRevision)
      throw new Error("Listing changed; reload")
    await requireSeatCapability(ctx, listing.teamId, identity.subject, "manage")
    await assertListingEditable(ctx, listing._id)
    if (args.status === "published") {
      const { version } = await currentListing(ctx, listing)
      if (!version.terms.mandatoryChargesResolved)
        throw new Error("Resolve all mandatory charges before publishing")
    }
    await ctx.db.patch(listing._id, { status: args.status, updatedAt: Date.now() })
    await audit(ctx, identity.subject, listing._id, {
      action: "paid_seat_listing_status",
      status: args.status,
      revision: listing.revision,
    })
  },
})
async function unblocked(ctx: QueryCtx, driverId: string, people: string[]) {
  for (const other of new Set(people)) {
    if (other === driverId) throw new Error("Driver cannot purchase their own team offer")
    for (const [one, two] of [
      [driverId, other],
      [other, driverId],
    ] as const) {
      if (
        await ctx.db
          .query("userBlocks")
          .withIndex("by_blocker_blocked", (q) => q.eq("blockerId", one).eq("blockedUserId", two))
          .first()
      )
        throw new Error("Contact unavailable")
    }
  }
}
const source = v.union(
  v.object({ kind: v.literal("inquiry"), conversationId: v.id("conversations") }),
  v.object({ kind: v.literal("application"), applicationId: v.id("teamApplications") }),
  v.object({ kind: v.literal("recruitment"), driverProfileId: v.id("driverProfiles") })
)
export const issue = mutation({
  args: {
    listingId: v.id("paidSeatListings"),
    listingRevision: v.number(),
    expectedOfferRevision: v.number(),
    source,
    eligibilityEvidence: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx),
      listing = await ctx.db.get(args.listingId)
    if (!listing || listing.status !== "published" || listing.revision !== args.listingRevision)
      throw new Error("Published current listing required")
    const auth = await requireSeatCapability(ctx, listing.teamId, identity.subject, "manage")
    const { version } = await currentListing(ctx, listing)
    const evidence = text(args.eligibilityEvidence, "Team eligibility verification", 1000)
    let driverId: string,
      conversationId: Id<"conversations"> | undefined,
      applicationId: Id<"teamApplications"> | undefined
    if (args.source.kind === "inquiry") {
      const c = await ctx.db.get(args.source.conversationId)
      const a = c?.seatAnnouncementId ? await ctx.db.get(c.seatAnnouncementId) : null
      if (
        !(
          c?.conversationType === "grid" &&
          c.isActive &&
          !c.deletedByRenter &&
          c.teamId === listing.teamId &&
          c.ownerId === auth.team.ownerId &&
          a?.status === "open" &&
          a.teamId === listing.teamId &&
          a.eventId === listing.teamEventId
        )
      )
        throw new Error("Choose an active inquiry for this event/team")
      driverId = c.renterId
      conversationId = c._id
    } else if (args.source.kind === "application") {
      const application = await ctx.db.get(args.source.applicationId)
      if (
        !application ||
        application.teamId !== listing.teamId ||
        application.status === "withdrawn" ||
        application.status === "declined"
      )
        throw new Error("Application unavailable for this team")
      driverId = application.driverId
      applicationId = application._id
    } else {
      const profile = await ctx.db.get(args.source.driverProfileId)
      if (!profile?.isActive) throw new Error("Active driver profile required")
      driverId = profile.userId
    }
    const driver = await requireSeatAccountAvailable(ctx, driverId)
    const profile = await ctx.db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", driverId))
      .filter((q) => q.eq(q.field("isActive"), true))
      .unique()
    if (
      !profile ||
      levels.indexOf(profile.experience) < levels.indexOf(version.terms.minimumExperience)
    )
      throw new Error("Driver does not meet the experience requirement")
    await unblocked(ctx, driverId, [listing.sellerId, auth.team.ownerId, identity.subject])
    const existing = await ctx.db
      .query("paidSeatOffers")
      .withIndex("by_listing_driver", (q) =>
        q.eq("listingId", listing._id).eq("driverId", driverId)
      )
      .unique()
    const previous = existing?.currentVersionId ? await ctx.db.get(existing.currentVersionId) : null
    // A retry of the same proposal (including convergence from another source) does not issue another version.
    if (
      existing &&
      existing.status === "proposed" &&
      previous?.listingVersionId === version._id &&
      previous.eligibilityEvidence === evidence &&
      (await isCurrentOffer(ctx, existing, previous))
    ) {
      await ctx.db.patch(existing._id, {
        conversationIds: [
          ...new Set([...existing.conversationIds, ...(conversationId ? [conversationId] : [])]),
        ],
        applicationIds: [
          ...new Set([...existing.applicationIds, ...(applicationId ? [applicationId] : [])]),
        ],
      })
      return { offerId: existing._id, versionId: previous._id, revision: existing.revision }
    }
    if (existing) {
      const held = await ctx.db
        .query("paidSeatHolds")
        .withIndex("by_offer", (q) => q.eq("offerId", existing._id))
        .collect()
      if (
        held.some(
          (h) =>
            h.status === "confirmed" ||
            h.status === "review" ||
            (h.status === "held" && h.expiresAt > Date.now())
        )
      )
        throw new Error("Release the frozen inventory hold before changing this offer")
    }
    if (args.expectedOfferRevision !== (existing?.revision ?? 0))
      throw new Error("Offer changed; reload before issuing a revision")
    await rateLimiter.limit(ctx, "sendMessage", { key: identity.subject, throws: true })
    const rate = resolvePlatformFeePercentage(
      await getActivePlatformFeePercentage(ctx),
      auth.seller.platformFeeCapPercentage
    )
    if (!Number.isFinite(rate) || rate < 0 || rate > 100)
      throw new Error("Invalid platform fee configuration")
    const platformFee = calculatePlatformFeeAmount(version.terms.priceCents, rate).platformFee
    const amounts = buildDestinationChargeAmounts({
      listingAmountCents: version.terms.priceCents,
      platformFeeCents: platformFee,
    })
    const now = Date.now(),
      revision = (existing?.revision ?? 0) + 1
    const offerId =
      existing?._id ??
      (await ctx.db.insert("paidSeatOffers", {
        listingId: listing._id,
        teamId: listing.teamId,
        sellerId: listing.sellerId,
        driverId,
        revision: 0,
        status: "proposed",
        conversationIds: [],
        applicationIds: [],
        createdAt: now,
        updatedAt: now,
      }))
    const versionId = await ctx.db.insert("paidSeatOfferVersions", {
      offerId,
      listingVersionId: version._id,
      revision,
      associationId: auth.association._id,
      sellerId: listing.sellerId,
      legalSellerName: auth.association.legalSellerName,
      stripeAccountId: auth.association.stripeAccountId,
      driverId,
      driverAccountName: driver.name?.trim() || "Driver account",
      quote: {
        currency: "usd",
        priceCents: version.terms.priceCents,
        platformFeePercentage: rate,
        platformFeeCents: platformFee,
        sellerNetCents: amounts.ownerAmountCents,
        cardFeeSchedule: "us-card-2.9pct-30c-gross-up-v1",
        cardFeeCents: amounts.processingFeeCents,
        totalCents: amounts.chargeAmountCents,
        cancellationPolicy: "seat-v1-14d100-7d50-team100-gross",
        holdHours: 48,
      },
      eligibilityEvidence: evidence,
      issuedBy: identity.subject,
      issuerAuthorityKey: authorityKey(auth),
      createdAt: now,
    })
    await ctx.db.patch(offerId, {
      currentVersionId: versionId,
      revision,
      status: "proposed",
      conversationIds: [
        ...new Set([
          ...(existing?.conversationIds ?? []),
          ...(conversationId ? [conversationId] : []),
        ]),
      ],
      applicationIds: [
        ...new Set([
          ...(existing?.applicationIds ?? []),
          ...(applicationId ? [applicationId] : []),
        ]),
      ],
      updatedAt: now,
    })
    await audit(ctx, identity.subject, offerId, {
      action: "paid_seat_offer_issued",
      revision,
      versionId,
      listingVersionId: version._id,
      source: args.source.kind,
    })
    await ctx.scheduler.runAfter(0, internal.notifications.createNotification, {
      userId: driverId,
      type: "seat_request_pending",
      title: "New private seat offer",
      message:
        "A team sent you a seat proposal. Review its terms in your workspace. A proposal reserves no inventory; signing and payment are unavailable.",
      link: `/motorsports/offers/${offerId}`,
      metadata: { offerId, offerVersionId: versionId },
    })
    return { offerId, versionId, revision }
  },
})

export const withdraw = mutation({
  args: { offerId: v.id("paidSeatOffers"), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const offer = await ctx.db.get(args.offerId),
      actor = await requireIdentity(ctx)
    if (!offer || offer.revision !== args.expectedRevision) throw new Error("Offer changed; reload")
    if (offer.driverId === actor.subject) await requireSeatAccountAvailable(ctx, actor.subject)
    else await requireSeatCapability(ctx, offer.teamId, actor.subject, "manage")
    await ctx.runMutation(internal.paidSeatInventory.releaseForOffer, {
      offerId: offer._id,
      actorId: actor.subject,
      reason: "Offer withdrawn",
    })
    await ctx.db.patch(offer._id, { status: "withdrawn", updatedAt: Date.now() })
    await audit(ctx, actor.subject, offer._id, {
      action: "paid_seat_offer_withdrawn",
      revision: offer.revision,
    })
  },
})

/** Current review validity, distinct from inventory approval/signing/payment eligibility. */
export async function isCurrentOffer(
  ctx: QueryCtx,
  offer: Doc<"paidSeatOffers">,
  version: Doc<"paidSeatOfferVersions">
) {
  try {
    const previousHold = await ctx.db
      .query("paidSeatHolds")
      .withIndex("by_offer_version", (q) =>
        q.eq("offerId", offer._id).eq("offerVersionId", version._id)
      )
      .unique()
    if (
      previousHold &&
      (["expired", "released", "review"].includes(previousHold.status) ||
        previousHold.expiresAt <= Date.now())
    )
      return false
    const listing = await ctx.db.get(offer.listingId)
    if (
      !listing ||
      listing.status !== "published" ||
      offer.status !== "proposed" ||
      offer.currentVersionId !== version._id ||
      version.offerId !== offer._id
    )
      return false
    const current = await currentListing(ctx, listing)
    if (current.version._id !== version.listingVersionId) return false
    const { association } = await requireSeatSeller(ctx, offer.teamId, offer.sellerId)
    if (
      association._id !== version.associationId ||
      association.stripeAccountId !== version.stripeAccountId
    )
      return false
    await requireSeatAccountAvailable(ctx, offer.driverId)
    const driver = await ctx.db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", offer.driverId))
      .filter((q) => q.eq(q.field("isActive"), true))
      .unique()
    if (
      !driver ||
      levels.indexOf(driver.experience) < levels.indexOf(current.version.terms.minimumExperience)
    )
      return false
    await unblocked(ctx, offer.driverId, [offer.sellerId, current.team.ownerId, version.issuedBy])
    const issuer = await requireCurrentSeatAuthority(ctx, offer.teamId, version.issuedBy, "manage")
    if (authorityKey(issuer) !== version.issuerAuthorityKey) return false
    // REN-82 must additionally perform caller authorization and atomic inventory approval.
    return true
  } catch {
    return false
  }
}
export const get = query({
  args: { offerId: v.id("paidSeatOffers") },
  handler: async (ctx, args) => {
    const actor = await requireIdentity(ctx),
      offer = await ctx.db.get(args.offerId)
    if (!offer) return null
    await requireSeatAccountAvailable(ctx, actor.subject)
    if (
      offer.driverId !== actor.subject &&
      offer.sellerId !== actor.subject &&
      !(await isSeatCapability(ctx, offer.teamId, actor.subject, "view"))
    )
      throw new Error("Private seat offer access required")
    const canViewSellerQuote =
      offer.sellerId === actor.subject ||
      (await isSeatCapability(ctx, offer.teamId, actor.subject, "view"))
    const versions = await ctx.db
      .query("paidSeatOfferVersions")
      .withIndex("by_offer", (q) => q.eq("offerId", offer._id))
      .collect()
    const history = await Promise.all(
      versions.map(async (version) => {
        const listing = await ctx.db.get(version.listingVersionId)
        // Account/destination identifiers and restricted verification evidence remain server/operator-only.
        return {
          _id: version._id,
          revision: version.revision,
          createdAt: version.createdAt,
          legalSellerName: version.legalSellerName,
          driverAccountName: version.driverAccountName,
          quote: {
            currency: version.quote.currency,
            priceCents: version.quote.priceCents,
            cardFeeSchedule: version.quote.cardFeeSchedule,
            cardFeeCents: version.quote.cardFeeCents,
            totalCents: version.quote.totalCents,
            cancellationPolicy: version.quote.cancellationPolicy,
            holdHours: version.quote.holdHours,
            ...(canViewSellerQuote
              ? {
                  platformFeePercentage: version.quote.platformFeePercentage,
                  platformFeeCents: version.quote.platformFeeCents,
                  sellerNetCents: version.quote.sellerNetCents,
                }
              : {}),
          },
          terms: listing ? displayTerms(listing.terms) : undefined,
          context: listing ? displayContext(listing.context) : undefined,
          current: await isCurrentOffer(ctx, offer, version),
        }
      })
    )
    const visibleConversations: Id<"conversations">[] = []
    for (const id of offer.conversationIds) {
      const c = await ctx.db.get(id)
      if (c && (c.renterId === actor.subject || c.ownerId === actor.subject))
        visibleConversations.push(id)
    }
    const inventory = await offerInventorySummary(ctx, offer._id)
    const currentVersion = offer.currentVersionId ? await ctx.db.get(offer.currentVersionId) : null
    const canApproveInventory =
      !["confirmed", "review"].includes(inventory.status) &&
      !!currentVersion &&
      (await isSeatCapability(ctx, offer.teamId, actor.subject, "manage")) &&
      (await isCurrentOffer(ctx, offer, currentVersion))
    return {
      _id: offer._id,
      revision: offer.revision,
      status: offer.status,
      history,
      conversationIds: visibleConversations,
      canPay: false as const,
      canSign: false as const,
      inventory,
      holdsInventory: inventory.holdsInventory,
      canApproveInventory,
      canWithdraw:
        !["confirmed", "review"].includes(inventory.status) &&
        offer.status === "proposed" &&
        (offer.driverId === actor.subject ||
          (await isSeatCapability(ctx, offer.teamId, actor.subject, "manage"))),
      canViewSellerQuote,
      notice: disabledMessage,
    }
  },
})
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireIdentity(ctx)
    await requireSeatAccountAvailable(ctx, actor.subject)
    return (
      await ctx.db
        .query("paidSeatOffers")
        .withIndex("by_driver", (q) => q.eq("driverId", actor.subject))
        .order("desc")
        .take(100)
    ).map((o) => ({ _id: o._id, revision: o.revision, status: o.status }))
  },
})
export const catalog = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("paidSeatListings")
      .withIndex("by_status", (q) => q.eq("status", "published"))
      .order("desc")
      .take(100)
    const items = await Promise.all(
      rows.map(async (listing) => {
        try {
          const { version } = await currentListing(ctx, listing)
          const announcements = (
            await ctx.db
              .query("seatAnnouncements")
              .withIndex("by_team", (q) => q.eq("teamId", listing.teamId))
              .order("desc")
              .take(200)
          ).filter((a) => a.eventId === listing.teamEventId && a.status === "open")
          const amounts = buildDestinationChargeAmounts({
            listingAmountCents: version.terms.priceCents,
            platformFeeCents: 0,
          })
          return {
            _id: listing._id,
            teamId: listing.teamId,
            terms: displayTerms(version.terms),
            context: displayContext(version.context),
            announcementId: announcements[0]?._id,
            cardFeeCents: amounts.processingFeeCents,
            totalCents: amounts.chargeAmountCents,
            notice: disabledMessage,
          }
        } catch {
          return null
        }
      })
    )
    return items.filter((item) => item !== null)
  },
})
export const workspace = query({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args) => {
    const actor = await requireIdentity(ctx)
    await requireSeatCapability(ctx, args.teamId, actor.subject, "manage")
    const listings = await ctx.db
      .query("paidSeatListings")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .order("desc")
      .take(100)
    const cars = (
      await ctx.db
        .query("teamCars")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .take(100)
    )
      .filter((c) => c.isActive)
      .map((c) => ({ _id: c._id, raceEventId: c.raceEventId, make: c.make, model: c.model }))
    const hydratedCars = await Promise.all(
      cars.map(async (car) => {
        const event = await ctx.db.get(car.raceEventId)
        return {
          ...car,
          eventName: event ? displayText(event.name) : "Event unavailable",
          make: displayText(car.make),
          model: displayText(car.model),
          startDate: event?.startDate ?? "",
          endDate: event?.endDate ?? "",
        }
      })
    )
    const teamEvents = (
      await ctx.db
        .query("teamEvents")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .order("desc")
        .take(200)
    )
      .filter((e) => ["race", "practice"].includes(e.type))
      .map((e) => ({ _id: e._id, title: e.title, date: e.date }))
    const profiles = await ctx.db
      .query("driverProfiles")
      .withIndex("by_active", (q) => q.eq("isActive", true))
      .order("desc")
      .take(100)
    const drivers: {
      profileId: Id<"driverProfiles">
      driverId: string
      name: string
      experience: Doc<"driverProfiles">["experience"]
    }[] = []
    for (const profile of profiles) {
      try {
        const user = await requireSeatAccountAvailable(ctx, profile.userId)
        await unblocked(ctx, profile.userId, [actor.subject])
        drivers.push({
          profileId: profile._id,
          driverId: profile.userId,
          name: user.name ?? "Driver",
          experience: profile.experience,
        })
      } catch {
        /* unavailable contacts aren't offered for recruitment */
      }
    }
    const conversations = await ctx.db
      .query("conversations")
      .withIndex("by_owner", (q) => q.eq("ownerId", actor.subject))
      .order("desc")
      .take(200)
    const inquiries: {
      conversationId: Id<"conversations">
      driverId: string
      driverName: string
      eventTitle: string
    }[] = []
    for (const c of conversations) {
      if (
        c.teamId !== args.teamId ||
        c.conversationType !== "grid" ||
        !c.isActive ||
        c.deletedByRenter ||
        c.deletedByOwner ||
        !c.seatAnnouncementId
      )
        continue
      const a = await ctx.db.get(c.seatAnnouncementId),
        user = await ctx.db
          .query("users")
          .withIndex("by_external_id", (q) => q.eq("externalId", c.renterId))
          .unique()
      if (a?.status === "open")
        inquiries.push({
          conversationId: c._id,
          driverId: c.renterId,
          driverName: user?.name ?? "Driver",
          eventTitle: a.title,
        })
    }
    const applications: {
      applicationId: Id<"teamApplications">
      driverId: string
      driverName: string
    }[] = []
    for (const a of await ctx.db
      .query("teamApplications")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .order("desc")
      .take(100)) {
      if (!["pending", "accepted"].includes(a.status)) continue
      const user = await ctx.db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", a.driverId))
        .unique()
      applications.push({
        applicationId: a._id,
        driverId: a.driverId,
        driverName: user?.name ?? "Driver",
      })
    }
    return {
      cars: hydratedCars,
      teamEvents,
      drivers,
      inquiries,
      applications,
      listings: await Promise.all(
        listings.map(async (l) => ({
          ...l,
          version: l.currentVersionId ? await displayListingVersion(ctx, l.currentVersionId) : null,
        }))
      ),
      offers: await Promise.all(
        (
          await ctx.db
            .query("paidSeatOffers")
            .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
            .order("desc")
            .take(100)
        ).map(async (o) => {
          const version = o.currentVersionId ? await ctx.db.get(o.currentVersionId) : null
          const inventory = await offerInventorySummary(ctx, o._id)
          return {
            _id: o._id,
            listingId: o.listingId,
            driverId: o.driverId,
            revision: o.revision,
            status: o.status,
            inventory,
            canApproveInventory:
              !["confirmed", "review"].includes(inventory.status) &&
              !!version &&
              (await isSeatCapability(ctx, o.teamId, actor.subject, "manage")) &&
              (await isCurrentOffer(ctx, o, version)),
            canWithdraw:
              !["confirmed", "review"].includes(inventory.status) &&
              o.status === "proposed" &&
              (await isSeatCapability(ctx, o.teamId, actor.subject, "manage")),
          }
        })
      ),
      notice: disabledMessage,
    }
  },
})

async function displayListingVersion(ctx: QueryCtx, id: Id<"paidSeatListingVersions">) {
  const version = await ctx.db.get(id)
  return version
    ? { ...version, terms: displayTerms(version.terms), context: displayContext(version.context) }
    : null
}
