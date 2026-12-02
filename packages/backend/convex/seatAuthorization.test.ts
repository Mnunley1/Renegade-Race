// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { additionalDeletionBlockers } from "./accountDeletionChecks"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))

const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")

const ORG = "org_ren80_synthetic"
const SELLER = "ren80_seller"
const MANAGER = "ren80_manager"
const SIGNER = "ren80_signer"
const COMBINED = "ren80_combined"
const MEMBER = "ren80_member"
const ORG_ADMIN = "ren80_org_admin"
const ROSTER_MANAGER = "ren80_roster_manager"
const DRIVER = "ren80_driver"
const OTHER = "ren80_other"
const ACCOUNT = "acct_ren80Synthetic"
const tInstances: ReturnType<typeof convexTest>[] = []

function required<T>(value: T | null): T {
  if (value === null) throw new Error("Missing synthetic test fixture")
  return value
}

beforeEach(() => {
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
  vi.useFakeTimers()
})
afterEach(async () => {
  try {
    for (const t of tInstances) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    tInstances.length = 0
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})

async function fixture(linked = true) {
  const t = convexTest(schema, modules)
  tInstances.push(t)
  const ids = await t.run(async ({ db }) => {
    for (const externalId of [
      SELLER,
      MANAGER,
      SIGNER,
      COMBINED,
      MEMBER,
      ORG_ADMIN,
      ROSTER_MANAGER,
      DRIVER,
      OTHER,
    ]) {
      await db.insert("users", {
        externalId,
        name: externalId,
        ...(externalId === SELLER
          ? { stripeAccountId: ACCOUNT, stripeAccountStatus: "enabled" as const }
          : {}),
      })
      if (externalId !== DRIVER && externalId !== OTHER) {
        await db.insert("teamOrganizationMembers", {
          organizationId: ORG,
          userId: externalId,
          membershipId: `membership_${externalId}`,
          role: externalId === ORG_ADMIN ? "org:admin" : "org:member",
          active: true,
          providerUpdatedAt: 1,
        })
      }
    }
    await db.insert("teamOrganizations", {
      organizationId: ORG,
      deleted: false,
      providerUpdatedAt: 1,
    })
    const teamId = await db.insert("teams", {
      ownerId: SELLER,
      ...(linked ? { clerkOrganizationId: ORG } : {}),
      name: "REN-80 synthetic team",
      description: "Test fixture only",
      location: "Test track",
      specialties: [],
      availableSeats: 2,
      requirements: [],
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert("teamMembers", {
      teamId,
      userId: ROSTER_MANAGER,
      role: "manager",
      status: "active",
      joinedAt: 1,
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
      name: "Synthetic race",
      startDate: "2099-06-01",
      endDate: "2099-06-02",
      trackName: "Synthetic track",
      createdByTeamId: teamId,
      createdByUserId: SELLER,
      isActive: true,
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
    const offeringId = await db.insert("seatOfferings", {
      teamId,
      teamCarId: carId,
      raceEventId: eventId,
      hostUserId: SELLER,
      title: "Synthetic seat",
      spotCount: 2,
      priceCents: 100000,
      depositCents: 50000,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const bookingId = await db.insert("seatBookings", {
      teamId,
      teamCarId: carId,
      raceEventId: eventId,
      seatOfferingId: offeringId,
      hostUserId: SELLER,
      driverId: DRIVER,
      status: "pending",
      priceCents: 100000,
      depositCents: 50000,
      balanceCents: 50000,
      platformFeePercentage: 5,
      availableStartDate: "2099-06-01",
      availableEndDate: "2099-06-02",
      driverExperience: "advanced",
      budgetBand: "Synthetic",
      seriesClass: "Test",
      whyBuying: "Synthetic authorization evidence",
      createdAt: 1,
      updatedAt: 1,
    })
    return { teamId, eventId, carId, offeringId, bookingId }
  })
  const actor = (subject: string, org = linked ? ORG : undefined) =>
    t.withIdentity({ subject, ...(org ? { org_id: org } : {}) })
  const bootstrap = (extra = {}) =>
    t.mutation(internal.seatAuthorization.bootstrapSeller, {
      teamId: ids.teamId,
      sellerId: SELLER,
      stripeAccountId: ACCOUNT,
      operatorId: "ren80_test_operator",
      evidenceRef: "synthetic:ownership-evidence",
      consentRef: "synthetic:seller-consent",
      legalSellerName: "REN-80 Synthetic Seller",
      verifiedStripeOwnerId: SELLER,
      ...extra,
    })
  const grant = (userId: string, manage: boolean, sign: boolean) =>
    actor(SELLER).mutation(api.seatAuthorization.grantCapabilities, {
      teamId: ids.teamId,
      userId,
      manage,
      sign,
      evidenceRef: "synthetic:delegation-consent",
    })
  return { t, ids, actor, bootstrap, grant }
}

describe("explicit seat financial authority", () => {
  it("only retires closed, settled seat businesses and preserves the permanent hold and audit trail", async () => {
    const f = await fixture(false)
    await f.bootstrap()
    const retire = () =>
      f.t.mutation(internal.seatAuthorization.retireSeller, {
        teamId: f.ids.teamId,
        operatorId: "ren80_test_operator",
        evidenceRef: "synthetic:retirement-approval",
        settlementEvidenceRef: "synthetic:verified-no-outstanding-settlement",
      })
    await expect(retire()).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(f.ids.offeringId, { isActive: false }))
    await expect(retire()).rejects.toThrow()
    await f.t.run(({ db }) =>
      db.patch(f.ids.bookingId, { status: "completed", depositPaymentStatus: "pending" })
    )
    await expect(retire()).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(f.ids.bookingId, { depositPaymentStatus: "paid" }))
    const operationId = await f.t.run(({ db }) =>
      db.insert("accountOperations", {
        key: "synthetic:unresolved-seat-settlement",
        subject: SELLER,
        status: "active",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    await expect(retire()).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(operationId, { status: "completed" }))
    const holdId = await f.t.run(({ db }) =>
      db.insert("payoutRecoveryCases", {
        caseKey: "REN80-RETIREMENT",
        subject: SELLER,
        legacyAccountId: ACCOUNT,
        currentAccountId: ACCOUNT,
        held: true,
        state: "held",
        version: 7,
        evidenceRef: "synthetic:retained-hold",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    const hold = await f.t.run(({ db }) => db.get(holdId))
    const id = await retire()
    expect(await retire()).toEqual(id)
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, SELLER))).toEqual([])
    expect(await f.t.run(({ db }) => db.get(holdId))).toEqual(hold)
    const audit = await f.t.run(({ db }) => db.query("auditLogs").collect())
    expect(JSON.stringify(audit)).toContain("synthetic:retirement-approval")
    expect(JSON.stringify(audit)).toContain("synthetic:verified-no-outstanding-settlement")
    await expect(f.bootstrap()).rejects.toThrow()
    await expect(
      f
        .actor(SELLER)
        .mutation(api.seatOfferings.update, { offeringId: f.ids.offeringId, isActive: true })
    ).rejects.toThrow()
    expect(
      await f.actor(SELLER).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: false, sign: false, view: false })
    await expect(f.grant(MANAGER, true, true)).rejects.toThrow()
    await expect(
      f.t.query(internal.payoutRecovery.assertPaymentAllowed, { subject: SELLER })
    ).rejects.toThrow("hold")
  })

  it("invalidates all existing delegates when the seller association is permanently retired", async () => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(COMBINED, true, true)
    await f.t.run(async ({ db }) => {
      await db.patch(f.ids.offeringId, { isActive: false })
      await db.patch(f.ids.bookingId, { status: "cancelled" })
    })
    await f.t.mutation(internal.seatAuthorization.retireSeller, {
      teamId: f.ids.teamId,
      operatorId: "ren80_test_operator",
      evidenceRef: "synthetic:retire-delegates",
      settlementEvidenceRef: "synthetic:no-settlement",
    })
    expect(
      await f.actor(COMBINED).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: false, sign: false, view: false })
    await expect(
      f
        .actor(COMBINED)
        .mutation(api.seatOfferings.update, { offeringId: f.ids.offeringId, isActive: true })
    ).rejects.toThrow()
  })

  it.each([
    "banned",
    "missing",
    "deleting",
  ])("denies personal booking enumeration and new approval for an unavailable %s driver", async (mode) => {
    const f = await fixture()
    await f.bootstrap()
    await f.t.run(async ({ db }) => {
      const user = required(
        await db
          .query("users")
          .withIndex("by_external_id", (q) => q.eq("externalId", DRIVER))
          .unique()
      )
      if (mode === "missing") await db.delete(user._id)
      if (mode === "banned") await db.patch(user._id, { isBanned: true })
      if (mode === "deleting")
        await db.insert("accountDeletionIntents", {
          subject: DRIVER,
          status: "locked",
          createdAt: 1,
          updatedAt: 1,
        })
    })
    await expect(f.actor(DRIVER).query(api.seatBookings.getByDriver, {})).rejects.toThrow()
    await expect(
      f.actor(SELLER).mutation(api.seatBookings.approve, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
    expect(await f.t.run(({ db }) => db.get(f.ids.bookingId))).toMatchObject({ status: "pending" })
  })

  it("never treats an organization administrator claim as platform support authority", async () => {
    const f = await fixture()
    await f.bootstrap()
    const orgAdmin = f.t.withIdentity({
      subject: ORG_ADMIN,
      org_id: ORG,
      orgRole: "admin",
      org_role: "org:admin",
    })
    await expect(orgAdmin.query(api.seatBookings.getForAdmin, {})).rejects.toThrow()
    await expect(
      orgAdmin.query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
    for (const claim of [{ publicMetadata: { role: "admin" } }, { metadata: { role: "admin" } }]) {
      const operator = f.t.withIdentity({ subject: OTHER, ...claim })
      expect(await operator.query(api.seatBookings.getForAdmin, {})).toHaveLength(1)
      expect(
        await operator.query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
      ).toMatchObject({ _id: f.ids.bookingId })
      await expect(
        operator.mutation(api.seatOfferings.update, {
          offeringId: f.ids.offeringId,
          title: "Support impersonation",
        })
      ).rejects.toThrow()
    }
  })

  it.each([
    "banned",
    "missing",
    "deleting",
  ])("rejects an unavailable %s platform operator", async (mode) => {
    const f = await fixture()
    await f.t.run(async ({ db }) => {
      const user = required(
        await db
          .query("users")
          .withIndex("by_external_id", (q) => q.eq("externalId", OTHER))
          .unique()
      )
      if (mode === "missing") await db.delete(user._id)
      if (mode === "banned") await db.patch(user._id, { isBanned: true })
      if (mode === "deleting")
        await db.insert("accountDeletionIntents", {
          subject: OTHER,
          status: "locked",
          createdAt: 1,
          updatedAt: 1,
        })
    })
    const operator = f.t.withIdentity({ subject: OTHER, publicMetadata: { role: "admin" } })
    await expect(operator.query(api.seatBookings.getForAdmin, {})).rejects.toThrow()
    await expect(
      operator.query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
  })

  it("rechecks checkout's driver identity, seller association and account-deletion state", async () => {
    const f = await fixture()
    await f.bootstrap()
    const args = { bookingId: f.ids.bookingId, driverId: DRIVER }
    await expect(f.t.query(internal.seatPayments.assertCheckoutAuthority, args)).resolves.toBeNull()
    await expect(
      f.t.query(internal.seatPayments.assertCheckoutAuthority, { ...args, driverId: OTHER })
    ).rejects.toThrow("Only the driver")
    await f.t.run(({ db }) => db.patch(f.ids.bookingId, { hostUserId: OTHER }))
    await expect(f.t.query(internal.seatPayments.assertCheckoutAuthority, args)).rejects.toThrow()
    await f.t.run(({ db }) => db.patch(f.ids.bookingId, { hostUserId: SELLER }))
    await f.t.run(({ db }) =>
      db.insert("accountDeletionIntents", {
        subject: DRIVER,
        status: "locked",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    await expect(f.t.query(internal.seatPayments.assertCheckoutAuthority, args)).rejects.toThrow(
      "being deleted"
    )
  })

  it("blocks checkout after the seller's verified organization membership is removed", async () => {
    const f = await fixture()
    await f.bootstrap()
    await f.t.run(async ({ db }) => {
      const member = required(
        await db
          .query("teamOrganizationMembers")
          .withIndex("by_organization_user", (q) =>
            q.eq("organizationId", ORG).eq("userId", SELLER)
          )
          .unique()
      )
      await db.patch(member._id, { active: false })
    })
    await expect(
      f.t.query(internal.seatPayments.assertCheckoutAuthority, {
        bookingId: f.ids.bookingId,
        driverId: DRIVER,
      })
    ).rejects.toThrow()
  })

  it("retains the associated seller identity and team even after the booking completes", async () => {
    const f = await fixture(false)
    await f.bootstrap()
    await f.t.run(({ db }) => db.patch(f.ids.bookingId, { status: "completed" }))
    const sellerBlocks = await f.t.run((ctx) => additionalDeletionBlockers(ctx, SELLER))
    expect(sellerBlocks.some((reason) => reason.includes("paid-seat seller"))).toBe(true)
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, DRIVER))).toEqual([])
    await expect(
      f.actor(SELLER).mutation(api.teams.deleteTeam, { teamId: f.ids.teamId })
    ).rejects.toThrow("financial history")
    expect(await f.t.run(({ db }) => db.get(f.ids.teamId))).not.toBeNull()
    expect(await f.t.run(({ db }) => db.get(f.ids.bookingId))).toMatchObject({
      status: "completed",
    })
  })

  it("does not auto-promote the historical owner, Clerk admins or sporting managers", async () => {
    const f = await fixture()
    for (const userId of [SELLER, MEMBER, ORG_ADMIN, ROSTER_MANAGER]) {
      await expect(
        f.actor(userId).mutation(api.seatOfferings.update, {
          offeringId: f.ids.offeringId,
          title: "Unauthorized change",
        })
      ).rejects.toThrow()
    }
    expect((await f.t.run(({ db }) => db.get(f.ids.offeringId)))?.title).toBe("Synthetic seat")
  })

  it("separates management, signing and private-view capabilities", async () => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(MANAGER, true, false)
    await f.grant(SIGNER, false, true)
    await f.grant(COMBINED, true, true)
    for (const [userId, manage, sign] of [
      [SELLER, true, true],
      [MANAGER, true, false],
      [SIGNER, false, true],
      [COMBINED, true, true],
      [MEMBER, false, false],
    ] as const) {
      expect(
        await f.actor(userId).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
      ).toEqual({ manage, sign, view: manage || sign })
    }
    for (const userId of [SELLER, MANAGER, COMBINED]) {
      await f.actor(userId).mutation(api.seatOfferings.update, {
        offeringId: f.ids.offeringId,
        title: `Managed by ${userId}`,
      })
    }
    for (const userId of [SIGNER, MEMBER, ORG_ADMIN, ROSTER_MANAGER, OTHER]) {
      await expect(
        f
          .actor(userId)
          .mutation(api.seatOfferings.update, { offeringId: f.ids.offeringId, title: "Denied" })
      ).rejects.toThrow()
    }
    for (const userId of [SELLER, MANAGER, SIGNER, COMBINED, DRIVER]) {
      expect(
        await f.actor(userId).query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
      ).toMatchObject({ _id: f.ids.bookingId })
    }
    for (const userId of [MEMBER, ORG_ADMIN, ROSTER_MANAGER, OTHER]) {
      await expect(
        f.actor(userId).query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
      ).rejects.toThrow()
    }
    await expect(
      f.t.query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
  })

  it("allows only the verified seller to delegate, and audits grant and revocation", async () => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(MANAGER, true, false)
    for (const userId of [MANAGER, SIGNER, MEMBER, ORG_ADMIN, ROSTER_MANAGER, OTHER]) {
      await expect(
        f.actor(userId).mutation(api.seatAuthorization.grantCapabilities, {
          teamId: f.ids.teamId,
          userId,
          manage: true,
          sign: true,
          evidenceRef: "self-grant",
        })
      ).rejects.toThrow()
    }
    await expect(
      f.t.mutation(api.seatAuthorization.grantCapabilities, {
        teamId: f.ids.teamId,
        userId: OTHER,
        manage: true,
        sign: true,
        evidenceRef: "anonymous",
      })
    ).rejects.toThrow()
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic revocation evidence",
    })
    await expect(
      f.actor(MANAGER).mutation(api.seatOfferings.update, {
        offeringId: f.ids.offeringId,
        title: "Revoked write",
      })
    ).rejects.toThrow()
    const logs = await f.t.run(({ db }) => db.query("auditLogs").collect())
    const text = JSON.stringify(logs)
    expect(text).toContain("synthetic:ownership-evidence")
    expect(text).toContain("synthetic:delegation-consent")
    expect(text).toContain("Synthetic revocation evidence")
    expect(logs.filter((log) => log.userId === SELLER).length).toBeGreaterThanOrEqual(2)
  })

  it("requires real seller evidence and cannot silently replace the financial association", async () => {
    const f = await fixture()
    await expect(f.bootstrap({ verifiedStripeOwnerId: OTHER })).rejects.toThrow()
    await expect(f.bootstrap({ evidenceRef: "" })).rejects.toThrow()
    await expect(f.bootstrap({ consentRef: "" })).rejects.toThrow()
    await expect(f.bootstrap({ stripeAccountId: "acct_unlinked" })).rejects.toThrow()
    await f.bootstrap()
    await expect(f.bootstrap({ sellerId: OTHER, verifiedStripeOwnerId: OTHER })).rejects.toThrow()
    await f.t.run(async ({ db }) => {
      const user = await db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", SELLER))
        .unique()
      await db.patch(required(user)._id, { stripeAccountId: "acct_replaced" })
    })
    await expect(
      f.actor(SELLER).mutation(api.seatOfferings.update, {
        offeringId: f.ids.offeringId,
        title: "Stale recipient",
      })
    ).rejects.toThrow()
    await expect(f.bootstrap({ stripeAccountId: "acct_replaced" })).rejects.toThrow()
  })

  it.each([
    "membership",
    "organization",
    "wrong-org",
    "missing-org",
    "banned",
    "deleting",
    "disabled",
  ])("revokes active financial rights for %s while the old session survives", async (mode) => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(COMBINED, true, true)
    let actor = f.actor(COMBINED)
    await f.t.run(async ({ db }) => {
      if (mode === "membership") {
        const row = await db
          .query("teamOrganizationMembers")
          .withIndex("by_organization_user", (q) =>
            q.eq("organizationId", ORG).eq("userId", COMBINED)
          )
          .unique()
        await db.patch(required(row)._id, { active: false })
      }
      if (mode === "organization") {
        const row = await db
          .query("teamOrganizations")
          .withIndex("by_organization", (q) => q.eq("organizationId", ORG))
          .unique()
        await db.patch(required(row)._id, { deleted: true })
      }
      if (mode === "banned") {
        const row = await db
          .query("users")
          .withIndex("by_external_id", (q) => q.eq("externalId", COMBINED))
          .unique()
        await db.patch(required(row)._id, { isBanned: true })
      }
      if (mode === "deleting")
        await db.insert("accountDeletionIntents", {
          subject: COMBINED,
          status: "locked",
          createdAt: 1,
          updatedAt: 1,
        })
    })
    if (mode === "wrong-org") actor = f.actor(COMBINED, "org_other")
    if (mode === "missing-org") actor = f.t.withIdentity({ subject: COMBINED })
    if (mode === "disabled") vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "false")
    await expect(
      actor.mutation(api.seatOfferings.update, {
        offeringId: f.ids.offeringId,
        title: "Stale session write",
      })
    ).rejects.toThrow()
    await expect(
      actor.query(api.seatBookings.getById, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
    expect((await f.t.run(({ db }) => db.get(f.ids.offeringId)))?.title).toBe("Synthetic seat")
  })

  it("does not bootstrap an organization seller from owner ID after membership removal", async () => {
    const f = await fixture()
    await f.t.run(async ({ db }) => {
      const row = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) => q.eq("organizationId", ORG).eq("userId", SELLER))
        .unique()
      await db.patch(required(row)._id, { active: false })
    })
    await expect(f.bootstrap()).rejects.toThrow()
  })

  it("requires a fresh seller grant after membership replacement and does not revive a revoked membership", async () => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(COMBINED, true, true)
    await f.t.run(async ({ db }) => {
      const row = await db
        .query("teamOrganizationMembers")
        .withIndex("by_organization_user", (q) =>
          q.eq("organizationId", ORG).eq("userId", COMBINED)
        )
        .unique()
      await db.patch(required(row)._id, { membershipId: "replacement_membership" })
    })
    expect(
      await f.actor(COMBINED).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: false, sign: false, view: false })
    await f.grant(COMBINED, true, true)
    expect(
      await f.actor(COMBINED).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: true, sign: true, view: true })
    await f.t.run(async ({ db }) => {
      await db.insert("teamOrganizationRevocations", { membershipId: "replacement_membership" })
    })
    expect(
      await f.actor(COMBINED).query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: false, sign: false, view: false })
    await expect(f.grant(COMBINED, true, true)).rejects.toThrow()
  })

  it("does not let grants cross a team's organization boundary", async () => {
    const f = await fixture()
    await f.bootstrap()
    await expect(f.grant(OTHER, true, true)).rejects.toThrow()
    await f.t.run(async ({ db }) => {
      const user = await db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", MANAGER))
        .unique()
      await db.patch(required(user)._id, { isBanned: true })
    })
    await expect(f.grant(MANAGER, true, true)).rejects.toThrow()
    await f.grant(SIGNER, false, true)
    await f.t.run(({ db }) => db.patch(f.ids.teamId, { clerkOrganizationId: "org_relinked" }))
    expect(
      await f
        .actor(SIGNER, "org_relinked")
        .query(api.seatAuthorization.getCapabilities, { teamId: f.ids.teamId })
    ).toEqual({ manage: false, sign: false, view: false })
  })

  it("preserves every hold field during seller verification and delegation", async () => {
    const f = await fixture()
    const hold = await f.t.run(({ db }) =>
      db.insert("payoutRecoveryCases", {
        caseKey: "REN80-SYNTHETIC",
        subject: SELLER,
        legacyAccountId: ACCOUNT,
        currentAccountId: ACCOUNT,
        held: true,
        state: "held",
        version: 3,
        evidenceRef: "synthetic:preexisting-hold",
        createdAt: 1,
        updatedAt: 1,
      })
    )
    const before = await f.t.run(({ db }) => db.get(hold))
    await f.bootstrap()
    await f.grant(MANAGER, true, false)
    await f.actor(SELLER).mutation(api.seatAuthorization.revokeCapabilities, {
      teamId: f.ids.teamId,
      userId: MANAGER,
      reason: "Synthetic hold-preservation test",
    })
    expect(await f.t.run(({ db }) => db.get(hold))).toEqual(before)
    await expect(
      f.t.query(internal.payoutRecovery.assertPaymentAllowed, { subject: SELLER })
    ).rejects.toThrow("hold")
  })

  it("keeps an explicitly associated legacy seller without granting unlinked roster delegates", async () => {
    const f = await fixture(false)
    await f.bootstrap()
    await f.actor(SELLER).mutation(api.seatOfferings.update, {
      offeringId: f.ids.offeringId,
      title: "Verified legacy seller",
    })
    await expect(f.grant(ROSTER_MANAGER, true, true)).rejects.toThrow()
    await expect(
      f.actor(ROSTER_MANAGER).mutation(api.seatOfferings.update, {
        offeringId: f.ids.offeringId,
        title: "Roster bypass",
      })
    ).rejects.toThrow()
  })

  it.each([
    "seller-removed",
    "seller-deleting",
    "owner-changed",
    "seller-rejoined",
  ])("freezes seller and delegate writes when %s invalidates the verified association", async (mode) => {
    const f = await fixture()
    await f.bootstrap()
    await f.grant(MANAGER, true, false)
    await f.t.run(async ({ db }) => {
      if (mode === "seller-removed" || mode === "seller-rejoined") {
        const row = await db
          .query("teamOrganizationMembers")
          .withIndex("by_organization_user", (q) =>
            q.eq("organizationId", ORG).eq("userId", SELLER)
          )
          .unique()
        await db.patch(
          required(row)._id,
          mode === "seller-removed"
            ? { active: false }
            : { membershipId: "seller_replacement_membership" }
        )
      }
      if (mode === "seller-deleting") {
        await db.insert("accountDeletionIntents", {
          subject: SELLER,
          status: "locked",
          createdAt: 1,
          updatedAt: 1,
        })
      }
      if (mode === "owner-changed") await db.patch(f.ids.teamId, { ownerId: OTHER })
    })
    for (const userId of [SELLER, MANAGER]) {
      await expect(
        f.actor(userId).mutation(api.seatOfferings.update, {
          offeringId: f.ids.offeringId,
          title: "Invalid binding",
        })
      ).rejects.toThrow()
    }
  })
})
