import { convexTest } from "convex-test"
import { vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

let modules: Record<string, () => Promise<unknown>>
const SELLER = "ren84_seller",
  MANAGER = "ren84_manager",
  MEMBER = "ren84_member",
  DRIVER = "ren84_driver",
  OTHER = "ren84_other"
const ORG = "org_ren84_test",
  ACCOUNT = "acct_ren84Synthetic"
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

async function fixture(capacity = 1, checkInAt = CHECK_IN) {
  const t = convexTest(schema, modules)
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
      name: "REN84 test team",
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
      caseKey: "REN84-PRESERVE",
      subject: SELLER,
      legacyAccountId: ACCOUNT,
      currentAccountId: ACCOUNT,
      held: false,
      state: "released",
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
    operatorId: "ren84_test_operator",
    evidenceRef: "synthetic:verified-owner",
    consentRef: "synthetic:seller-consent",
    legalSellerName: "REN84 Synthetic Legal Seller",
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

export async function fullRefundFixture(
  inputModules: Record<string, () => Promise<unknown>>,
  days = 14
) {
  modules = inputModules
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_local_refunds_only")
  vi.spyOn(Date, "now").mockReturnValue(CHECK_IN - days * 86400000)
  const f = await issued(),
    inventory = await approve(f, f.offer)
  const ids = await f.t.run(async ({ db }) => {
    const version = (await db.get(f.offer.versionId))!,
      hold = (await db.get(inventory.holdId!))!
    const attemptId = await db.insert("paidSeatPaymentAttempts", {
      offerId: f.offer.offerId,
      offerVersionId: version._id,
      holdId: hold._id,
      teamId: f.ids.teamId,
      driverId: DRIVER,
      sellerId: SELLER,
      destination: ACCOUNT,
      agreementRef: "local-only-never-deployed",
      agreementEvidenceVersion: "local-v1",
      quote: version.quote,
      title: "Synthetic only",
      livemode: false,
      status: "paid",
      customerId: "cus_fullLocal",
      sessionId: "cs_test_fullLocal",
      intentId: "pi_fullLocal",
      expiresAt: Date.now() + 3600000,
      holdExpiresAt: hold.expiresAt,
      creationRetryUntil: Date.now() + 7200000,
      observationVersion: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    const purchaseId = await db.insert("paidSeatPurchases", {
      attemptId,
      offerId: f.offer.offerId,
      offerVersionId: version._id,
      holdId: hold._id,
      teamId: f.ids.teamId,
      driverId: DRIVER,
      sellerId: SELLER,
      agreementRef: "local-only-never-deployed",
      agreementEvidenceVersion: "local-v1",
      destination: ACCOUNT,
      quote: version.quote,
      livemode: false,
      sessionId: "cs_test_fullLocal",
      intentId: "pi_fullLocal",
      chargeId: "ch_fullLocal",
      chargeCreatedAt: Date.now(),
      captureObservedAt: Date.now(),
      status: "confirmed",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    await db.patch(hold._id, { status: "confirmed", paymentAttemptId: attemptId, purchaseId })
    await db.insert("users", { externalId: "full_operator", name: "Synthetic operator" })
    return { attemptId, purchaseId }
  })
  const op = f.t.withIdentity({ subject: "full_operator", publicMetadata: { role: "admin" } })
  const plan = () =>
    f.actor(DRIVER).mutation(api.paidSeatFullRefunds.cancelPurchase, {
      purchaseId: ids.purchaseId,
      kind: "driver",
      reason: "Private local cancellation reason",
    })
  const snapshot = () =>
    f.t.run(async ({ db }) => ({
      plans: await db.query("paidSeatFullRefundPlans").collect(),
      refunds: await db.query("paidSeatFullRefundAttempts").collect(),
      reviews: await db.query("paidSeatFullRefundReviews").collect(),
      holds: await db.query("paidSeatHolds").collect(),
      payout: await db.query("payoutRecoveryCases").collect(),
      payments: await db.query("paidSeatPaymentAttempts").collect(),
      purchases: await db.query("paidSeatPurchases").collect(),
    }))
  return {
    ...f,
    fullIds: ids,
    op,
    plan,
    snapshot,
    DRIVER,
    SELLER,
    OTHER,
    MEMBER,
    MANAGER,
    proof: {
      paymentAttemptId: ids.attemptId,
      sessionId: "cs_test_fullLocal",
      paymentIntentId: "pi_fullLocal",
      chargeId: "ch_fullLocal",
      destinationAccountId: ACCOUNT,
      customerId: "cus_fullLocal",
      capturedAmountCents: 10330,
      currency: "usd" as const,
      livemode: false,
    },
  }
}
