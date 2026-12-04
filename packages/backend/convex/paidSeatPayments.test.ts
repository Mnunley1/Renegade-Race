// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { additionalDeletionBlockers } from "./accountDeletionChecks"
import { occupiesCapacity } from "./paidSeatInventoryRules"
import { attemptMetadata, type CheckoutObservation } from "./paidSeatPaymentRules"
import schema from "./schema"

const PAYMENT_ERROR_0 = /driver/i
const PAYMENT_ERROR_1 = /authenticated/i
const PAYMENT_ERROR_2 = /signatures/i
const PAYMENT_ERROR_3 = /unavailable/i
const PAYMENT_ERROR_4 = /agreement/i
const PAYMENT_ERROR_5 = /changed/i
const PAYMENT_ERROR_6 = /quote/i
const PAYMENT_ERROR_7 = /confirmed|purchase/i

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const signature = vi.hoisted(() => ({ enabled: true, patch: {} as Record<string, unknown> }))
vi.mock("./paidSeatPaymentAuthorization", () => ({
  requirePayableSeatAgreement: async (
    ctx: { db: { get: (id: string) => Promise<{ expiresAt: number }> } },
    binding: Record<string, string>
  ) => {
    if (!signature.enabled) throw new Error("Both signatures required")
    const hold = await ctx.db.get(binding.holdId)
    return {
      ...binding,
      agreementRef: "synthetic-local-agreement",
      evidenceVersion: "synthetic-local-evidence-v1",
      expiresAt: hold.expiresAt,
      livemode: false,
      ...signature.patch,
    }
  },
}))
const SELLER = "ren84_seller",
  MANAGER = "ren84_manager",
  MEMBER = "ren84_member",
  DRIVER = "ren84_driver",
  OTHER = "ren84_other"
const ORG = "org_ren84_test",
  ACCOUNT = "acct_ren84Synthetic"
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
  vi.stubEnv("PAID_SEAT_CHECKOUT_ENABLED", "true")
  signature.enabled = true
  signature.patch = {}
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
const START = CHECK_IN - 7 * 24 * 60 * 60 * 1000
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

async function payable(capacity = 1) {
  clock()
  const f = await issued(capacity)
  const inventory = await approve(f, f.offer)
  const prepare = () =>
    f.actor(DRIVER).mutation(internal.paidSeatPayments.prepare, {
      offerId: f.offer.offerId,
      expectedRevision: f.offer.revision,
      livemode: false,
    })
  const row = async (id: Id<"paidSeatPaymentAttempts">) => {
    const a = await f.t.query(internal.paidSeatPayments.load, { attemptId: id })
    if (!a) throw new Error("Attempt missing")
    return a
  }
  const bound = async () => {
    const id = await prepare()
    await f.actor(DRIVER).mutation(internal.paidSeatPayments.bindCustomer, {
      attemptId: id,
      customerId: "cus_ren84Local",
    })
    return row(id)
  }
  return { ...f, inventory, prepare, row, bound }
}
type Payable = Awaited<ReturnType<typeof payable>>
function observation(
  a: Doc<"paidSeatPaymentAttempts">,
  status: "open" | "processing" | "paid" | "expired" = "open"
): CheckoutObservation {
  const paid = status === "paid"
  return {
    sessionId: "cs_test_ren84Local",
    sessionStatus: { open: "open", processing: "open", paid: "complete", expired: "expired" }[
      status
    ],
    paymentStatus: paid ? "paid" : "unpaid",
    sessionMode: "payment",
    livemode: false,
    customerId: "cus_ren84Local",
    amountCents: a.quote.totalCents,
    currency: "usd",
    expiresAt: a.expiresAt,
    clientReferenceId: a._id,
    metadata: attemptMetadata(a),
    intent: {
      id: "pi_ren84Local",
      status: {
        open: "requires_payment_method",
        processing: "processing",
        paid: "succeeded",
        expired: "canceled",
      }[status],
      livemode: false,
      amountCents: a.quote.totalCents,
      receivedCents: paid ? a.quote.totalCents : 0,
      currency: "usd",
      customerId: "cus_ren84Local",
      destination: ACCOUNT,
      applicationFeeCents: a.quote.platformFeeCents + a.quote.cardFeeCents,
      captureMethod: "automatic",
      metadata: attemptMetadata(a),
      ...(paid
        ? {
            charge: {
              id: "ch_ren84Local",
              intentId: "pi_ren84Local",
              livemode: false,
              amountCents: a.quote.totalCents,
              capturedCents: a.quote.totalCents,
              refundedCents: 0,
              currency: "usd",
              paid: true,
              captured: true,
              disputed: false,
              chargeCreatedAt: a.createdAt,
              destination: ACCOUNT,
              applicationFeeCents: a.quote.platformFeeCents + a.quote.cardFeeCents,
              customerId: "cus_ren84Local",
              metadata: attemptMetadata(a),
            },
          }
        : {}),
    },
  }
}
async function observe(f: Payable, a: Doc<"paidSeatPaymentAttempts">, o = observation(a)) {
  const begin = await f.t.mutation(internal.paidSeatPayments.beginObservation, { attemptId: a._id })
  await f.t.mutation(internal.paidSeatPayments.observe, {
    attemptId: a._id,
    revision: begin.revision,
    observation: o,
    providerEligible: true,
  })
  return f.row(a._id)
}
function outcome(f: Payable) {
  return f.t.run(async ({ db }) => ({
    attempts: await db.query("paidSeatPaymentAttempts").collect(),
    purchases: await db.query("paidSeatPurchases").collect(),
    reviews: await db.query("paidSeatPaymentReviews").collect(),
    holds: await db.query("paidSeatHolds").collect(),
    operations: await db.query("accountOperations").collect(),
  }))
}

describe("full-payment seat attempt reservation", () => {
  it("snapshots the exact fee/recipient and reserves one durable attempt across concurrent starts", async () => {
    const f = await payable()
    const [a, b] = await Promise.all([f.prepare(), f.prepare()])
    expect(a).toBe(b)
    const result = await outcome(f)
    expect(result.attempts).toHaveLength(1)
    expect(result.attempts[0]).toMatchObject({
      driverId: DRIVER,
      sellerId: SELLER,
      destination: ACCOUNT,
      status: "creating",
      quote: {
        priceCents: 10000,
        cardFeeCents: 330,
        totalCents: 10330,
        platformFeeCents: 500,
        sellerNetCents: 9500,
      },
    })
    expect(result.holds[0].paymentAttemptId).toBe(a)
    expect(result.operations.filter((o) => o.status === "active")).toHaveLength(2)
  })
  it.each([
    SELLER,
    MANAGER,
    MEMBER,
    OTHER,
  ])("rejects checkout reservation by %s", async (subject) => {
    const f = await payable()
    await f.grant()
    await expect(
      f.actor(subject).mutation(internal.paidSeatPayments.prepare, {
        offerId: f.offer.offerId,
        expectedRevision: 1,
        livemode: false,
      })
    ).rejects.toThrow(PAYMENT_ERROR_0)
    expect((await outcome(f)).attempts).toHaveLength(0)
  })
  it("rejects anonymous reservation and cross-driver recovery", async () => {
    const f = await payable(),
      a = await f.bound()
    await expect(
      f.t.mutation(internal.paidSeatPayments.prepare, {
        offerId: f.offer.offerId,
        expectedRevision: 1,
        livemode: false,
      })
    ).rejects.toThrow(PAYMENT_ERROR_1)
    await expect(
      f
        .actor(OTHER)
        .query(internal.paidSeatPayments.forDriver, { offerId: f.offer.offerId, attemptId: a._id })
    ).rejects.toThrow(PAYMENT_ERROR_0)
  })
  it("does not accept client amounts or destinations", async () => {
    const f = await payable()
    const args = {
      offerId: f.offer.offerId,
      expectedRevision: 1,
      livemode: false,
      totalCents: 1,
      destination: "acct_tampered",
    }
    await expect(
      f.actor(DRIVER).mutation(internal.paidSeatPayments.prepare, args)
    ).rejects.toThrow()
    expect((await outcome(f)).attempts).toHaveLength(0)
  })
  it.each([
    "held",
    "blocked",
    "review",
    "expired",
    "released",
    "waitlisted",
    "ready",
  ])("rejects %s prerequisites without provider work", async (kind) => {
    const f = await payable()
    await f.t.run(async ({ db }) => {
      if (kind === "held") await db.patch(f.ids.holdId, { held: true, state: "held" })
      else if (kind === "blocked") await db.patch(f.ids.users[DRIVER], { isBanned: true })
      else
        await db.patch(required(f.inventory.holdId), {
          status: kind as "review" | "expired" | "released" | "waitlisted" | "ready",
        })
    })
    await expect(f.prepare()).rejects.toThrow()
    expect((await outcome(f)).attempts).toHaveLength(0)
  })
  it("requires signatures and rollout permission, even for a valid held offer", async () => {
    const f = await payable()
    signature.enabled = false
    await expect(f.prepare()).rejects.toThrow(PAYMENT_ERROR_2)
    signature.enabled = true
    vi.stubEnv("PAID_SEAT_CHECKOUT_ENABLED", "false")
    await expect(f.prepare()).rejects.toThrow(PAYMENT_ERROR_3)
    expect((await outcome(f)).attempts).toHaveLength(0)
  })
  it.each([
    { sellerId: OTHER },
    { driverId: OTHER },
    { evidenceVersion: "" },
    { agreementRef: "" },
    { expiresAt: 1 },
    { livemode: true },
  ])("rejects a mismatched agreement handoff %j", async (patch) => {
    const f = await payable()
    signature.patch = patch
    await expect(f.prepare()).rejects.toThrow(PAYMENT_ERROR_4)
  })
  it("rejects a stale offer revision and a tampered server quote", async () => {
    const f = await payable()
    await expect(
      f.actor(DRIVER).mutation(internal.paidSeatPayments.prepare, {
        offerId: f.offer.offerId,
        expectedRevision: 99,
        livemode: false,
      })
    ).rejects.toThrow(PAYMENT_ERROR_5)
    await f.t.run(async ({ db }) => {
      const version = await db.get(f.offer.versionId)
      if (!version) throw new Error("Version missing")
      await db.patch(version._id, { quote: { ...version.quote, totalCents: 100 } })
    })
    await expect(f.prepare()).rejects.toThrow(PAYMENT_ERROR_6)
  })
  it("holds customer binding stable and persists dispatch before provider creation", async () => {
    const f = await payable(),
      a = await f.bound()
    await expect(
      f.t.mutation(internal.paidSeatPayments.bindCustomer, {
        attemptId: a._id,
        customerId: "cus_other",
      })
    ).rejects.toThrow(PAYMENT_ERROR_5)
    await f.t.mutation(internal.paidSeatPayments.dispatch, { attemptId: a._id })
    expect((await f.row(a._id)).dispatchedAt).toBe(START)
    await f.t.mutation(internal.paidSeatPayments.abortUndispatched, { attemptId: a._id })
    expect((await f.row(a._id)).status).toBe("creating")
  })
  it("safely abandons only an attempt that never dispatched Checkout", async () => {
    const f = await payable(),
      a = await f.bound()
    await f.t.mutation(internal.paidSeatPayments.abortUndispatched, { attemptId: a._id })
    expect((await f.row(a._id)).status).toBe("expired")
    expect((await outcome(f)).operations.every((o) => o.status === "completed")).toBe(true)
    expect(await f.prepare()).not.toBe(a._id)
  })
})

describe("trusted full-payment reconciliation", () => {
  it("confirms exactly once and permanently consumes capacity beyond its old expiry", async () => {
    const f = await payable(),
      a = await f.bound()
    expect((await observe(f, a, observation(a, "paid"))).status).toBe("paid")
    await observe(f, a, observation(a, "paid"))
    let result = await outcome(f)
    expect(result.purchases).toHaveLength(1)
    expect(result.holds[0].status).toBe("confirmed")
    expect(result.operations.every((o) => o.status === "completed")).toBe(true)
    clock(a.holdExpiresAt + 1)
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: a.holdId,
      expectedExpiresAt: a.holdExpiresAt,
    })
    result = await outcome(f)
    expect(occupiesCapacity(result.holds[0], a.holdExpiresAt + 1)).toBe(true)
    await expect(
      f
        .actor(DRIVER)
        .mutation(api.paidSeatOffers.withdraw, { offerId: f.offer.offerId, expectedRevision: 1 })
    ).rejects.toThrow(PAYMENT_ERROR_7)
  })
  it("does not replace open, processing or review attempts", async () => {
    const f = await payable(),
      a = await f.bound()
    await observe(f, a)
    expect(await f.prepare()).toBe(a._id)
    await observe(f, a, observation(a, "processing"))
    expect(await f.prepare()).toBe(a._id)
    await f.t.mutation(internal.paidSeatPayments.markReview, {
      attemptId: a._id,
      reason: "Unknown outcome",
    })
    expect(await f.prepare()).toBe(a._id)
    expect((await outcome(f)).attempts).toHaveLength(1)
  })
  it("allows a replacement only after expired Checkout and canceled intent are proved", async () => {
    const f = await payable(),
      a = await f.bound()
    await observe(f, a, observation(a, "expired"))
    const next = await f.prepare()
    expect(next).not.toBe(a._id)
    expect((await outcome(f)).attempts).toHaveLength(2)
    expect((await f.row(a._id)).status).toBe("expired")
  })
  it("keeps an expired session with a reusable intent in review instead of replacing it", async () => {
    const f = await payable(),
      a = await f.bound(),
      o = observation(a)
    o.sessionStatus = "expired"
    expect((await observe(f, a, o)).status).toBe("review")
    expect(await f.prepare()).toBe(a._id)
  })
  it("ignores stale provider observations using the transaction revision", async () => {
    const f = await payable(),
      a = await f.bound()
    const first = await f.t.mutation(internal.paidSeatPayments.beginObservation, {
      attemptId: a._id,
    })
    const second = await f.t.mutation(internal.paidSeatPayments.beginObservation, {
      attemptId: a._id,
    })
    const stale = await f.t.mutation(internal.paidSeatPayments.observe, {
      attemptId: a._id,
      revision: first.revision,
      observation: observation(a, "paid"),
      providerEligible: true,
    })
    expect(stale.applied).toBe(false)
    expect((await outcome(f)).purchases).toHaveLength(0)
    await f.t.mutation(internal.paidSeatPayments.observe, {
      attemptId: a._id,
      revision: second.revision,
      observation: observation(a),
      providerEligible: true,
    })
    expect((await f.row(a._id)).status).toBe("open")
  })
  it.each([
    [
      "session amount",
      (o: CheckoutObservation) => {
        o.amountCents++
      },
    ],
    [
      "currency",
      (o: CheckoutObservation) => {
        o.currency = "eur"
      },
    ],
    [
      "mode",
      (o: CheckoutObservation) => {
        o.livemode = true
      },
    ],
    [
      "metadata",
      (o: CheckoutObservation) => {
        o.metadata.offerVersionId = "another-version"
      },
    ],
    [
      "reference",
      (o: CheckoutObservation) => {
        o.clientReferenceId = "another-attempt"
      },
    ],
    [
      "session customer",
      (o: CheckoutObservation) => {
        o.customerId = "cus_other"
      },
    ],
    [
      "expiry",
      (o: CheckoutObservation) => {
        o.expiresAt++
      },
    ],
    [
      "destination",
      (o: CheckoutObservation) => {
        required(o.intent).destination = "acct_other"
      },
    ],
    [
      "intent amount",
      (o: CheckoutObservation) => {
        required(o.intent).amountCents++
      },
    ],
    [
      "intent metadata",
      (o: CheckoutObservation) => {
        required(o.intent).metadata.phase = "deposit"
      },
    ],
    [
      "fee",
      (o: CheckoutObservation) => {
        required(o.intent).applicationFeeCents++
      },
    ],
    [
      "manual capture",
      (o: CheckoutObservation) => {
        required(o.intent).captureMethod = "manual"
      },
    ],
    [
      "received amount",
      (o: CheckoutObservation) => {
        required(o.intent).receivedCents--
      },
    ],
    [
      "dispute",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).disputed = true
      },
    ],
    [
      "refunded",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).refundedCents = 1
      },
    ],
    [
      "capture amount",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).capturedCents--
      },
    ],
    [
      "charge mode",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).livemode = true
      },
    ],
    [
      "charge destination",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).destination = "acct_other"
      },
    ],
    [
      "charge fee",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).applicationFeeCents++
      },
    ],
    [
      "charge customer",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).customerId = "cus_other"
      },
    ],
    [
      "charge metadata",
      (o: CheckoutObservation) => {
        required(required(o.intent).charge).metadata.paymentAttemptId = "another-attempt"
      },
    ],
  ])("holds %s tampering for operator review", async (_label, mutate) => {
    const f = await payable(),
      a = await f.bound(),
      o = observation(a, "paid")
    mutate(o)
    expect((await observe(f, a, o)).status).toBe("review")
    const result = await outcome(f)
    expect(result.purchases).toHaveLength(0)
    expect(result.reviews).toHaveLength(1)
    expect(result.holds[0].status).toBe("review")
    expect(result.operations.every((op) => op.status === "active")).toBe(true)
  })
  it("requires the same session and intent once bound", async () => {
    const f = await payable(),
      a = await f.bound()
    await observe(f, a)
    const wrong = observation(a, "paid")
    wrong.sessionId = "cs_test_other"
    expect((await observe(f, a, wrong)).status).toBe("review")
    expect((await outcome(f)).purchases).toHaveLength(0)
  })
  it("does not reacquire expired capacity for a capture, even when payment was made earlier", async () => {
    const f = await payable(),
      a = await f.bound(),
      o = observation(a, "paid")
    clock(a.holdExpiresAt + 1)
    await f.t.mutation(internal.paidSeatInventory.expireHold, {
      holdId: a.holdId,
      expectedExpiresAt: a.holdExpiresAt,
    })
    expect((await observe(f, a, o)).status).toBe("review")
    const result = await outcome(f)
    expect(result.purchases).toHaveLength(0)
    expect(result.holds[0].status).toBe("expired")
  })
  it("routes late or stale-attempt captures into review without confirming the new attempt", async () => {
    const f = await payable(),
      a = await f.bound()
    await observe(f, a, observation(a, "expired"))
    const next = await f.prepare()
    const o = observation(a, "paid")
    expect((await observe(f, a, o)).status).toBe("review")
    expect((await f.row(next)).status).toBe("creating")
    expect((await outcome(f)).purchases).toHaveLength(0)
  })
  it.each([
    "signature",
    "authority",
    "payout hold",
    "revocation",
    "driver ban",
  ])("rechecks %s after capture", async (kind) => {
    const f = await payable(),
      a = await f.bound()
    if (kind === "signature") signature.enabled = false
    else
      await f.t.run(async ({ db }) => {
        if (kind === "authority") await db.patch(f.ids.teamId, { isActive: false })
        if (kind === "payout hold") await db.patch(f.ids.holdId, { held: true, state: "held" })
        if (kind === "revocation")
          await db.insert("stripeAccountRevocations", {
            stripeAccountId: ACCOUNT,
            applicationId: "ca_test",
            platformAccountId: "acct_platform",
            livemode: false,
            eventId: "evt_revoke",
            eventCreated: START,
            recordedAt: START,
          })
        if (kind === "driver ban") await db.patch(f.ids.users[DRIVER], { isBanned: true })
      })
    expect((await observe(f, a, observation(a, "paid"))).status).toBe("review")
    expect((await outcome(f)).purchases).toHaveLength(0)
  })
  it("keeps review sticky despite a later successful provider response", async () => {
    const f = await payable(),
      a = await f.bound()
    await f.t.mutation(internal.paidSeatPayments.markReview, {
      attemptId: a._id,
      reason: "Unknown outcome",
    })
    await observe(f, a, observation(a, "paid"))
    expect((await f.row(a._id)).status).toBe("review")
    expect((await outcome(f)).purchases).toHaveLength(0)
  })
  it("preserves purchase liability and blocks deletion and seller retirement", async () => {
    const f = await payable(),
      a = await f.bound()
    await observe(f, a, observation(a, "paid"))
    const reasons = await f.t.run((ctx) => additionalDeletionBlockers(ctx, DRIVER))
    expect(reasons.some((r) => r.includes("Full-payment"))).toBe(true)
    await expect(
      f.t.mutation(internal.seatAuthorization.retireSeller, {
        teamId: f.ids.teamId,
        operatorId: "operator",
        evidenceRef: "test",
        settlementEvidenceRef: "test",
      })
    ).rejects.toThrow()
  })
})

it("keeps the last seat sold so a competing driver remains waitlisted", async () => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a, observation(a, "paid"))
  const next = await issue(f, f.l, "ren84_second_driver")
  const inventory = await approve(f, next)
  expect(inventory.status).toBe("waitlisted")
  expect(inventory.holdsInventory).toBe(false)
  expect((await outcome(f)).purchases).toHaveLength(1)
})
it("retains confirmed payment evidence and creates a refund review on team event cancellation", async () => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a, observation(a, "paid"))
  await f.actor(SELLER).mutation(api.seatRefunds.cancelTeamEvent, {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    reason: "Synthetic event cancellation",
  })
  const result = await outcome(f)
  expect(result.purchases).toHaveLength(1)
  expect(result.purchases[0].status).toBe("review")
  expect(result.reviews).toHaveLength(1)
  expect(result.reviews[0]).toMatchObject({
    status: "held",
    paymentIntentId: "pi_ren84Local",
    amountCents: 10330,
  })
  expect(result.holds[0].status).toBe("review")
  expect(result.attempts[0].status).toBe("review")
  expect(result.operations.some((op) => op.status === "active")).toBe(true)
  const offer = await f.actor(SELLER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
  if (!offer) throw new Error("Offer missing")
  expect(offer.canWithdraw).toBe(false)
  expect(offer.canApproveInventory).toBe(false)
  expect(offer.canPay).toBe(false)
})

it.each([DRIVER, SELLER])("returns only the public payment quote to %s", async (subject) => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a)
  const status = await f
    .actor(subject)
    .query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  expect(Object.keys(status.quote ?? {}).sort()).toEqual([
    "cardFeeCents",
    "priceCents",
    "totalCents",
  ])
  expect(status.quote).toEqual({ priceCents: 10000, cardFeeCents: 330, totalCents: 10330 })
  const serialized = JSON.stringify(status)
  for (const privateValue of [
    ACCOUNT,
    "synthetic-local-agreement",
    "synthetic-local-evidence-v1",
    "pi_ren84Local",
    "cus_ren84Local",
    "sellerNetCents",
    "platformFeeCents",
    "destination",
    "agreementRef",
  ])
    expect(serialized.includes(privateValue)).toBe(false)
})
it.each([
  DRIVER,
  SELLER,
  MANAGER,
  MEMBER,
  OTHER,
])("denies operator payment reviews to %s", async (subject) => {
  const f = await payable(),
    a = await f.bound()
  await f.t.mutation(internal.paidSeatPayments.markReview, {
    attemptId: a._id,
    reason: "Uncertain captured outcome",
  })
  await expect(f.actor(subject).query(api.paidSeatPayments.reviewQueue, {})).rejects.toThrow()
})

it("holds a capture when fresh provider eligibility fails before confirmation", async () => {
  const f = await payable(),
    a = await f.bound()
  const begin = await f.t.mutation(internal.paidSeatPayments.beginObservation, { attemptId: a._id })
  await f.t.mutation(internal.paidSeatPayments.observe, {
    attemptId: a._id,
    revision: begin.revision,
    observation: observation(a, "paid"),
    providerEligible: false,
  })
  const result = await outcome(f)
  expect(result.purchases).toHaveLength(0)
  expect(result.reviews).toHaveLength(1)
  expect((await f.row(a._id)).status).toBe("review")
})
it("does not cancel an already valid confirmed purchase when provider eligibility later changes", async () => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a, observation(a, "paid"))
  const begin = await f.t.mutation(internal.paidSeatPayments.beginObservation, { attemptId: a._id })
  await f.t.mutation(internal.paidSeatPayments.observe, {
    attemptId: a._id,
    revision: begin.revision,
    observation: observation(a, "paid"),
    providerEligible: false,
  })
  const result = await outcome(f)
  expect(result.purchases).toHaveLength(1)
  expect(result.purchases[0].status).toBe("confirmed")
  expect(result.holds[0].status).toBe("confirmed")
  expect((await f.row(a._id)).status).toBe("paid")
})

it("denies private attempt status to unrelated and anonymous callers", async () => {
  const f = await payable()
  await f.bound()
  await expect(
    f.actor(OTHER).query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  ).rejects.toThrow()
  await expect(
    f.t.query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  ).rejects.toThrow(PAYMENT_ERROR_1)
})
it("lets a platform operator read the held review without releasing it", async () => {
  const f = await payable(),
    a = await f.bound()
  await f.t.mutation(internal.paidSeatPayments.markReview, {
    attemptId: a._id,
    reason: "Unknown captured outcome",
  })
  const rows = await f.t
    .withIdentity({ subject: OTHER, metadata: { role: "admin" } })
    .query(api.paidSeatPayments.reviewQueue, {})
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    attemptId: a._id,
    status: "held",
    reason: "Unknown captured outcome",
  })
  expect((await f.row(a._id)).status).toBe("review")
  expect((await outcome(f)).operations.every((o) => o.status === "active")).toBe(true)
})

it("ignores a stale sweep after a newer observation or valid purchase confirmation", async () => {
  const f = await payable(),
    a = await f.bound()
  const newer = await f.t.mutation(internal.paidSeatPayments.beginObservation, { attemptId: a._id })
  // The sweep saw creating/version 0. A provider reconciliation has since begun,
  // even though the attempt's status is still creating.
  await f.t.mutation(internal.paidSeatPayments.markReview, {
    attemptId: a._id,
    reason: "Stale creation sweep",
    expectedStatus: "creating",
    expectedObservationVersion: a.observationVersion,
  })
  expect((await f.row(a._id)).status).toBe("creating")
  expect((await outcome(f)).reviews).toHaveLength(0)
  await f.t.mutation(internal.paidSeatPayments.observe, {
    attemptId: a._id,
    revision: newer.revision,
    observation: observation(a, "paid"),
    providerEligible: true,
  })
  const paid = await f.row(a._id)
  // Isolate the status guard: the revision matches but a purchase is now paid.
  await f.t.mutation(internal.paidSeatPayments.markReview, {
    attemptId: a._id,
    reason: "Stale creating snapshot after successful confirmation",
    expectedStatus: "creating",
    expectedObservationVersion: paid.observationVersion,
  })
  const result = await outcome(f)
  expect((await f.row(a._id)).status).toBe("paid")
  expect(result.reviews).toHaveLength(0)
  expect(result.purchases).toHaveLength(1)
  expect(result.purchases[0].status).toBe("confirmed")
  expect(result.holds[0].status).toBe("confirmed")
  expect(result.operations.every((op) => op.status === "completed")).toBe(true)
})
it("records a sweep review only when its status and observation snapshot still match", async () => {
  const f = await payable(),
    a = await f.bound()
  await f.t.mutation(internal.paidSeatPayments.markReview, {
    attemptId: a._id,
    reason: "Unresolved creation at the current snapshot",
    expectedStatus: "creating",
    expectedObservationVersion: a.observationVersion,
  })
  expect((await f.row(a._id)).status).toBe("review")
  expect((await outcome(f)).reviews).toHaveLength(1)
})
it("removes withdrawal and approval capabilities from a confirmed driver or seller offer", async () => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a, observation(a, "paid"))
  for (const subject of [DRIVER, SELLER]) {
    const offer = await f.actor(subject).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
    if (!offer) throw new Error("Offer missing")
    expect(offer.inventory.status).toBe("confirmed")
    expect(offer.canWithdraw).toBe(false)
    expect(offer.canApproveInventory).toBe(false)
    expect(offer.canPay).toBe(false)
  }
})

it.each([
  "disputed",
  "refunded",
] as const)("keeps confirmed capacity in sticky review after a post-payment %s observation", async (reason) => {
  const f = await payable(),
    a = await f.bound()
  await observe(f, a, observation(a, "paid"))
  const changed = observation(a, "paid")
  const charge = required(required(changed.intent).charge)
  if (reason === "disputed") charge.disputed = true
  else charge.refundedCents = 1
  await observe(f, await f.row(a._id), changed)
  const result = await outcome(f)
  expect(result.attempts[0].status).toBe("review")
  expect(result.holds[0].status).toBe("review")
  expect(result.purchases[0].status).toBe("review")
  expect(occupiesCapacity(result.holds[0], Date.now())).toBe(true)
  expect(result.operations.some((op) => op.status === "active")).toBe(true)
  const status = await f
    .actor(DRIVER)
    .query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  expect(status.status).toBe("review")
  expect(status.canStart).toBe(false)
  expect(status.canRecover).toBe(false)
  const workspace = await f.actor(DRIVER).query(api.seatWorkspace.driver, {})
  expect(workspace.offers[0].inventory.status).toBe("review")
  expect(workspace.offers[0].inventory.holdsInventory).toBe(true)
  expect(workspace.offers[0].canPay).toBe(false)
  const offer = await f.actor(SELLER).query(api.paidSeatOffers.get, { offerId: f.offer.offerId })
  if (!offer) throw new Error("Offer missing")
  expect(offer.canWithdraw).toBe(false)
  expect(offer.canApproveInventory).toBe(false)
  expect(offer.canPay).toBe(false)
  const next = await issue(f, f.l, "ren84_next_review_driver")
  expect((await approve(f, next)).status).toBe("waitlisted")
})

it("preserves a frozen seller's payment history after association retirement while denying a removed delegate", async () => {
  const f = await payable(),
    a = await f.bound()
  await f.grant()
  await observe(f, a, observation(a, "paid"))
  expect(
    (await f.actor(MANAGER).query(api.paidSeatPayments.status, { offerId: f.offer.offerId })).status
  ).toBe("paid")
  // Simulate provider/association changes after this purchase; existing liabilities remain.
  await f.t.run(async ({ db }) => {
    const association = await db
      .query("seatFinancialAssociations")
      .withIndex("by_team", (q) => q.eq("teamId", f.ids.teamId))
      .unique()
    if (!association) throw new Error("Association missing")
    await db.patch(association._id, { retiredAt: Date.now() })
    for (const subject of [SELLER, MANAGER]) {
      const member = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) => q.eq("organizationId", ORG).eq("userId", subject))
        .unique()
      if (!member) throw new Error("Membership missing")
      await db.patch(member._id, { active: false })
    }
  })
  const status = await f
    .actor(SELLER)
    .query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  expect(status.status).toBe("paid")
  expect(status.canStart).toBe(false)
  expect(status.canRecover).toBe(false)
  expect(
    (await f.actor(DRIVER).query(api.paidSeatPayments.status, { offerId: f.offer.offerId })).status
  ).toBe("paid")
  await expect(
    f.actor(MANAGER).query(api.paidSeatPayments.status, { offerId: f.offer.offerId })
  ).rejects.toThrow()
})
