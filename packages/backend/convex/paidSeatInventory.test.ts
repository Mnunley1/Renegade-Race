const INVENTORY_ERROR_0 = /conflict/i
const INVENTORY_ERROR_1 = /operator review/i
const INVENTORY_ERROR_2 = /inventory|captured-payment/i
const INVENTORY_ERROR_3 = /cancel/i
const INVENTORY_ERROR_4 = /versioned|legacy|inventory/i
// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { MutationCtx } from "./_generated/server"
import { scheduleHoldExpiry } from "./paidSeatInventory"
import schema from "./schema"
import { additionalDeletionBlockers } from "./accountDeletionChecks"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const SELLER = "ren82_seller",
  MANAGER = "ren82_manager",
  MEMBER = "ren82_member",
  DRIVER = "ren82_driver",
  OTHER = "ren82_other"
const ORG = "org_ren82_test",
  ACCOUNT = "acct_ren82Synthetic"
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing synthetic fixture")
  return value
}
const CHECK_IN = Date.parse("2099-06-01T12:00:00Z")
const TERMS = {
  title: "One endurance seat",
  description: "Synthetic event-specific offer",
  seatCount: 2,
  priceCents: 10000,
  minimumExperience: "advanced" as const,
  eligibility: "Valid series licence and current safety equipment",
  entitlement: "One driver, one event, one car",
  inclusions: "Entry, fuel and support",
  exclusions: "Travel and accommodation",
  mandatoryChargesResolved: true,
}

const finishTests: Array<() => Promise<void>> = []
beforeEach(() => {
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
  vi.useFakeTimers()
})
afterEach(async () => {
  try {
    for (const finish of finishTests) await finish()
  } finally {
    finishTests.length = 0
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
})
async function fixture(capacity = 1, checkInAt = CHECK_IN) {
  const t = convexTest(schema, modules)
  finishTests.push(async () => {
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const jobs = await t.run(({ db }) => db.system.query("_scheduled_functions").collect())
    // biome-ignore lint/suspicious/noMisplacedAssertion: Fixture teardown asserts all scheduled transactions completed successfully.
    expect(jobs.filter((job) => !["success", "canceled"].includes(job.state.kind))).toEqual([])
  })
  const ids = await t.run(async ({ db }) => {
    const users: Record<string, Awaited<ReturnType<typeof db.insert<"users">>>> = {}
    for (const externalId of [SELLER, MANAGER, MEMBER, DRIVER, OTHER]) {
      users[externalId] = await db.insert("users", {
        externalId,
        name: `${externalId} display`,
        ...(externalId === SELLER
          ? { stripeAccountId: ACCOUNT, stripeAccountStatus: "enabled" as const }
          : {}),
      })
      if ([SELLER, MANAGER, MEMBER].includes(externalId))
        await db.insert("teamOrganizationMembers", {
          organizationId: ORG,
          userId: externalId,
          membershipId: `membership_${externalId}`,
          role: "org:member",
          active: true,
          providerUpdatedAt: 1,
        })
    }
    await db.insert("teamOrganizations", {
      organizationId: ORG,
      deleted: false,
      providerUpdatedAt: 1,
    })
    const teamId = await db.insert("teams", {
      ownerId: SELLER,
      clerkOrganizationId: ORG,
      name: "REN82 test team",
      description: "Synthetic only",
      location: "Test track",
      specialties: [],
      availableSeats: 2,
      requirements: [],
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const seriesId = await db.insert("raceSeries", {
      name: "Synthetic series",
      createdByTeamId: teamId,
      createdByUserId: SELLER,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("raceEvents", {
      seriesId,
      name: "Synthetic event",
      startDate: "2099-06-01",
      endDate: "2099-06-02",
      trackName: "Synthetic track",
      createdByTeamId: teamId,
      createdByUserId: SELLER,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const teamEventId = await db.insert("teamEvents", {
      teamId,
      title: "Explicitly linked calendar event",
      date: "2099-06-01",
      endDate: "2099-06-02",
      type: "race",
      createdBy: SELLER,
      createdAt: 1,
      updatedAt: 1,
    })
    const carId = await db.insert("teamCars", {
      teamId,
      raceEventId: eventId,
      hostUserId: SELLER,
      make: "Synthetic",
      model: "Test car",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const driverProfileId = await db.insert("driverProfiles", {
      userId: DRIVER,
      bio: "Test driver",
      experience: "advanced",
      licenses: ["Synthetic"],
      preferredCategories: [],
      availability: [],
      location: "Test",
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const announcementId = await db.insert("seatAnnouncements", {
      teamId,
      eventId: teamEventId,
      title: "Unpaid open seat",
      description: "Informational only",
      availableSeats: 2,
      status: "open",
      createdBy: SELLER,
      createdAt: 1,
      updatedAt: 1,
    })
    const conversationId = await db.insert("conversations", {
      renterId: DRIVER,
      ownerId: SELLER,
      conversationType: "grid",
      seatAnnouncementId: announcementId,
      teamId,
      driverProfileId,
      lastMessageAt: 1,
      lastMessageText: "Original inquiry",
      unreadCountRenter: 0,
      unreadCountOwner: 1,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const applicationId = await db.insert("teamApplications", {
      teamId,
      driverId: DRIVER,
      status: "pending",
      message: "Synthetic application",
      driverExperience: "advanced",
      preferredDates: [],
      createdAt: 1,
      updatedAt: 1,
    })
    const holdId = await db.insert("payoutRecoveryCases", {
      caseKey: "REN82-PRESERVE",
      subject: SELLER,
      legacyAccountId: ACCOUNT,
      currentAccountId: ACCOUNT,
      held: true,
      state: "held",
      version: 7,
      evidenceRef: "synthetic:permanent-hold",
      createdAt: 1,
      updatedAt: 1,
    })
    return {
      users,
      teamId,
      seriesId,
      eventId,
      teamEventId,
      carId,
      driverProfileId,
      announcementId,
      conversationId,
      applicationId,
      holdId,
    }
  })
  const actor = (subject: string) =>
    t.withIdentity({
      subject,
      ...([SELLER, MANAGER, MEMBER].includes(subject) ? { org_id: ORG } : {}),
    })
  await t.mutation(internal.seatAuthorization.bootstrapSeller, {
    teamId: ids.teamId,
    sellerId: SELLER,
    stripeAccountId: ACCOUNT,
    operatorId: "ren82_test_operator",
    evidenceRef: "synthetic:verified-owner",
    consentRef: "synthetic:seller-consent",
    legalSellerName: "REN82 Synthetic Legal Seller",
    verifiedStripeOwnerId: SELLER,
  })
  const grant = () =>
    actor(SELLER).mutation(api.seatAuthorization.grantCapabilities, {
      teamId: ids.teamId,
      userId: MANAGER,
      manage: true,
      sign: false,
      evidenceRef: "synthetic:manager-authority",
    })
  const save = (extra = {}) =>
    actor(SELLER).mutation(api.paidSeatOffers.saveListing, {
      teamCarId: ids.carId,
      teamEventId: ids.teamEventId,
      checkInAt,
      timeZone: "America/New_York",
      expectedRevision: 0,
      terms: { ...TERMS, seatCount: capacity },
      ...extra,
    })
  const publish = async () => {
    const listing = await save()
    await actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
      listingId: listing.listingId,
      expectedRevision: listing.revision,
      status: "published",
    })
    return listing
  }
  return { t, ids, actor, grant, save, publish }
}

type Fixture = Awaited<ReturnType<typeof fixture>>
const START = CHECK_IN - 7 * 24 * 60 * 60 * 1000
const HOURS_48 = 48 * 60 * 60 * 1000
function clock(at = START) {
  const now = vi.spyOn(Date, "now").mockReturnValue(at)
  return (next: number) => now.mockReturnValue(next)
}
async function issue(
  f: Fixture,
  l: Awaited<ReturnType<Fixture["publish"]>>,
  driver = DRIVER,
  expectedOfferRevision = 0
) {
  const profileId = await f.t.run(async ({ db }) => {
    const existing = await db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", driver))
      .unique()
    if (existing) return existing._id
    await db.insert("users", { externalId: driver, name: driver })
    return db.insert("driverProfiles", {
      userId: driver,
      bio: "Synthetic driver",
      experience: "advanced",
      licenses: [],
      preferredCategories: [],
      availability: [],
      location: "Test",
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
  })
  return f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
    listingId: l.listingId,
    listingRevision: l.revision,
    expectedOfferRevision,
    source: { kind: "recruitment", driverProfileId: profileId },
    eligibilityEvidence: "Synthetic licence and equipment checked",
  })
}
async function issued(capacity = 1, checkInAt = CHECK_IN) {
  const f = await fixture(capacity, checkInAt),
    l = await f.publish(),
    offer = await issue(f, l)
  return { ...f, l, offer }
}
function approve(
  f: Fixture,
  offer: { offerId: Id<"paidSeatOffers">; revision: number },
  actor = SELLER
) {
  return f.actor(actor).mutation(api.paidSeatInventory.approve, {
    offerId: offer.offerId,
    expectedRevision: offer.revision,
  })
}
function holds(f: Fixture) {
  return f.t.run(({ db }) => db.query("paidSeatHolds").collect())
}
function legacy(
  f: Fixture,
  active = false,
  status?: "pending" | "waitlisted" | "cancelled" | "completed",
  liability = false
) {
  return f.t.run(async ({ db }) => {
    const offeringId = await db.insert("seatOfferings", {
      teamCarId: f.ids.carId,
      raceEventId: f.ids.eventId,
      teamId: f.ids.teamId,
      hostUserId: SELLER,
      title: "Legacy synthetic seat",
      spotCount: 1,
      priceCents: 10000,
      depositCents: 2500,
      isActive: active,
      createdAt: 1,
      updatedAt: 1,
    })
    if (status)
      await db.insert("seatBookings", {
        seatOfferingId: offeringId,
        teamCarId: f.ids.carId,
        raceEventId: f.ids.eventId,
        teamId: f.ids.teamId,
        hostUserId: SELLER,
        driverId: DRIVER,
        status,
        priceCents: 10000,
        depositCents: 2500,
        balanceCents: 7500,
        platformFeePercentage: 10,
        availableStartDate: "2099-06-01",
        availableEndDate: "2099-06-02",
        driverExperience: "advanced",
        budgetBand: "test",
        seriesClass: "test",
        whyBuying: "test",
        ...(liability
          ? { depositPaymentStatus: "paid" as const, seatRefundStatus: "review" as const }
          : {}),
        createdAt: 1,
        updatedAt: 1,
      })
    return offeringId
  })
}

describe("paid-seat inventory approval and expiry", () => {
  it("serializes competing approvals for the last seat, freezes one version, and never extends on retry", async () => {
    const move = clock(),
      f = await issued(),
      second = await issue(f, f.l, "ren82_second")
    const outcomes = await Promise.allSettled([approve(f, f.offer), approve(f, second)])
    expect(outcomes.every((r) => r.status === "fulfilled")).toBe(true)
    const rows = await holds(f),
      held = required(rows.find((r) => r.status === "held")),
      waiting = required(rows.find((r) => r.status === "waitlisted"))
    expect(rows).toHaveLength(2)
    expect(held.expiresAt).toBe(START + HOURS_48)
    expect(held.offerVersionId).not.toBe(waiting.offerVersionId)
    move(START + 60_000)
    const winningOffer = held.offerId === f.offer.offerId ? f.offer : second
    await approve(f, winningOffer)
    expect(await holds(f)).toHaveLength(2)
    expect((await holds(f)).find((r) => r._id === held._id)?.expiresAt).toBe(held.expiresAt)
    expect(await f.t.run(({ db }) => db.query("paidSeatPools").collect())).toHaveLength(1)
  })

  it("rejects anonymous, unrelated, ordinary member and driver approvals without leaking capacity", async () => {
    clock()
    const f = await issued()
    await expect(
      f.t.mutation(api.paidSeatInventory.approve, { offerId: f.offer.offerId, expectedRevision: 1 })
    ).rejects.toThrow()
    for (const actor of [OTHER, MEMBER, DRIVER])
      await expect(approve(f, f.offer, actor)).rejects.toThrow()
    expect(await holds(f)).toEqual([])
    await f.grant()
    await approve(f, f.offer, MANAGER)
    expect((await holds(f))[0]?.approvedBy).toBe(MANAGER)
    await expect(
      f.actor(OTHER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    ).rejects.toThrow()
  })

  it.each([
    "48 hours",
    "check-in",
  ])("enforces the exact %s deadline even before cron and requires a new offer version", async (boundary) => {
    const deadline = boundary === "48 hours" ? START + HOURS_48 : CHECK_IN
    const initial = boundary === "48 hours" ? START : CHECK_IN - 3600_000
    const move = clock(initial),
      f = await issued()
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    expect(held.expiresAt).toBe(deadline)
    move(deadline - 1)
    await f.t.query(internal.paidSeatInventory.assertLiveReservation, {
      holdId: held._id,
      offerVersionId: f.offer.versionId,
    })
    move(deadline)
    await expect(
      f.t.query(internal.paidSeatInventory.assertLiveReservation, {
        holdId: held._id,
        offerVersionId: f.offer.versionId,
      })
    ).rejects.toThrow()
    await expect(approve(f, f.offer)).rejects.toThrow()
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: held._id,
      expectedExpiresAt: held.expiresAt,
    })
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: held._id,
      expectedExpiresAt: held.expiresAt,
    })
    expect((await holds(f))[0]?.status).toBe("expired")
    if (boundary === "48 hours") {
      const replacement = await issue(f, f.l, DRIVER, 1)
      expect(replacement.versionId).not.toBe(f.offer.versionId)
      await approve(f, replacement)
      await f.t.mutation(internal.paidSeatInventory.expireHold, {
        holdId: held._id,
        expectedExpiresAt: held.expiresAt,
      })
      expect((await holds(f)).filter((r) => r.status === "held")).toHaveLength(1)
    }
  })

  it("ignores stale expiry jobs and early cron sweeps", async () => {
    clock()
    const f = await issued()
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: held._id,
      expectedExpiresAt: held.expiresAt - 1,
    })
    await f.t.mutation(internal.paidSeatInventory.sweepExpired, {})
    expect((await holds(f))[0]).toMatchObject({ status: "held", expiresAt: held.expiresAt })
  })

  it("releases on withdrawal, notifies the oldest waiter once and requires fresh manager approval", async () => {
    const move = clock(),
      f = await issued(),
      second = await issue(f, f.l, "ren82_second"),
      third = await issue(f, f.l, "ren82_third")
    await approve(f, f.offer)
    move(START + 1)
    await approve(f, second)
    move(START + 2)
    await approve(f, third)
    await f
      .actor(DRIVER)
      .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    const rows = await holds(f)
    expect(rows.find((r) => r.offerId === f.offer.offerId)?.status).toBe("released")
    expect(rows.find((r) => r.offerId === second.offerId)?.status).toBe("ready")
    expect(rows.find((r) => r.offerId === third.offerId)?.status).toBe("waitlisted")
    expect(rows.filter((r) => r.status === "held")).toHaveLength(0)
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    const notifications = await f.t.run(({ db }) => db.query("notifications").collect())
    await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
      offerId: f.offer.offerId,
      actorId: DRIVER,
      reason: "Replay",
    })
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    expect(notifications.filter((n) => n.type === "seat_spot_available")).toHaveLength(2)
    expect(
      notifications
        .filter((n) => n.type === "seat_spot_available")
        .map((n) => n.userId)
        .sort()
    ).toEqual([SELLER, "ren82_second"].sort())
    expect(await f.t.run(({ db }) => db.query("notifications").collect())).toEqual(notifications)
    await expect(approve(f, second, MEMBER)).rejects.toThrow()
    await approve(f, second)
    expect((await holds(f)).find((r) => r.offerId === second.offerId)?.status).toBe("held")
  })

  it("blocks listing and material offer edits while frozen and preserves snapshots", async () => {
    clock()
    const f = await issued()
    await approve(f, f.offer)
    const snapshot = await f.t.run(({ db }) => db.get(f.offer.versionId))
    await expect(
      f.save({ expectedRevision: 1, terms: { ...TERMS, priceCents: 20000 } })
    ).rejects.toThrow()
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
        listingId: f.l.listingId,
        expectedRevision: 1,
        status: "closed",
      })
    ).rejects.toThrow()
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
        listingId: f.l.listingId,
        listingRevision: 1,
        expectedOfferRevision: 1,
        source: { kind: "recruitment", driverProfileId: f.ids.driverProfileId },
        eligibilityEvidence: "Materially revised evidence",
      })
    ).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.get(f.offer.versionId))).toEqual(snapshot)
  })

  it.each([
    "event",
    "car",
    "organization",
    "driver",
  ])("rejects a live hold after parent %s becomes unavailable", async (parent) => {
    clock()
    const f = await issued()
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    await f.t.run(async ({ db }) => {
      if (parent === "event") await db.patch(f.ids.eventId, { isActive: false })
      if (parent === "car") await db.patch(f.ids.carId, { isActive: false })
      if (parent === "organization") {
        const org = await db.query("teamOrganizations").first()
        if (org) await db.patch(org._id, { deleted: true })
      }
      if (parent === "driver") await db.patch(f.ids.driverProfileId, { isActive: false })
    })
    await expect(
      f.t.query(internal.paidSeatInventory.assertLiveReservation, {
        holdId: held._id,
        offerVersionId: f.offer.versionId,
      })
    ).rejects.toThrow()
    await expect(approve(f, f.offer)).rejects.toThrow()
  })

  it("cancels the canonical pool permanently, without promoting waiters or changing payout/legacy rows", async () => {
    clock()
    const f = await issued(),
      other = await issue(f, f.l, "ren82_second")
    const offeringId = await legacy(f, false, "completed")
    const before = await f.t.run(async ({ db }) => ({
      payout: await db.get(f.ids.holdId),
      legacy: await db.query("seatBookings").collect(),
      offering: await db.get(offeringId),
    }))
    await approve(f, f.offer)
    await approve(f, other)
    await f.t.mutation(internal.paidSeatInventory.cancelTeamEvent, {
      teamId: f.ids.teamId,
      raceEventId: f.ids.eventId,
      actorId: SELLER,
      reason: "Synthetic cancellation",
    })
    await f.t.mutation(internal.paidSeatInventory.cancelTeamEvent, {
      teamId: f.ids.teamId,
      raceEventId: f.ids.eventId,
      actorId: SELLER,
      reason: "Replay",
    })
    expect((await holds(f)).every((r) => r.status === "released")).toBe(true)
    expect((await f.t.run(({ db }) => db.query("paidSeatPools").collect()))[0]?.status).toBe(
      "cancelled"
    )
    await expect(approve(f, other)).rejects.toThrow()
    expect(
      await f.t.run(async ({ db }) => ({
        payout: await db.get(f.ids.holdId),
        legacy: await db.query("seatBookings").collect(),
        offering: await db.get(offeringId),
      }))
    ).toEqual(before)
  })

  it.each([
    "active offering",
    "pending",
    "waitlisted",
    "unresolved refund",
  ])("fails first v1 claim closed for legacy %s", async (conflict) => {
    clock()
    const f = await issued()
    await legacy(
      f,
      conflict === "active offering",
      conflict === "pending"
        ? "pending"
        : conflict === "waitlisted"
          ? "waitlisted"
          : conflict === "unresolved refund"
            ? "cancelled"
            : undefined,
      conflict === "unresolved refund"
    )
    const before = await f.t.run(({ db }) => db.query("seatBookings").collect())
    await expect(approve(f, f.offer)).rejects.toThrow()
    expect(await holds(f)).toEqual([])
    expect(await f.t.run(({ db }) => db.query("paidSeatPools").collect())).toEqual([])
    expect(await f.t.run(({ db }) => db.query("seatBookings").collect())).toEqual(before)
  })
})

describe("inventory migration and capture handoff safety", () => {
  it("allows exactly one admission system to win the legacy/v1 race and permanently closes legacy after a v1 claim", async () => {
    clock()
    const f = await issued()
    const outcomes = await Promise.allSettled([
      approve(f, f.offer),
      f.actor(SELLER).mutation(api.seatOfferings.create, {
        teamCarId: f.ids.carId,
        title: "Synthetic legacy contender",
        spotCount: 1,
        priceCents: 10000,
        depositCents: 2500,
      }),
    ])
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    const pools = await f.t.run(({ db }) => db.query("paidSeatPools").collect())
    const offerings = await f.t.run(({ db }) => db.query("seatOfferings").collect())
    expect(pools.length + offerings.filter((o) => o.isActive).length).toBe(1)
    // Resolve only the synthetic race loser before exercising the persistent fence.
    if (!pools.length) {
      await f.t.run(async ({ db }) => {
        for (const o of offerings) await db.patch(o._id, { isActive: false })
      })
      await approve(f, f.offer)
    }
    await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
      offerId: f.offer.offerId,
      actorId: SELLER,
      reason: "Synthetic release",
    })
    await expect(
      f.actor(SELLER).mutation(api.seatOfferings.create, {
        teamCarId: f.ids.carId,
        title: "Forbidden legacy restart",
        spotCount: 1,
        priceCents: 10000,
        depositCents: 2500,
      })
    ).rejects.toThrow(INVENTORY_ERROR_4)
  })

  it.each([
    "live",
    "expired",
    "released",
    "overdue",
  ])("records concurrent %s capture receipts once for operator review without confirming or reacquiring seats", async (state) => {
    const move = clock(),
      f = await issued(),
      second = await issue(f, f.l, "ren82_second")
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    const payout = await f.t.run(({ db }) => db.get(f.ids.holdId))
    if (state === "overdue") move(held.expiresAt)
    if (state === "expired") {
      move(held.expiresAt)
      await f.t.mutation(internal.paidSeatInventory.expireHold, {
        holdId: held._id,
        expectedExpiresAt: held.expiresAt,
      })
    }
    if (state === "released")
      await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
        offerId: f.offer.offerId,
        actorId: DRIVER,
        reason: "Synthetic release",
      })
    if (state !== "live" && state !== "overdue") await approve(f, second)
    const args = {
      holdId: held._id,
      offerVersionId: f.offer.versionId,
      paymentAttemptId: "synthetic-attempt",
      stripePaymentIntentId: "pi_ren82Synthetic",
      amountCents: 10330,
      currency: "usd",
      capturedAt: START,
      observedAt: Date.now(),
    }
    const receipts = await Promise.all([
      f.t.mutation(internal.paidSeatInventory.recordCaptureForReview, args),
      f.t.mutation(internal.paidSeatInventory.recordCaptureForReview, args),
    ])
    expect(receipts[0]).toBe(receipts[1])
    const reviews = await f.t.run(({ db }) => db.query("paidSeatCaptureReviews").collect())
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({
      status: "held",
      stripePaymentIntentId: args.stripePaymentIntentId,
      offerVersionId: f.offer.versionId,
    })
    const rows = await holds(f)
    expect(rows.find((r) => r._id === held._id)?.status).toBe(
      state === "live" ? "review" : state === "overdue" ? "expired" : state
    )
    expect(rows.filter((r) => r.status === "held" || r.status === "review")).toHaveLength(
      state === "overdue" ? 0 : 1
    )
    await f.t.mutation(internal.paidSeatInventory.sweepExpired, {})
    if (state === "live") {
      await approve(f, second)
      expect((await holds(f)).find((r) => r.offerId === second.offerId)?.status).toBe("waitlisted")
    }
    await expect(
      f.t.query(internal.paidSeatInventory.assertLiveReservation, {
        holdId: held._id,
        offerVersionId: f.offer.versionId,
      })
    ).rejects.toThrow()
    await expect(
      f.t.mutation(internal.paidSeatInventory.recordCaptureForReview, { ...args, amountCents: 1 })
    ).rejects.toThrow(INVENTORY_ERROR_0)
    expect(await f.t.run(({ db }) => db.query("seatBookings").collect())).toEqual([])
    expect(await f.t.run(({ db }) => db.query("payments").collect())).toEqual([])
    expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(payout)
    await expect(
      f.actor(OTHER).query(api.paidSeatInventory.listCaptureReviews, {})
    ).rejects.toThrow()
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, DRIVER))).toContain(
      "Paid-seat inventory or captured-payment review must resolve before deleting your account."
    )
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, SELLER))).toContain(
      "Paid-seat inventory or captured-payment review must resolve before deleting your account."
    )
    await expect(
      f.t.query(internal.payoutRecovery.assertPaymentAllowed, { subject: SELLER })
    ).rejects.toThrow(INVENTORY_ERROR_1)
    // Isolate retirement's captured-payment guard from its earlier listing/offer checks.
    await f.t.run(async ({ db }) => {
      await db.patch(f.l.listingId, { status: "closed" })
      for (const offer of await db.query("paidSeatOffers").collect())
        await db.patch(offer._id, { status: "withdrawn" })
    })
    await expect(
      f.t.mutation(internal.seatAuthorization.retireSeller, {
        teamId: f.ids.teamId,
        operatorId: "synthetic_operator",
        evidenceRef: "synthetic:approval",
        settlementEvidenceRef: "synthetic:settlement",
      })
    ).rejects.toThrow(INVENTORY_ERROR_2)
  })

  it("rechecks delegated manager authority after approval before signing/payment can use inventory", async () => {
    clock()
    const f = await issued()
    await f.grant()
    await approve(f, f.offer, MANAGER)
    const held = required((await holds(f))[0])
    await f.t.run(async ({ db }) => {
      const membership = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) => q.eq("organizationId", ORG).eq("userId", MANAGER))
        .unique()
      if (membership) await db.patch(membership._id, { active: false })
    })
    await expect(
      f.t.query(internal.paidSeatInventory.assertLiveReservation, {
        holdId: held._id,
        offerVersionId: f.offer.versionId,
      })
    ).rejects.toThrow()
  })
})

describe("recovery and race regressions", () => {
  it("queues distant events without scheduling beyond the provider limit, while scheduling exact live hold expiry", async () => {
    clock(Date.parse("2026-12-03T12:00:00Z"))
    const f = await issued(),
      second = await issue(f, f.l, "ren82_distant_waiter")
    const held = await approve(f, f.offer)
    expect(await approve(f, second)).toMatchObject({ status: "waitlisted", expiresAt: CHECK_IN })
    const runAt = vi.fn((deadline: number) => {
      if (deadline > Date.now() + 5 * 365 * 24 * 60 * 60 * 1000)
        throw new Error("UnixTimestamp is more than five years in the future")
      return Promise.resolve("synthetic-scheduled-id")
    })
    const ctx = { scheduler: { runAt } } as unknown as MutationCtx
    const holdId = required(held.holdId),
      expiresAt = required(held.expiresAt)
    await expect(scheduleHoldExpiry(ctx, holdId, CHECK_IN)).resolves.toBeUndefined()
    expect(runAt).not.toHaveBeenCalled()
    await scheduleHoldExpiry(ctx, holdId, expiresAt)
    expect(runAt).toHaveBeenCalledExactlyOnceWith(
      expiresAt,
      internal.paidSeatInventory.expireHold,
      { holdId, expectedExpiresAt: expiresAt }
    )
    const jobs = await f.t.run(({ db }) => db.system.query("_scheduled_functions").collect())
    const expiryJobs = jobs.filter((job) => job.name.includes("paidSeatInventory:expireHold"))
    expect(expiryJobs).toHaveLength(1)
    expect(expiryJobs[0]?.scheduledTime).toBe(expiresAt)
  })

  it("keeps current approval, release and expiry usable after more than 200 terminal reservations", async () => {
    const move = clock(),
      f = await issued()
    await approve(f, f.offer)
    const original = required((await holds(f))[0])
    await f.t.run(async ({ db }) => {
      const version = required((await db.get(f.offer.versionId)) ?? undefined)
      const { _id: _versionId, _creationTime: _versionTime, ...versionFields } = version
      const { _id: _holdId, _creationTime: _holdTime, ...holdFields } = original
      for (let i = 0; i < 205; i++) {
        const offerVersionId = await db.insert("paidSeatOfferVersions", {
          ...versionFields,
          revision: 1000 + i,
        })
        await db.insert("paidSeatHolds", {
          ...holdFields,
          offerVersionId,
          status: i % 2 ? "released" : "expired",
          releasedAt: START - 1,
        })
      }
    })
    expect(await approve(f, f.offer)).toMatchObject({ status: "held", holdId: original._id })
    expect(
      await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    ).toMatchObject({ inventory: { status: "held" } })
    move(original.expiresAt)
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: original._id,
      expectedExpiresAt: original.expiresAt,
    })
    const fresh = await issue(f, f.l, DRIVER, 1)
    expect(await approve(f, fresh)).toMatchObject({ status: "held" })
    await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
      offerId: fresh.offerId,
      actorId: SELLER,
      reason: "Synthetic release",
    })
    expect(
      await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: fresh.offerId })
    ).toMatchObject({ inventory: { status: "released" } })
  })

  it("refuses a 201st live row while keeping the 200 existing rows operable", async () => {
    const move = clock(),
      f = await issued()
    await approve(f, f.offer)
    const original = required((await holds(f))[0])
    await f.t.run(async ({ db }) => {
      const offer = required((await db.get(f.offer.offerId)) ?? undefined)
      const version = required((await db.get(f.offer.versionId)) ?? undefined)
      const { _id: _offerId, _creationTime: _offerTime, ...offerFields } = offer
      const { _id: _versionId, _creationTime: _versionTime, ...versionFields } = version
      const { _id: _holdId, _creationTime: _holdTime, ...holdFields } = original
      for (let i = 0; i < 199; i++) {
        const driverId = `ren82_capacity_waiter_${i}`
        const offerId = await db.insert("paidSeatOffers", {
          ...offerFields,
          driverId,
          currentVersionId: undefined,
        })
        const offerVersionId = await db.insert("paidSeatOfferVersions", {
          ...versionFields,
          offerId,
          driverId,
        })
        await db.patch(offerId, { currentVersionId: offerVersionId })
        await db.insert("paidSeatHolds", {
          ...holdFields,
          offerId,
          offerVersionId,
          driverId,
          status: "waitlisted",
        })
      }
    })
    const next = await issue(f, f.l, "ren82_capacity_next")
    await expect(approve(f, next)).rejects.toThrow(INVENTORY_ERROR_1)
    expect(await approve(f, f.offer)).toMatchObject({ status: "held", holdId: original._id })
    expect(await holds(f)).toHaveLength(200)
    move(original.expiresAt)
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: original._id,
      expectedExpiresAt: original.expiresAt,
    })
    expect((await holds(f)).every((row) => row.status === "expired")).toBe(true)
  })

  it("sweeps overdue holds once, orders tied waiters by stable ID, and expires the queue at check-in", async () => {
    const move = clock(),
      f = await issued(),
      second = await issue(f, f.l, "ren82_second"),
      third = await issue(f, f.l, "ren82_third")
    await approve(f, f.offer)
    await approve(f, second)
    await approve(f, third)
    const waiters = (await holds(f))
      .filter((r) => r.status === "waitlisted")
      .sort((a, b) => a._id.localeCompare(b._id))
    move(START + HOURS_48)
    await f.t.mutation(internal.paidSeatInventory.sweepExpired, {})
    // Reconciliation is a separate bounded transaction; advance only immediate
    // jobs so the synthetic clock does not cross any future hold deadline.
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    const rows = await holds(f)
    expect(rows.find((r) => r.offerId === f.offer.offerId)?.status).toBe("expired")
    expect(rows.find((r) => r._id === waiters[0]?._id)?.status).toBe("ready")
    expect(rows.find((r) => r._id === waiters[1]?._id)?.status).toBe("waitlisted")
    const audits = await f.t.run(({ db }) => db.query("auditLogs").collect())
    const notifications = await f.t.run(({ db }) => db.query("notifications").collect())
    await f.t.mutation(internal.paidSeatInventory.sweepExpired, {})
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    expect(await f.t.run(({ db }) => db.query("auditLogs").collect())).toEqual(audits)
    expect(await f.t.run(({ db }) => db.query("notifications").collect())).toEqual(notifications)
    expect(Date.now()).toBe(START + HOURS_48)
    move(CHECK_IN)
    await f.t.mutation(internal.paidSeatInventory.sweepExpired, {})
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    expect((await holds(f)).every((r) => r.status === "expired")).toBe(true)
  })

  it("never binds another offer version to a valid reservation", async () => {
    clock()
    const f = await issued(2),
      other = await issue(f, f.l, "ren82_second")
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    await expect(
      f.t.query(internal.paidSeatInventory.assertLiveReservation, {
        holdId: held._id,
        offerVersionId: other.versionId,
      })
    ).rejects.toThrow()
    await expect(
      f.t.mutation(internal.paidSeatInventory.recordCaptureForReview, {
        holdId: held._id,
        offerVersionId: other.versionId,
        paymentAttemptId: "synthetic",
        stripePaymentIntentId: "pi_ren82WrongVersion",
        amountCents: 10000,
        currency: "usd",
        capturedAt: START,
        observedAt: START,
      })
    ).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.query("paidSeatCaptureReviews").collect())).toEqual([])
    expect((await holds(f))[0]?.status).toBe("held")
  })

  it("serializes cancellation and mocked capture without losing the review or resurrecting a cancelled pool", async () => {
    clock()
    const f = await issued()
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    await Promise.all([
      f.t.mutation(internal.paidSeatInventory.cancelTeamEvent, {
        teamId: f.ids.teamId,
        raceEventId: f.ids.eventId,
        actorId: SELLER,
        reason: "Synthetic cancellation race",
      }),
      f.t.mutation(internal.paidSeatInventory.recordCaptureForReview, {
        holdId: held._id,
        offerVersionId: f.offer.versionId,
        paymentAttemptId: "synthetic-race",
        stripePaymentIntentId: "pi_ren82RaceCapture",
        amountCents: 10000,
        currency: "usd",
        capturedAt: START,
        observedAt: START,
      }),
    ])
    expect(await f.t.run(({ db }) => db.query("paidSeatCaptureReviews").collect())).toHaveLength(1)
    expect(["released", "review"]).toContain((await holds(f))[0]?.status)
    expect((await f.t.run(({ db }) => db.query("paidSeatPools").collect()))[0]?.status).toBe(
      "cancelled"
    )
    await expect(approve(f, f.offer)).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.query("seatBookings").collect())).toEqual([])
  })
})

it("persists cancellation before the first pool exists and denies future listing/approval attempts", async () => {
  clock()
  const f = await issued()
  await f.t.mutation(internal.paidSeatInventory.cancelTeamEvent, {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    actorId: SELLER,
    reason: "Cancelled before first inventory approval",
  })
  await f.t.mutation(internal.paidSeatInventory.cancelTeamEvent, {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    actorId: SELLER,
    reason: "Replay",
  })
  expect(await f.t.run(({ db }) => db.query("paidSeatPools").collect())).toEqual([])
  expect(await f.t.run(({ db }) => db.query("paidSeatEventCancellations").collect())).toHaveLength(
    1
  )
  await expect(approve(f, f.offer)).rejects.toThrow()
  await expect(f.save({ expectedRevision: 1 })).rejects.toThrow(INVENTORY_ERROR_3)
  await expect(
    f.actor(SELLER).mutation(api.seatOfferings.create, {
      teamCarId: f.ids.carId,
      title: "Forbidden legacy revival",
      spotCount: 1,
      priceCents: 10000,
      depositCents: 2500,
    })
  ).rejects.toThrow(INVENTORY_ERROR_3)
  expect(await holds(f)).toEqual([])
})

it("releases a stale ready candidate before counting queue places so later drivers are not stranded", async () => {
  clock()
  const f = await issued(2)
  const second = await issue(f, f.l, "ren82_second")
  const stale = await issue(f, f.l, "ren82_stale_ready")
  const next = await issue(f, f.l, "ren82_next_ready")
  await approve(f, f.offer)
  await approve(f, second)
  await approve(f, stale)
  await approve(f, next)
  await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
    offerId: f.offer.offerId,
    actorId: DRIVER,
    reason: "Synthetic first release",
  })
  const ready = required((await holds(f)).find((row) => row.status === "ready"))
  await f.t.run(async ({ db }) => {
    const profile = await db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", ready.driverId))
      .unique()
    if (profile) await db.patch(profile._id, { isActive: false })
  })
  await f.t.mutation(internal.paidSeatInventory.releaseForOffer, {
    offerId: second.offerId,
    actorId: SELLER,
    reason: "Synthetic second release",
  })
  const rows = await holds(f)
  expect(rows.find((row) => row._id === ready._id)?.status).toBe("released")
  expect(rows.filter((row) => row.status === "ready")).toHaveLength(1)
  expect(rows.filter((row) => row.status === "held")).toHaveLength(0)
})

describe("private workspace notices", () => {
  async function flush(f: Fixture) {
    vi.advanceTimersByTime(0)
    await f.t.finishInProgressScheduledFunctions()
    return f.t.run(({ db }) => db.query("notifications").collect())
  }
  it("notifies the driver once per issued version without exposing private terms or eligibility", async () => {
    clock()
    const f = await issued()
    expect((await issue(f, f.l)).versionId).toBe(f.offer.versionId)
    const notices = (await flush(f)).filter((n) => n.title === "New private seat offer")
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      userId: DRIVER,
      link: `/motorsports/offers/${f.offer.offerId}`,
      metadata: { offerId: f.offer.offerId, offerVersionId: f.offer.versionId },
    })
    expect(notices[0]?.message).toContain("reserves no inventory")
    expect(JSON.stringify(notices)).not.toContain("Synthetic licence and equipment checked")
    expect(JSON.stringify(notices)).not.toContain(ACCOUNT)
  })
  it("sends one approaching-deadline reminder without extending inventory or enabling payment", async () => {
    const move = clock(),
      f = await issued()
    await approve(f, f.offer)
    const held = required((await holds(f))[0])
    const args = { holdId: held._id, expectedExpiresAt: held.expiresAt }
    await f.t.mutation(internal.paidSeatInventory.remindExpiry, args)
    expect((await holds(f))[0]?.expiryReminderSentAt).toBeUndefined()
    move(held.expiresAt - 60 * 60 * 1000)
    await f.t.mutation(internal.paidSeatInventory.remindExpiry, args)
    await f.t.mutation(internal.paidSeatInventory.remindExpiry, args)
    const notices = (await flush(f)).filter((n) => n.message.includes("expires within an hour"))
    expect(notices).toHaveLength(1)
    expect(notices[0]?.userId).toBe(DRIVER)
    expect(notices[0]?.message).toContain("Signing and payment remain unavailable")
    expect((await holds(f))[0]).toMatchObject({ status: "held", expiresAt: held.expiresAt })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId }))?.canPay
    ).toBe(false)
  })
  it.each([
    "released",
    "waitlisted",
    "expired",
    "review",
    "stale",
    "overdue",
  ])("does not remind %s inventory", async (state) => {
    const move = clock(),
      f = await issued()
    await approve(f, f.offer)
    const h = required((await holds(f))[0])
    move(state === "overdue" ? h.expiresAt : h.expiresAt - 1000)
    await f.t.run(async ({ db }) => {
      if (["released", "waitlisted", "expired", "review"].includes(state))
        await db.patch(h._id, { status: state as "released" | "waitlisted" | "expired" | "review" })
      if (state === "stale") await db.patch(f.offer.offerId, { status: "withdrawn" })
    })
    await f.t.mutation(internal.paidSeatInventory.remindExpiry, {
      holdId: h._id,
      expectedExpiresAt: h.expiresAt,
    })
    expect((await holds(f))[0]?.expiryReminderSentAt).toBeUndefined()
    expect(
      (await flush(f)).filter((n) => n.message.includes("expires within an hour"))
    ).toHaveLength(0)
  })
})
