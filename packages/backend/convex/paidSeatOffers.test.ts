// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { additionalDeletionBlockers } from "./accountDeletionChecks"
import schema from "./schema"
import { escapeHtml } from "./sanitize"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const SELLER = "ren81_seller",
  MANAGER = "ren81_manager",
  MEMBER = "ren81_member",
  DRIVER = "ren81_driver",
  OTHER = "ren81_other"
const ORG = "org_ren81_test",
  ACCOUNT = "acct_ren81Synthetic"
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
    vi.useRealTimers()
  }
})
async function fixture() {
  const t = convexTest(schema, modules)
  finishTests.push(async () => {
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const jobs = await t.run(({ db }) => db.system.query("_scheduled_functions").collect())
    // biome-ignore lint/suspicious/noMisplacedAssertion: Ensure all notification transactions finish within their test fixture.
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
      name: "REN81 test team",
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
      caseKey: "REN81-PRESERVE",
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
    operatorId: "ren81_test_operator",
    evidenceRef: "synthetic:verified-owner",
    consentRef: "synthetic:seller-consent",
    legalSellerName: "REN81 Synthetic Legal Seller",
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
      checkInAt: CHECK_IN,
      timeZone: "America/New_York",
      expectedRevision: 0,
      terms: TERMS,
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

async function issued() {
  const f = await fixture(),
    l = await f.publish()
  const args = {
    listingId: l.listingId,
    listingRevision: l.revision,
    expectedOfferRevision: 0,
    source: { kind: "recruitment" as const, driverProfileId: f.ids.driverProfileId },
    eligibilityEvidence: "Synthetic licence and equipment checked",
  }
  const offer = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, args)
  return { ...f, l, args, offer }
}

describe("versioned paid-seat offers", () => {
  it("round-trips punctuation and literal markup through editor, catalog and history without double escaping storage", async () => {
    const f = await fixture()
    await f.t.run(async ({ db }) => {
      await db.patch(f.ids.eventId, {
        trackName: escapeHtml("Road & Track / &amp;"),
        name: escapeHtml("Race & Endurance"),
      })
      await db.patch(f.ids.seriesId, { name: escapeHtml("Series & Friends") })
      await db.patch(f.ids.carId, { make: escapeHtml("Car & Co") })
    })
    const copy = {
      ...TERMS,
      title: "Fuel/tires & driver's seat",
      description: '<script>alert("text only")</script> &amp; literal',
      inclusions: "Fuel/tires & support",
    }
    const first = await f.save({ terms: copy })
    const workspace = await f
      .actor(SELLER)
      .query(api.paidSeatOffers.workspace, { teamId: f.ids.teamId })
    const draft = required(workspace.listings[0]?.version ?? undefined)
    expect(draft.terms).toEqual(copy)
    await f.save({ expectedRevision: 1, terms: draft.terms })
    const rows = await f.t.run(({ db }) => db.query("paidSeatListingVersions").collect())
    expect(rows[0]?.terms).toEqual(rows[1]?.terms)
    expect(rows[0]?.terms.title).toContain("&#x2F;")
    expect(rows[0]?.terms.description).toContain("&lt;script&gt;")
    await f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
      listingId: first.listingId,
      expectedRevision: 2,
      status: "published",
    })
    const catalog = await f.t.query(api.paidSeatOffers.catalog, {})
    expect(catalog[0]?.terms).toEqual(copy)
    expect(catalog[0]?.context).toMatchObject({
      venue: "Road & Track / &amp;",
      eventName: "Race & Endurance",
      seriesName: "Series & Friends",
      carMake: "Car & Co",
    })
    const issued = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
      listingId: first.listingId,
      listingRevision: 2,
      expectedOfferRevision: 0,
      source: { kind: "recruitment", driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Synthetic licence checked",
    })
    const detail = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: issued.offerId })
    expect(detail?.history[0]?.terms).toEqual(copy)
  })

  it("converges recruitment, inquiry and application on one private offer without altering source history or holds", async () => {
    const f = await issued()
    const before = await f.t.run(async ({ db }) => ({
      conversation: await db.get(f.ids.conversationId),
      application: await db.get(f.ids.applicationId),
      announcement: await db.get(f.ids.announcementId),
      hold: await db.get(f.ids.holdId),
    }))
    for (const source of [
      { kind: "inquiry" as const, conversationId: f.ids.conversationId },
      { kind: "application" as const, applicationId: f.ids.applicationId },
      f.args.source,
    ])
      expect(
        await f.actor(SELLER).mutation(api.paidSeatOffers.issue, { ...f.args, source })
      ).toEqual(f.offer)
    const state = await f.t.run(async ({ db }) => ({
      offers: await db.query("paidSeatOffers").collect(),
      versions: await db.query("paidSeatOfferVersions").collect(),
      bookings: await db.query("seatBookings").collect(),
      rosters: await db.query("teamMembers").collect(),
      conversation: await db.get(f.ids.conversationId),
      application: await db.get(f.ids.applicationId),
      announcement: await db.get(f.ids.announcementId),
      hold: await db.get(f.ids.holdId),
      messages: await db.query("messages").collect(),
      operations: await db.query("accountOperations").collect(),
    }))
    expect(state.offers).toHaveLength(1)
    expect(state.versions).toHaveLength(1)
    expect(state.offers[0]?.conversationIds).toEqual([f.ids.conversationId])
    expect(state.offers[0]?.applicationIds).toEqual([f.ids.applicationId])
    expect(state.bookings).toEqual([])
    expect(state.rosters).toEqual([])
    expect(state.operations).toEqual([])
    expect(state.messages).toEqual([])
    expect({
      conversation: state.conversation,
      application: state.application,
      announcement: state.announcement,
      hold: state.hold,
    }).toEqual(before)
  })

  it("supports inquiry-first proposals and repeated requests without duplicate versions", async () => {
    const f = await fixture(),
      l = await f.publish()
    const args = {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "inquiry" as const, conversationId: f.ids.conversationId },
      eligibilityEvidence: "Synthetic verified eligibility",
    }
    const first = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, args)
    expect(await f.actor(SELLER).mutation(api.paidSeatOffers.issue, args)).toEqual(first)
    const view = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: first.offerId })
    expect(view?.history[0]?.current).toBe(true)
    expect(view?.conversationIds).toEqual([f.ids.conversationId])
    expect(view).toMatchObject({ canPay: false, canSign: false, holdsInventory: false })
  })

  it("snapshots server-derived fees, parties and cancellation policy while redacting private evidence", async () => {
    const f = await issued()
    const view = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(view?.history[0]).toMatchObject({
      legalSellerName: "REN81 Synthetic Legal Seller",
      driverAccountName: `${DRIVER} display`,
      quote: {
        currency: "usd",
        priceCents: 10000,
        cardFeeCents: 330,
        totalCents: 10330,
        cancellationPolicy: "seat-v1-14d100-7d50-team100-gross",
        holdHours: 48,
      },
    })
    expect(view?.canViewSellerQuote).toBe(false)
    for (const field of ["platformFeePercentage", "platformFeeCents", "sellerNetCents"])
      expect(view?.history[0]?.quote).not.toHaveProperty(field)
    const sellerView = await f
      .actor(SELLER)
      .query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(sellerView?.canViewSellerQuote).toBe(true)
    expect(sellerView?.history[0]?.quote).toMatchObject({
      platformFeePercentage: 5,
      platformFeeCents: 500,
      sellerNetCents: 9500,
    })
    const data = JSON.stringify(view)
    expect(data).not.toContain(ACCOUNT)
    expect(data).not.toContain(f.args.eligibilityEvidence)
    expect(data).not.toContain("synthetic:verified-owner")
    const catalog = JSON.stringify(await f.t.query(api.paidSeatOffers.catalog, {}))
    expect(catalog).not.toContain(DRIVER)
    expect(catalog).not.toContain(SELLER)
    expect(catalog).not.toContain(ACCOUNT)
    expect(catalog).not.toContain("Legal Seller")
    await expect(
      f.actor(OTHER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    ).rejects.toThrow()
    await expect(f.t.query(api.paidSeatOffers.get, { offerId: f.offer.offerId })).rejects.toThrow()
  })

  it("creates immutable history and invalidates old revisions after changed listing terms", async () => {
    const f = await issued()
    const old = await f.t.run(({ db }) => db.get(f.offer.versionId))
    await f.save({
      expectedRevision: 1,
      terms: { ...TERMS, priceCents: 12000, inclusions: "Entry, fuel, support and tyres" },
    })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId }))
        ?.history[0]?.current
    ).toBe(false)
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow()
    await f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
      listingId: f.l.listingId,
      expectedRevision: 2,
      status: "published",
    })
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, { ...f.args, listingRevision: 2 })
    ).rejects.toThrow()
    const second = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
      ...f.args,
      listingRevision: 2,
      expectedOfferRevision: 1,
    })
    expect(second.offerId).toBe(f.offer.offerId)
    expect(second.revision).toBe(2)
    expect(await f.t.run(({ db }) => db.get(f.offer.versionId))).toEqual(old)
    const view = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(view?.history.map((v) => [v.revision, v.quote.priceCents, v.current])).toEqual([
      [1, 10000, false],
      [2, 12000, true],
    ])
  })

  it("does not accept stale listing writes or silently retarget explicit event links", async () => {
    const f = await fixture()
    await f.save()
    await expect(f.save()).rejects.toThrow("Listing changed")
    const secondEvent = await f.t.run(async ({ db }) =>
      db.insert("teamEvents", {
        teamId: f.ids.teamId,
        title: "Another matching name and date",
        date: "2099-06-01",
        endDate: "2099-06-02",
        type: "race",
        createdBy: SELLER,
        createdAt: 1,
        updatedAt: 1,
      })
    )
    await expect(f.save({ expectedRevision: 1, teamEventId: secondEvent })).rejects.toThrow(
      "immutable"
    )
  })

  it.each([
    "driver",
    "seller",
  ])("blocks both %s initiated communication blocks without affecting history", async (direction) => {
    const f = await issued()
    await f.t.run(({ db }) =>
      db.insert("userBlocks", {
        blockerId: direction === "driver" ? DRIVER : SELLER,
        blockedUserId: direction === "driver" ? SELLER : DRIVER,
        createdAt: 1,
      })
    )
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow(
      "Contact unavailable"
    )
    const view = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(view?.history).toHaveLength(1)
    expect(view?.history[0]?.current).toBe(false)
  })

  it("rejects ordinary members, anonymous users, forged viewer/recipient/price inputs and stale authority", async () => {
    const f = await fixture(),
      l = await f.publish()
    const args = {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment" as const, driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Synthetic verification",
    }
    for (const actor of [f.t, f.actor(MEMBER), f.actor(DRIVER), f.actor(OTHER)])
      await expect(actor.mutation(api.paidSeatOffers.issue, args)).rejects.toThrow()
    await expect(
      f.actor(MEMBER).query(api.paidSeatOffers.workspace, { teamId: f.ids.teamId })
    ).rejects.toThrow()
    await expect(
      f
        .actor(SELLER)
        .mutation(api.paidSeatOffers.issue, { ...args, driverId: OTHER } as typeof args)
    ).rejects.toThrow()
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, { ...args, priceCents: 1 } as typeof args)
    ).rejects.toThrow()
    await f.grant()
    const offer = await f.actor(MANAGER).mutation(api.paidSeatOffers.issue, args)
    expect(
      (await f.actor(MANAGER).query(api.paidSeatOffers.get, { offerId: offer.offerId }))
        ?.conversationIds
    ).toEqual([])
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic revocation",
    })
    await expect(f.actor(MANAGER).mutation(api.paidSeatOffers.issue, args)).rejects.toThrow()
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: offer.offerId }))?.history[0]
        ?.current
    ).toBe(false)
  })

  it.each([
    "series",
    "event",
    "car",
    "team",
    "driver",
    "recipient",
    "dates",
  ])("invalidates current proposals if %s changes", async (kind) => {
    const f = await issued()
    await f.t.run(async ({ db }) => {
      if (kind === "series") await db.patch(f.ids.seriesId, { isActive: false })
      if (kind === "event") await db.patch(f.ids.eventId, { isActive: false })
      if (kind === "car") await db.patch(f.ids.carId, { model: "Different car" })
      if (kind === "team") await db.patch(f.ids.teamId, { isActive: false })
      if (kind === "driver") await db.patch(f.ids.driverProfileId, { experience: "beginner" })
      if (kind === "recipient")
        await db.patch(required(f.ids.users[SELLER]), { stripeAccountId: "acct_changed" })
      if (kind === "dates") await db.patch(f.ids.teamEventId, { date: "2099-06-03" })
    })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId }))
        ?.history[0]?.current
    ).toBe(false)
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow()
  })

  it("rejects incompatible event/source links, inactive profiles and unresolved mandatory charges", async () => {
    const f = await fixture()
    await expect(f.save({ timeZone: "Not/AZone" })).rejects.toThrow()
    await expect(f.save({ checkInAt: Date.parse("2099-06-03T12:00:00Z") })).rejects.toThrow()
    await expect(f.save({ checkInAt: Date.now() - 1 })).rejects.toThrow()
    const invalid = await f.save({ terms: { ...TERMS, mandatoryChargesResolved: false } })
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
        listingId: invalid.listingId,
        expectedRevision: 1,
        status: "published",
      })
    ).rejects.toThrow("mandatory charges")
    await f.save({ expectedRevision: 1 })
    await f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
      listingId: invalid.listingId,
      expectedRevision: 2,
      status: "published",
    })
    const args = {
      listingId: invalid.listingId,
      listingRevision: 2,
      expectedOfferRevision: 0,
      source: { kind: "inquiry" as const, conversationId: f.ids.conversationId },
      eligibilityEvidence: "Synthetic verification",
    }
    await f.t.run(({ db }) => db.patch(f.ids.conversationId, { ownerId: OTHER }))
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, args)).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(f.ids.driverProfileId, { isActive: false }))
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
        ...args,
        source: { kind: "recruitment", driverProfileId: f.ids.driverProfileId },
      })
    ).rejects.toThrow()
  })

  it("withdraws without deleting history or creating a payable booking", async () => {
    const f = await issued()
    await expect(
      f
        .actor(OTHER)
        .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    ).rejects.toThrow()
    await expect(
      f
        .actor(SELLER)
        .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 0 })
    ).rejects.toThrow()
    await f
      .actor(SELLER)
      .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    const view = await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(view?.status).toBe("withdrawn")
    expect(view?.history[0]?.current).toBe(false)
    expect(await f.actor(DRIVER).query(api.paidSeatOffers.mine, {})).toHaveLength(1)
    expect(await f.t.run(({ db }) => db.query("seatBookings").collect())).toEqual([])
  })

  it("requires closing listings and withdrawing proposals before seller retirement, preserving all payout holds", async () => {
    const f = await issued()
    const hold = await f.t.run(({ db }) => db.get(f.ids.holdId))
    const originalVersion = await f.t.run(({ db }) => db.get(f.offer.versionId))
    await f.grant()
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic removed manager",
    })
    const retire = () =>
      f.t.mutation(internal.seatAuthorization.retireSeller, {
        teamId: f.ids.teamId,
        operatorId: "ren81_test_operator",
        evidenceRef: "synthetic:retirement-approved",
        settlementEvidenceRef: "synthetic:no-financial-obligations",
      })
    await expect(retire()).rejects.toThrow()
    await f.actor(SELLER).mutation(api.paidSeatOffers.setListingStatus, {
      listingId: f.l.listingId,
      expectedRevision: 1,
      status: "closed",
    })
    await expect(retire()).rejects.toThrow()
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, DRIVER))).not.toEqual([])
    await f
      .actor(SELLER)
      .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    await retire()
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, DRIVER))).toEqual([])
    expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(hold)
    for (const subject of [SELLER, DRIVER]) {
      const historical = await f
        .actor(subject)
        .query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
      expect(historical?.history).toHaveLength(1)
      expect(historical).toMatchObject({ canPay: false, canSign: false, holdsInventory: false })
      expect(historical?.history[0]?.current).toBe(false)
    }
    for (const subject of [OTHER, MANAGER])
      await expect(
        f.actor(subject).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
      ).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.get(f.offer.versionId))).toEqual(originalVersion)
  })

  it("deduplicates concurrent issue retries transactionally", async () => {
    const f = await fixture(),
      l = await f.publish()
    const args = {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment" as const, driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Same eligible driver",
    }
    const results = await Promise.all([
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, args),
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, args),
    ])
    expect(results[0]).toEqual(results[1])
    expect(await f.t.run(({ db }) => db.query("paidSeatOffers").collect())).toHaveLength(1)
    expect(await f.t.run(({ db }) => db.query("paidSeatOfferVersions").collect())).toHaveLength(1)
  })

  it("lets the named driver decline, then requires a new immutable revision to reissue", async () => {
    const f = await issued(),
      original = await f.t.run(({ db }) => db.get(f.offer.versionId))
    await f
      .actor(DRIVER)
      .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId }))?.status
    ).toBe("withdrawn")
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow(
      "Offer changed"
    )
    const next = await f
      .actor(SELLER)
      .mutation(api.paidSeatOffers.issue, { ...f.args, expectedOfferRevision: 1 })
    expect(next.revision).toBe(2)
    expect(next.versionId).not.toBe(f.offer.versionId)
    expect(await f.t.run(({ db }) => db.get(f.offer.versionId))).toEqual(original)
  })

  it("rejects a source from another team even when title, car and dates match", async () => {
    const f = await issued()
    const foreign = await f.t.run(async ({ db }) => {
      const original = await db.get(f.ids.teamId)
      if (!original) throw new Error("Missing fixture")
      const { _id, _creationTime, ...fields } = original
      const teamId = await db.insert("teams", { ...fields, name: "Same event name" })
      const eventId = await db.insert("teamEvents", {
        teamId,
        title: "Explicitly linked calendar event",
        date: "2099-06-01",
        endDate: "2099-06-02",
        type: "race",
        createdBy: SELLER,
        createdAt: 1,
        updatedAt: 1,
      })
      const applicationId = await db.insert("teamApplications", {
        teamId,
        driverId: DRIVER,
        status: "pending",
        message: "Different team",
        driverExperience: "advanced",
        preferredDates: [],
        createdAt: 1,
        updatedAt: 1,
      })
      return { teamId, eventId, applicationId }
    })
    await expect(f.save({ expectedRevision: 1, teamEventId: foreign.eventId })).rejects.toThrow()
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
        ...f.args,
        source: { kind: "application", applicationId: foreign.applicationId },
      })
    ).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(f.ids.announcementId, { teamId: foreign.teamId }))
    await expect(
      f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
        ...f.args,
        source: { kind: "inquiry", conversationId: f.ids.conversationId },
      })
    ).rejects.toThrow()
  })

  it("does not treat imported race records as endurance inventory", async () => {
    const f = await fixture()
    const imported = await f.t.run(({ db }) =>
      db.insert("raceEvents", {
        name: "Synthetic event",
        startDate: "2099-06-01",
        endDate: "2099-06-02",
        source: "manual",
        isVerified: true,
        trackName: "Synthetic track",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    await f.t.run(({ db }) => db.patch(f.ids.carId, { raceEventId: imported }))
    await expect(f.save()).rejects.toThrow("Active endurance event")
    expect(await f.t.query(api.paidSeatOffers.catalog, {})).toEqual([])
  })

  it("applies the seller's fee cap server-side and keeps issued quotes fixed when global rates change", async () => {
    const f = await fixture()
    await f.t.run(({ db }) =>
      db.patch(required(f.ids.users[SELLER]), { platformFeeCapPercentage: 3 })
    )
    const l = await f.publish()
    const offer = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment", driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Synthetic eligible driver",
    })
    const before = await f.actor(SELLER).query(api.paidSeatOffers.get, { offerId: offer.offerId })
    expect(before?.history[0]?.quote).toMatchObject({
      platformFeePercentage: 3,
      platformFeeCents: 300,
      sellerNetCents: 9700,
      totalCents: 10330,
    })
    await f.t.run(({ db }) =>
      db.patch(required(f.ids.users[SELLER]), { platformFeeCapPercentage: 1 })
    )
    expect(
      (await f.actor(SELLER).query(api.paidSeatOffers.get, { offerId: offer.offerId }))?.history[0]
        ?.quote
    ).toEqual(before?.history[0]?.quote)
  })

  it.each([
    0,
    99,
    100.5,
    5000001,
    Number.NaN,
  ])("rejects invalid price cents %s", async (priceCents) => {
    const f = await fixture()
    await expect(f.save({ terms: { ...TERMS, priceCents } })).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.query("paidSeatListings").collect())).toEqual([])
  })

  it("preserves already issued private history while current membership removal blocks new team actions", async () => {
    const f = await issued()
    await f.t.run(async ({ db }) => {
      const member = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) => q.eq("organizationId", ORG).eq("userId", SELLER))
        .unique()
      if (!member) throw new Error("Missing fixture membership")
      await db.patch(member._id, { active: false })
    })
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow()
    const history = await f
      .actor(DRIVER)
      .query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    expect(history?.history).toHaveLength(1)
    expect(history?.history[0]?.current).toBe(false)
    expect(await f.t.query(api.paidSeatOffers.catalog, {})).toEqual([])
  })

  it("requires a fresh version under current authority when an issuer is revoked, even with identical terms and evidence", async () => {
    const f = await fixture(),
      l = await f.publish()
    await f.grant()
    const args = {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment" as const, driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Same independently checked eligibility",
    }
    const first = await f.actor(MANAGER).mutation(api.paidSeatOffers.issue, args)
    const original = await f.t.run(({ db }) => db.get(first.versionId))
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic financial manager removed",
    })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: first.offerId }))?.history[0]
        ?.current
    ).toBe(false)
    const second = await f
      .actor(SELLER)
      .mutation(api.paidSeatOffers.issue, { ...args, expectedOfferRevision: 1 })
    expect(second.offerId).toBe(first.offerId)
    expect(second.revision).toBe(2)
    expect(second.versionId).not.toBe(first.versionId)
    expect(await f.t.run(({ db }) => db.get(first.versionId))).toEqual(original)
    const history = (
      await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: first.offerId })
    )?.history
    expect(history?.map((version) => [version.revision, version.current])).toEqual([
      [1, false],
      [2, true],
    ])
    expect(
      await f
        .actor(SELLER)
        .mutation(api.paidSeatOffers.issue, { ...args, expectedOfferRevision: 2 })
    ).toEqual(second)
  })

  it("does not resurrect an old offer after a manager's authority is revoked and regranted", async () => {
    const f = await fixture(),
      l = await f.publish()
    await f.grant()
    const args = {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment" as const, driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Unchanged eligibility verification",
    }
    const first = await f.actor(MANAGER).mutation(api.paidSeatOffers.issue, args)
    const original = await f.t.run(({ db }) => db.get(first.versionId))
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic revoked authority",
    })
    await f.grant()
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: first.offerId }))?.history[0]
        ?.current
    ).toBe(false)
    const second = await f
      .actor(MANAGER)
      .mutation(api.paidSeatOffers.issue, { ...args, expectedOfferRevision: 1 })
    expect(second.offerId).toBe(first.offerId)
    expect(second.revision).toBe(2)
    expect(await f.t.run(({ db }) => db.get(first.versionId))).toEqual(original)
    expect(
      (
        await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: first.offerId })
      )?.history.map((version) => [version.revision, version.current])
    ).toEqual([
      [1, false],
      [2, true],
    ])
  })

  it("publishes track-id-only events using the active catalog venue and invalidates an inactive track", async () => {
    const f = await fixture()
    const trackId = await f.t.run(({ db }) =>
      db.insert("tracks", {
        name: "Catalog-only test venue",
        location: "Synthetic location",
        isActive: true,
      })
    )
    await f.t.run(({ db }) => db.patch(f.ids.eventId, { trackId, trackName: undefined }))
    const l = await f.publish()
    const catalog = await f.t.query(api.paidSeatOffers.catalog, {})
    expect(catalog).toHaveLength(1)
    expect(catalog[0]?.context).toMatchObject({ trackId, venue: "Catalog-only test venue" })
    const offer = await f.actor(SELLER).mutation(api.paidSeatOffers.issue, {
      listingId: l.listingId,
      listingRevision: 1,
      expectedOfferRevision: 0,
      source: { kind: "recruitment", driverProfileId: f.ids.driverProfileId },
      eligibilityEvidence: "Synthetic licence verified",
    })
    await f.t.run(({ db }) => db.patch(trackId, { isActive: false }))
    expect(await f.t.query(api.paidSeatOffers.catalog, {})).toEqual([])
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: offer.offerId }))?.history[0]
        ?.current
    ).toBe(false)
  })

  it.each([
    "calendar",
    "event",
    "car",
    "series",
  ])("invalidates a proposal on %s revision change even when displayed names and dates remain identical", async (kind) => {
    const f = await issued()
    await f.t.run(async ({ db }) => {
      if (kind === "calendar") await db.patch(f.ids.teamEventId, { updatedAt: 2 })
      if (kind === "event") await db.patch(f.ids.eventId, { updatedAt: 2 })
      if (kind === "car") await db.patch(f.ids.carId, { updatedAt: 2 })
      if (kind === "series") await db.patch(f.ids.seriesId, { updatedAt: 2 })
    })
    expect(
      (await f.actor(DRIVER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId }))
        ?.history[0]?.current
    ).toBe(false)
    await expect(f.actor(SELLER).mutation(api.paidSeatOffers.issue, f.args)).rejects.toThrow()
  })
})
