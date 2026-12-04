// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))

vi.mock("./rateLimiter", () => ({
  rateLimiter: { limit: async () => ({ ok: true, retryAfter: 0 }) },
}))

const modules = (
  import.meta as unknown as {
    glob: (g: string) => Record<string, () => Promise<unknown>>
  }
).glob("./**/*.ts")

import { SEAT_REQUEST_INTRO } from "./seatHelpers"

const finishTests: Array<() => Promise<unknown[]>> = []
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  try {
    for (const finish of finishTests) {
      const unfinished = await finish()
      if (unfinished.length)
        throw new Error(`Scheduled callbacks did not succeed: ${JSON.stringify(unfinished)}`)
    }
  } finally {
    finishTests.length = 0
    vi.useRealTimers()
  }
})

function createTest() {
  const t = convexTest(schema, modules)
  finishTests.push(async () => {
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
    return jobs.filter((job) => job.state.kind !== "success" && job.state.kind !== "canceled")
  })
  return t
}

const OWNER = "team_owner_1"
const DRIVER_A = "driver_a"
const DRIVER_B = "driver_b"
const DRIVER_C = "driver_c"
const STRANGER = "stranger_1"
const ADMIN = "admin_1"

const REQUEST_FIELDS = {
  availableStartDate: "2031-03-14",
  availableEndDate: "2031-03-16",
  driverExperience: "intermediate" as const,
  budgetBand: "$10k–$20k",
  seriesClass: "GT4",
  whyBuying: "Looking for a Sebring co-drive",
}

function requestArgs(
  offeringId: Id<"seatOfferings">,
  extra: Partial<typeof REQUEST_FIELDS> & { note?: string } = {}
) {
  return { offeringId, ...REQUEST_FIELDS, ...extra }
}

function adminIdentity() {
  return { subject: ADMIN, publicMetadata: { role: "admin" }, orgRole: "admin" }
}

function seedUser(
  t: ReturnType<typeof createTest>,
  externalId: string,
  name: string,
  contact?: { email?: string; phone?: string }
) {
  return t.run(async (ctx) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
      .unique()
    const data = { name, email: contact?.email, phone: contact?.phone }
    if (existing) {
      await ctx.db.patch(existing._id, data)
      return existing._id
    }
    return ctx.db.insert("users", { externalId, ...data })
  })
}

async function seedTeam(t: ReturnType<typeof createTest>, ownerId = OWNER) {
  const teamId = await t.run(async (ctx) => {
    for (const externalId of [DRIVER_A, DRIVER_B, DRIVER_C, STRANGER, ADMIN]) {
      const existing = await ctx.db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
        .unique()
      if (!existing) await ctx.db.insert("users", { externalId, name: externalId })
    }
    let owner = await ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", ownerId))
      .unique()
    if (!owner) {
      const id = await ctx.db.insert("users", {
        externalId: ownerId,
        name: "Host",
        stripeAccountId: "acct_seatfixture",
      })
      owner = (await ctx.db.get(id))!
    }
    if (!owner.stripeAccountId)
      await ctx.db.patch(owner._id, { stripeAccountId: "acct_seatfixture" })
    return ctx.db.insert("teams", {
      ownerId,
      name: "Gridlock Racing",
      description: "Endurance team",
      location: "Austin, TX",
      specialties: ["Endurance"],
      availableSeats: 4,
      requirements: [],
      contactInfo: { phone: "555-0199", email: "team@secret.example" },
      isActive: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  const owner = await t.run((ctx) =>
    ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", ownerId))
      .unique()
  )
  await t.mutation(internal.seatAuthorization.bootstrapSeller, {
    teamId,
    sellerId: ownerId,
    stripeAccountId: owner!.stripeAccountId!,
    operatorId: "fixture_operator",
    evidenceRef: "Synthetic unit fixture ownership",
    consentRef: "Synthetic unit fixture consent",
    legalSellerName: "Fixture Seller",
    verifiedStripeOwnerId: ownerId,
  })
  return teamId
}

async function seedCatalog(t: ReturnType<typeof createTest>, teamId: Id<"teams">) {
  const asOwner = t.withIdentity({ subject: OWNER })
  const seriesId = await asOwner.mutation(api.raceSeries.create, {
    name: "World Racing League",
    teamId,
  })
  const eventId = await asOwner.mutation(api.raceEvents.create, {
    seriesId,
    teamId,
    name: "Sebring 12 Hours",
    startDate: "2031-03-14",
    endDate: "2031-03-16",
    trackName: "Sebring International Raceway",
    trackLocation: "Sebring, FL",
  })
  return { seriesId, eventId }
}

async function seedOffering(
  t: ReturnType<typeof createTest>,
  teamId: Id<"teams">,
  eventId: Id<"raceEvents">,
  spotCount = 1
) {
  const asOwner = t.withIdentity({ subject: OWNER })
  const created = await asOwner.mutation(api.teamCars.createWithOffering, {
    teamId,
    raceEventId: eventId,
    make: "Porsche",
    model: "911 GT3 Cup",
    year: 2022,
    carNumber: "17",
    carClass: "GT4",
    offering: {
      title: "Amateur endurance seat",
      spotCount,
      priceCents: 1500000,
      depositCents: 500000,
      experienceLevel: "intermediate",
    },
  })
  return created
}

describe("race series and events", () => {
  it("guards optional team-car years while preserving unchanged legacy values", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const owner = t.withIdentity({ subject: OWNER })
    const args = { teamId, raceEventId: eventId, make: "Porsche", model: "911" }
    await expect(owner.mutation(api.teamCars.create, { ...args, year: 206 })).rejects.toThrow(
      "four-digit vehicle year"
    )
    await expect(
      owner.mutation(api.teamCars.createWithOffering, {
        ...args,
        year: 2026.5,
        offering: { title: "Synthetic", spotCount: 1, priceCents: 10000, depositCents: 1000 },
      })
    ).rejects.toThrow("four-digit vehicle year")
    const noYear = await owner.mutation(api.teamCars.create, args)
    expect((await t.run(({ db }) => db.get(noYear)))?.year).toBeUndefined()
    await t.run(({ db }) => db.patch(noYear, { year: 206 }))
    await owner.mutation(api.teamCars.update, {
      teamCarId: noYear,
      description: "Unrelated edit",
      year: 206,
    })
    expect((await t.run(({ db }) => db.get(noYear)))?.year).toBe(206)
    await expect(
      owner.mutation(api.teamCars.update, { teamCarId: noYear, year: 207 })
    ).rejects.toThrow("four-digit vehicle year")
    await owner.mutation(api.teamCars.update, { teamCarId: noYear, year: 2026 })
    expect((await t.run(({ db }) => db.get(noYear)))?.year).toBe(2026)
  })
  it("preserves imported race events without treating them as seat inventory", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const legacyId = await t.run(({ db }) =>
      db.insert("raceEvents", {
        name: "Imported result",
        startDate: "2031-03-14",
        source: "race_monitor",
        isVerified: true,
        raceMonitorEventId: "legacy-1",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    expect((await t.run(({ db }) => db.get(legacyId)))?.name).toBe("Imported result")
    expect(await t.query(api.raceEvents.getById, { eventId: legacyId })).toBeNull()
    const asAdmin = t.withIdentity(adminIdentity())
    const listed = await asAdmin.query(api.raceEvents.listForAdmin, {})
    expect(listed.map((event) => event._id)).toEqual([eventId])
    await expect(
      asAdmin.mutation(api.raceEvents.update, { eventId: legacyId, name: "Changed" })
    ).rejects.toThrow("Race event not found")
    await expect(seedOffering(t, teamId, legacyId)).rejects.toThrow("Race event not found")
    expect((await t.run(({ db }) => db.get(legacyId)))?.name).toBe("Imported result")
  })

  it("blocks payout replacement after seat checkout without losing invoice history checks", async () => {
    const t = createTest()
    await seedUser(t, OWNER, "Host")
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId)
    const { bookingId } = await t
      .withIdentity({ subject: DRIVER_A })
      .mutation(api.seatBookings.request, requestArgs(offeringId))
    const hasHistory = () =>
      t.query(internal.users.hasPayoutHistoryForOnboarding, { userId: OWNER })
    expect(await hasHistory()).toBe(false)
    await t.run(async ({ db }) => {
      const user = await db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", OWNER))
        .unique()
      if (!user) throw new Error("Missing test host")
      await db.patch(user._id, { stripeAccountId: "acct_old" })
      await db.patch(bookingId, { stripeDepositCheckoutSessionId: "cs_seat" })
    })
    expect(await hasHistory()).toBe(true)
    await expect(
      t.mutation(internal.users.setStripeAccountId, {
        userId: OWNER,
        stripeAccountId: "acct_new",
        replaceUnusedAccount: "acct_old",
      })
    ).rejects.toThrow("requires verification")
    expect(await t.query(internal.users.hasPayoutHistoryForOnboarding, { userId: DRIVER_A })).toBe(
      false
    )
  })

  it("lets a team create a series and event, and lists upcoming events", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { seriesId, eventId } = await seedCatalog(t, teamId)

    const series = await t.query(api.raceSeries.getById, { seriesId })
    expect(series?.name).toBe("World Racing League")
    expect(series?.createdByTeamId).toBe(teamId)

    const event = await t.query(api.raceEvents.getById, { eventId })
    expect(event?.name).toBe("Sebring 12 Hours")
    expect(event?.series?._id).toBe(seriesId)

    const upcoming = await t.query(api.raceEvents.listUpcoming, { fromDate: "2031-01-01" })
    expect(upcoming.some((e) => e._id === eventId)).toBe(true)
  })

  it("lets an admin create a catalog series without a team", async () => {
    const t = createTest()
    const asAdmin = t.withIdentity(adminIdentity())
    const seriesId = await asAdmin.mutation(api.raceSeries.create, {
      name: "IMSA WeatherTech",
    })
    const series = await t.query(api.raceSeries.getById, { seriesId })
    expect(series?.name).toBe("IMSA WeatherTech")
    expect(series?.createdByTeamId).toBeUndefined()
  })

  it("forbids a non-member from creating a series for a team", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const asStranger = t.withIdentity({ subject: STRANGER })
    await expect(
      asStranger.mutation(api.raceSeries.create, { name: "Hijack Series", teamId })
    ).rejects.toThrow()
  })
})

describe("team cars and seat offerings", () => {
  it("creates a team car with an offering and reports remaining spots server-side", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 2)

    const availability = await t.query(api.seatOfferings.getAvailability, { offeringId })
    expect(availability).toEqual({
      spotCount: 2,
      held: 0,
      waitlisted: 0,
      remaining: 2,
    })
  })

  it("rejects reducing spot count below currently held seats", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 2)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const asB = t.withIdentity({ subject: DRIVER_B })
    await asA.mutation(api.seatBookings.request, requestArgs(offeringId))
    await asB.mutation(api.seatBookings.request, requestArgs(offeringId))

    const asOwner = t.withIdentity({ subject: OWNER })
    await expect(
      asOwner.mutation(api.seatOfferings.update, { offeringId, spotCount: 1 })
    ).rejects.toThrow("CONFLICT")
  })

  it("only exposes active upcoming seats publicly while owners can manage inactive listings", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId)
    const asOwner = t.withIdentity({ subject: OWNER })

    await asOwner.mutation(api.seatOfferings.update, { offeringId, isActive: false })

    expect(await t.query(api.seatOfferings.listByTeam, { teamId })).toEqual([])
    const ownerListings = await asOwner.query(api.seatOfferings.listByTeam, {
      teamId,
      includeInactive: true,
    })
    expect(ownerListings).toHaveLength(1)
    expect(ownerListings[0]?.isActive).toBe(false)

    const asStranger = t.withIdentity({ subject: STRANGER })
    await expect(
      asStranger.query(api.seatOfferings.listByTeam, { teamId, includeInactive: true })
    ).rejects.toThrow("FORBIDDEN")
  })
})

describe("seat bookings — request / waitlist / approve", () => {
  it("creates a pending booking and waitlists overflow without double-booking", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const first = await asA.mutation(
      api.seatBookings.request,
      requestArgs(offeringId, { note: "I have a NASA TT4 license" })
    )
    expect(first.status).toBe("pending")
    expect(first.conversationId).toBeTruthy()

    const asB = t.withIdentity({ subject: DRIVER_B })
    const second = await asB.mutation(api.seatBookings.request, requestArgs(offeringId))
    expect(second.status).toBe("waitlisted")
    expect(second.conversationId).toBeTruthy()

    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const availability = await t.query(api.seatOfferings.getAvailability, { offeringId })
    expect(availability?.held).toBe(1)
    expect(availability?.waitlisted).toBe(1)
    expect(availability?.remaining).toBe(0)

    const asOwner = t.withIdentity({ subject: OWNER })
    await expect(
      asOwner.mutation(api.seatBookings.approve, { bookingId: second.bookingId })
    ).rejects.toThrow()
  })

  it("rejects booking a seat on your own team car", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asOwner = t.withIdentity({ subject: OWNER })
    await expect(
      asOwner.mutation(api.seatBookings.request, requestArgs(offeringId))
    ).rejects.toThrow()
  })

  it("rejects a duplicate open request from the same driver", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 2)

    const asA = t.withIdentity({ subject: DRIVER_A })
    await asA.mutation(api.seatBookings.request, requestArgs(offeringId))
    await expect(asA.mutation(api.seatBookings.request, requestArgs(offeringId))).rejects.toThrow()
  })

  it("requires team approval before a deposit can confirm the seat", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const { bookingId } = await asA.mutation(api.seatBookings.request, requestArgs(offeringId))

    await expect(
      t.mutation(internal.seatPayments.handleDepositSuccess, {
        bookingId,
        stripePaymentIntentId: "pi_before_approval",
      })
    ).rejects.toThrow("INVALID_STATUS")

    const asOwner = t.withIdentity({ subject: OWNER })
    await asOwner.mutation(api.seatBookings.approve, { bookingId })
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const approved = await t.run((ctx) => ctx.db.get(bookingId))
    expect(approved?.status).toBe("approved")

    await t.mutation(internal.seatPayments.handleDepositSuccess, {
      bookingId,
      stripePaymentIntentId: "pi_deposit",
    })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const deposited = await t.run((ctx) => ctx.db.get(bookingId))
    expect(deposited?.status).toBe("deposit_paid")
    expect(deposited?.depositPaymentStatus).toBe("paid")

    await t.mutation(internal.seatPayments.handleBalanceSuccess, {
      bookingId,
      stripePaymentIntentId: "pi_balance",
    })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const confirmed = await t.run((ctx) => ctx.db.get(bookingId))
    expect(confirmed?.status).toBe("confirmed")
  })

  it("promotes the oldest waitlisted driver to pending when a held spot is released", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const first = await asA.mutation(api.seatBookings.request, requestArgs(offeringId))
    const asB = t.withIdentity({ subject: DRIVER_B })
    const second = await asB.mutation(api.seatBookings.request, requestArgs(offeringId))
    const asC = t.withIdentity({ subject: DRIVER_C })
    const third = await asC.mutation(api.seatBookings.request, requestArgs(offeringId))

    expect(second.status).toBe("waitlisted")
    expect(third.status).toBe("waitlisted")

    const asOwner = t.withIdentity({ subject: OWNER })
    await asOwner.mutation(api.seatBookings.decline, { bookingId: first.bookingId })
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const promoted = await t.run((ctx) => ctx.db.get(second.bookingId))
    const stillWaitlisted = await t.run((ctx) => ctx.db.get(third.bookingId))
    expect(promoted?.status).toBe("pending")
    expect(stillWaitlisted?.status).toBe("waitlisted")

    await asOwner.mutation(api.seatBookings.approve, { bookingId: second.bookingId })
    const approved = await t.run((ctx) => ctx.db.get(second.bookingId))
    expect(approved?.status).toBe("approved")

    const availability = await t.query(api.seatOfferings.getAvailability, { offeringId })
    expect(availability?.held).toBe(1)
    expect(availability?.remaining).toBe(0)
  })

  it("forbids a non-team member from approving", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const { bookingId } = await asA.mutation(api.seatBookings.request, requestArgs(offeringId))

    await expect(asA.mutation(api.seatBookings.approve, { bookingId })).rejects.toThrow()
  })

  it("confirms immediately when deposit covers the full price", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const asOwner = t.withIdentity({ subject: OWNER })
    const { offeringId } = await asOwner.mutation(api.teamCars.createWithOffering, {
      teamId,
      raceEventId: eventId,
      make: "Ligier",
      model: "JS P320",
      offering: {
        title: "Pro seat",
        spotCount: 1,
        priceCents: 800000,
        depositCents: 800000,
      },
    })

    const asA = t.withIdentity({ subject: DRIVER_A })
    const { bookingId } = await asA.mutation(api.seatBookings.request, requestArgs(offeringId))
    await asOwner.mutation(api.seatBookings.approve, { bookingId })
    await t.mutation(internal.seatPayments.handleDepositSuccess, {
      bookingId,
      stripePaymentIntentId: "pi_full_deposit",
    })
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const booking = await t.run((ctx) => ctx.db.get(bookingId))
    expect(booking?.status).toBe("confirmed")
    expect(booking?.balancePaymentStatus).toBe("paid")
  })

  it("expires unpaid approved bookings and frees the spot for the waitlist", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const first = await asA.mutation(api.seatBookings.request, requestArgs(offeringId))
    const asB = t.withIdentity({ subject: DRIVER_B })
    const second = await asB.mutation(api.seatBookings.request, requestArgs(offeringId))

    const asOwner = t.withIdentity({ subject: OWNER })
    await asOwner.mutation(api.seatBookings.approve, { bookingId: first.bookingId })

    const twoDaysAgo = Date.now() - 49 * 60 * 60 * 1000
    await t.run(async (ctx) => {
      await ctx.db.patch(first.bookingId, { approvedAt: twoDaysAgo })
    })

    await t.mutation(internal.seatBookings.expireApprovedUnpaidBookings, {})
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const expired = await t.run((ctx) => ctx.db.get(first.bookingId))
    const promoted = await t.run((ctx) => ctx.db.get(second.bookingId))
    expect(expired?.status).toBe("expired")
    expect(promoted?.status).toBe("pending")
  })

  it("opens an in-app seat conversation immediately and keeps contact off public listings", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    await seedUser(t, OWNER, "Alex Host", {
      email: "alex@secret.example",
      phone: "555-0100",
    })
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)

    const asA = t.withIdentity({ subject: DRIVER_A })
    const { bookingId, conversationId, status } = await asA.mutation(
      api.seatBookings.request,
      requestArgs(offeringId, { note: "Need a co-driver for Sebring" })
    )
    expect(status).toBe("pending")
    expect(conversationId).toBeTruthy()

    const conversation = await t.run(async (ctx) => ctx.db.get(conversationId))
    expect(conversation?.conversationType).toBe("seat")
    expect(conversation?.seatBookingId).toBe(bookingId)
    expect(conversation?.isActive).toBe(true)
    expect(conversation?.renterId).toBe(DRIVER_A)
    expect(conversation?.ownerId).toBe(OWNER)
    expect(conversation?.lastMessageText).toContain(SEAT_REQUEST_INTRO)
    expect(conversation?.lastMessageText).toContain("GT4")
    expect(conversation?.lastMessageText).toContain("Need a co-driver for Sebring")

    const messages = await t.run(async (ctx) => ctx.db.query("messages").collect())
    expect(messages).toHaveLength(1)
    expect(messages[0]?.conversationId).toBe(conversationId)

    const booking = await asA.query(api.seatBookings.getById, { bookingId })
    expect(booking).toBeTruthy()
    expect((booking as { conversationId?: string } | null)?.conversationId).toBe(conversationId)
    expect((booking as { hostUserId?: string } | null)?.hostUserId).toBeUndefined()
    expect(
      (booking as { host?: { name?: string; email?: string; phone?: string } } | null)?.host?.name
    ).toBe("Alex Host")
    expect((booking as { host?: { email?: string } } | null)?.host?.email).toBeUndefined()
    expect((booking as { host?: { phone?: string } } | null)?.host?.phone).toBeUndefined()
    expect((booking as { team?: { name?: string } } | null)?.team?.name).toBe("Gridlock Racing")
    expect(
      (booking as { team?: { contactInfo?: unknown } } | null)?.team?.contactInfo
    ).toBeUndefined()

    const thread = await asA.query(api.conversations.getById, {
      conversationId,
      userId: DRIVER_A,
    })
    expect(thread.seatBooking?._id).toBe(String(bookingId))
    expect(thread.team?.name).toBe("Gridlock Racing")
    expect(
      (thread.team as { contactInfo?: unknown } | null | undefined)?.contactInfo
    ).toBeUndefined()
    expect((thread.owner as { email?: string } | null | undefined)?.email).toBeUndefined()
    expect((thread.owner as { phone?: string } | null | undefined)?.phone).toBeUndefined()
    expect((thread.owner as { name?: string } | null | undefined)?.name).toBe("Alex Host")

    const offering = await t.query(api.seatOfferings.getById, { offeringId })
    expect((offering as { hostUserId?: string } | null)?.hostUserId).toBeUndefined()
    expect((offering as { host?: unknown } | null)?.host).toBeUndefined()
    expect(
      (offering as { team?: { contactInfo?: unknown; ownerId?: string } } | null)?.team?.contactInfo
    ).toBeUndefined()
    expect((offering as { team?: { ownerId?: string } } | null)?.team?.ownerId).toBeUndefined()
    expect((offering as { team?: { name?: string } } | null)?.team?.name).toBe("Gridlock Racing")
  })

  it("requires structured request fields and dates that overlap the event", async () => {
    const t = createTest()
    const teamId = await seedTeam(t)
    const { eventId } = await seedCatalog(t, teamId)
    const { offeringId } = await seedOffering(t, teamId, eventId, 1)
    const asA = t.withIdentity({ subject: DRIVER_A })

    await expect(
      asA.mutation(api.seatBookings.request, requestArgs(offeringId, { whyBuying: "   " }))
    ).rejects.toThrow("INVALID_INPUT")

    await expect(
      asA.mutation(api.seatBookings.request, requestArgs(offeringId, { budgetBand: "   " }))
    ).rejects.toThrow("INVALID_INPUT")

    await expect(
      asA.mutation(api.seatBookings.request, requestArgs(offeringId, { seriesClass: "   " }))
    ).rejects.toThrow("INVALID_INPUT")

    await expect(
      asA.mutation(
        api.seatBookings.request,
        requestArgs(offeringId, {
          availableStartDate: "2030-01-01",
          availableEndDate: "2030-01-02",
        })
      )
    ).rejects.toThrow("INVALID_DATE_RANGE")
  })
})
