// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"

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

const instances: ReturnType<typeof convexTest>[] = []
beforeEach(() => {
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
  vi.useFakeTimers()
})
afterEach(async () => {
  try {
    for (const t of instances) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    instances.length = 0
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})
async function fixture() {
  const t = convexTest(schema, modules)
  instances.push(t)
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

async function workspaceFixture() {
  const f = await issued()
  const legacy = await f.t.run(async ({ db }) => {
    const offeringId = await db.insert("seatOfferings", {
      teamId: f.ids.teamId,
      teamCarId: f.ids.carId,
      raceEventId: f.ids.eventId,
      hostUserId: SELLER,
      title: "Legacy seat",
      spotCount: 2,
      priceCents: 20000,
      depositCents: 5000,
      isActive: false,
      createdAt: 1,
      updatedAt: 1,
    })
    const bookingId = await db.insert("seatBookings", {
      seatOfferingId: offeringId,
      teamCarId: f.ids.carId,
      raceEventId: f.ids.eventId,
      teamId: f.ids.teamId,
      hostUserId: SELLER,
      driverId: DRIVER,
      status: "cancelled",
      priceCents: 20000,
      depositCents: 5000,
      balanceCents: 15000,
      platformFeePercentage: 5,
      availableStartDate: "2098-01-01",
      availableEndDate: "2098-01-02",
      driverExperience: "advanced",
      budgetBand: "Private budget",
      seriesClass: "Private class",
      whyBuying: "Private driver evidence",
      driverMessage: "Private application",
      teamMessage: "Private response",
      cancellationReason: "Private reason",
      stripeDepositCheckoutSessionId: "cs_test_private",
      stripeDepositPaymentIntentId: "pi_private",
      createdAt: 1,
      updatedAt: 1,
    })
    const conversationId = await db.insert("conversations", {
      renterId: DRIVER,
      ownerId: SELLER,
      conversationType: "seat",
      seatBookingId: bookingId,
      lastMessageAt: 1,
      lastMessageText: "Private message",
      unreadCountRenter: 0,
      unreadCountOwner: 0,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return { offeringId, bookingId, conversationId }
  })
  return { ...f, legacy }
}

it("projects the frozen offer context and quote and keeps signing and payment unavailable", async () => {
  const f = await workspaceFixture()
  const result = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  const offer = result.offers[0]
  expect(offer).toMatchObject({
    _id: f.offer.offerId,
    current: true,
    eventName: "Synthetic event",
    priceCents: 10000,
    canSign: false,
    canPay: false,
  })
  expect(offer?.totalCents).toBe((offer?.priceCents ?? 0) + (offer?.cardFeeCents ?? 0))
  await f.t.run(({ db }) => db.patch(f.ids.eventId, { name: "Changed later", updatedAt: 200 }))
  const changed = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(changed.offers[0]).toMatchObject({ ...offer, current: false })
})

it("allows explicit managers and signatories but denies ordinary members and the wrong organization", async () => {
  const f = await workspaceFixture()
  await f.grant()
  await expect(
    f.actor(MEMBER).query(api.seatWorkspace.team, { teamId: f.ids.teamId })
  ).rejects.toThrow()
  await f.actor(SELLER).mutation(api.seatAuthorization.grantCapabilities, {
    teamId: f.ids.teamId,
    userId: MEMBER,
    manage: false,
    sign: true,
    evidenceRef: "synthetic:signatory",
  })
  for (const user of [SELLER, MANAGER, MEMBER]) {
    const data = await f.actor(user).query(api.seatWorkspace.team, { teamId: f.ids.teamId })
    expect(data.offers).toHaveLength(1)
    expect(data.bookings).toHaveLength(1)
  }
  await expect(
    f.t
      .withIdentity({ subject: MANAGER, org_id: "org_wrong" })
      .query(api.seatWorkspace.team, { teamId: f.ids.teamId })
  ).rejects.toThrow()
  for (const user of [DRIVER, OTHER])
    await expect(
      f.actor(user).query(api.seatWorkspace.team, { teamId: f.ids.teamId })
    ).rejects.toThrow()
  await f.t.run(async ({ db }) => {
    const member = await db
      .query("seatFinancialGrants")
      .withIndex("by_team_user", (q) => q.eq("teamId", f.ids.teamId).eq("userId", MEMBER))
      .unique()
    if (!member) throw new Error("Expected grant")
    await db.patch(member._id, { revokedAt: Date.now() })
  })
  await expect(
    f.actor(MEMBER).query(api.seatWorkspace.team, { teamId: f.ids.teamId })
  ).rejects.toThrow()
})

it("removes a departed manager's access while preserving driver and historical seller reads", async () => {
  const f = await workspaceFixture()
  await f.grant()
  await f.t.run(async ({ db }) => {
    for (const userId of [SELLER, MANAGER]) {
      const member = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) => q.eq("organizationId", ORG).eq("userId", userId))
        .unique()
      if (!member) throw new Error("Expected member")
      await db.patch(member._id, { active: false })
    }
  })
  await expect(
    f.actor(MANAGER).query(api.seatWorkspace.team, { teamId: f.ids.teamId })
  ).rejects.toThrow()
  await expect(
    f.actor(MANAGER).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  ).rejects.toThrow()
  for (const subject of [DRIVER, SELLER])
    expect(
      await f.actor(subject).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
    ).toMatchObject({ _id: f.legacy.bookingId })
})

it("does not expose personal conversations to financial viewers or platform operators", async () => {
  const f = await workspaceFixture()
  await f.grant()
  for (const user of [SELLER, DRIVER])
    expect(
      await f.actor(user).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
    ).toMatchObject({ conversationId: f.legacy.conversationId })
  const manager = await f
    .actor(MANAGER)
    .query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  expect(manager).not.toHaveProperty("conversationId")
  const operator = await f.t
    .withIdentity({ subject: OTHER, publicMetadata: { role: "admin" } })
    .query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  expect(operator).not.toHaveProperty("conversationId")
  await f.t.run(({ db }) => db.patch(f.legacy.conversationId, { deletedByRenter: true }))
  expect(
    await f.actor(DRIVER).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  ).not.toHaveProperty("conversationId")
})

it("uses an explicit legacy projection and never infers fees or missing payment statuses", async () => {
  const f = await workspaceFixture()
  const data = await f
    .actor(DRIVER)
    .query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  expect(data).toMatchObject({
    priceCents: 20000,
    depositCents: 5000,
    balanceCents: 15000,
    canPay: false,
    canSign: false,
  })
  expect(data?.depositPaymentStatus).toBeUndefined()
  expect(data?.balancePaymentStatus).toBeUndefined()
  expect(data).not.toHaveProperty("cardFeeCents")
  expect(data).not.toHaveProperty("totalCents")
  const serialized = JSON.stringify(data)
  for (const secret of [
    "pi_private",
    "cs_test_private",
    "Private budget",
    "Private driver evidence",
    "Private application",
    "Private response",
    "Private reason",
    "platformFeePercentage",
    "hostUserId",
    "driverId",
  ])
    expect(serialized).not.toContain(secret)
})

it("reports pending and failed refunds separately from the amount actually returned", async () => {
  const f = await workspaceFixture()
  await f.t.run(async ({ db }) => {
    await db.insert("seatRefundAttempts", {
      bookingId: f.legacy.bookingId,
      teamId: f.ids.teamId,
      sellerId: SELLER,
      driverId: DRIVER,
      phase: "deposit",
      source: "application",
      requestKey: "request-private",
      idempotencyKey: "key-private",
      paymentIntentId: "pi_private",
      chargeId: "ch_private",
      destinationAccountId: ACCOUNT,
      capturedAmountCents: 5000,
      currency: "usd",
      entitlementCents: 5000,
      requestedAmountCents: 5000,
      settledAmountCents: 0,
      reason: "private refund",
      status: "failed",
      refundId: "re_private",
      syncVersion: 1,
      observationVersion: 1,
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert("seatSettlementReviews", {
      bookingId: f.legacy.bookingId,
      teamId: f.ids.teamId,
      sellerId: SELLER,
      driverId: DRIVER,
      phase: "deposit",
      status: "held",
      paymentIntentId: "pi_private",
      refundStatus: "failed",
      reason: "private review",
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
    })
  })
  const result = await f
    .actor(DRIVER)
    .query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  expect(result?.refundSummary).toMatchObject({
    requestedAmountCents: 5000,
    settledAmountCents: 0,
    requiresReview: true,
    attempts: [{ phase: "deposit", status: "failed", settledAmountCents: 0 }],
  })
  const serialized = JSON.stringify(result)
  for (const secret of [
    "pi_private",
    "ch_private",
    "re_private",
    ACCOUNT,
    "private review",
    "private refund",
  ])
    expect(serialized).not.toContain(secret)
})

it("projects expired inventory immediately without changing capacity or payout holds", async () => {
  const f = await issued()
  await f.actor(SELLER).mutation(api.paidSeatInventory.approve, {
    offerId: f.offer.offerId,
    expectedRevision: f.offer.revision,
  })
  await f.t.run(async ({ db }) => {
    const hold = await db
      .query("paidSeatHolds")
      .withIndex("by_offer", (q) => q.eq("offerId", f.offer.offerId))
      .unique()
    if (!hold) throw new Error("Expected hold")
    await db.patch(hold._id, { expiresAt: Date.now() - 1 })
  })
  const before = await f.t.run(async ({ db }) => ({
    holds: await db.query("paidSeatHolds").collect(),
    payouts: await db.query("payoutRecoveryCases").collect(),
  }))
  const result = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(result.offers[0]).toMatchObject({
    current: false,
    inventory: { status: "expired", holdsInventory: false },
    canPay: false,
    canSign: false,
  })
  expect(
    await f.t.run(async ({ db }) => ({
      holds: await db.query("paidSeatHolds").collect(),
      payouts: await db.query("payoutRecoveryCases").collect(),
    }))
  ).toEqual(before)
})

it("rejects anonymous, unrelated, banned and deleting accounts", async () => {
  const f = await workspaceFixture()
  await expect(f.t.query(api.seatWorkspace.driver, {})).rejects.toThrow()
  await expect(f.t.query(api.seatWorkspace.team, { teamId: f.ids.teamId })).rejects.toThrow()
  await expect(
    f.t.query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  ).rejects.toThrow()
  await expect(
    f.actor(OTHER).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  ).rejects.toThrow()
  const driverId = f.ids.users[DRIVER]
  if (!driverId) throw new Error("Expected driver")
  await f.t.run(({ db }) => db.patch(driverId, { isBanned: true }))
  await expect(f.actor(DRIVER).query(api.seatWorkspace.driver, {})).rejects.toThrow()
  await f.t.run(async ({ db }) => {
    await db.patch(driverId, { isBanned: false })
    await db.insert("accountDeletionIntents", {
      subject: DRIVER,
      status: "locked",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  await expect(
    f.actor(DRIVER).query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  ).rejects.toThrow()
})

it("limits recent legacy results to 100 and labels the limit", async () => {
  const f = await workspaceFixture()
  await f.t.run(async ({ db }) => {
    const row = await db.get(f.legacy.bookingId)
    if (!row) throw new Error("Expected booking")
    const { _id, _creationTime, ...copy } = row
    for (let i = 0; i < 101; i++) await db.insert("seatBookings", { ...copy, createdAt: 2 + i })
  })
  const result = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(result.bookings).toHaveLength(100)
  expect(result.limit).toBe(100)
})

it("keeps the frozen offer driver name while legacy display names never fall back to email", async () => {
  const f = await workspaceFixture()
  const before = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(before.offers[0]?.driverAccountName).toBe(`${DRIVER} display`)
  await f.t.run(async ({ db }) => {
    const driverId = f.ids.users[DRIVER]
    if (!driverId) throw new Error("Expected driver")
    await db.patch(driverId, {
      name: "Updated &amp; public driver",
      email: "private-contact@example.com",
    })
  })
  const updated = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(updated.offers[0]?.driverAccountName).toBe(`${DRIVER} display`)
  expect(updated.bookings[0]?.driverAccountName).toBe("Updated & public driver")
  await f.t.run(async ({ db }) => {
    const driverId = f.ids.users[DRIVER]
    if (!driverId) throw new Error("Expected driver")
    await db.patch(driverId, { name: "   " })
  })
  const unnamed = await f
    .actor(DRIVER)
    .query(api.seatWorkspace.booking, { bookingId: f.legacy.bookingId })
  expect(unnamed?.driverAccountName).toBe("Driver account")
  expect(JSON.stringify(unnamed)).not.toContain("private-contact@example.com")
})
