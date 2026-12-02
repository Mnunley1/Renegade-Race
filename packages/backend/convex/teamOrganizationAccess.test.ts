// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
import { requireTeamManager } from "./seatHelpers"

vi.mock("./r2", () => ({
  r2: {},
  requirePublicMediaFields: async () => {
    /* Media is unrelated to access tests. */
  },
}))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")

const cleanups: Array<() => Promise<void>> = []
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const profile = {
  name: "Endurance team",
  description: "Team profile",
  location: "Track",
  specialties: ["Endurance"],
  availableSeats: 2,
  requirements: [],
  contactInfo: {},
}
async function fixture() {
  const t = convexTest(schema, modules)
  cleanups.push(() => t.finishAllScheduledFunctions(() => vi.runAllTimers()))
  const ids = await t.run(async ({ db }) => {
    for (const externalId of ["owner", "member", "admin", "outsider", "driver"])
      await db.insert("users", { externalId, name: externalId })
    const teamId = await db.insert("teams", {
      ...profile,
      ownerId: "owner",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("teamEvents", {
      teamId,
      title: "Race weekend",
      type: "race",
      date: "2099-07-10",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
    const applicationId = await db.insert("teamApplications", {
      teamId,
      driverId: "driver",
      message: "Please consider my application",
      driverExperience: "Advanced",
      preferredDates: [],
      status: "pending",
      createdAt: 1,
      updatedAt: 1,
    })
    return { teamId, eventId, applicationId }
  })
  return {
    t,
    ids,
    owner: t.withIdentity({ subject: "owner" }),
    member: t.withIdentity({ subject: "member", org_id: "org_team" }),
    outsider: t.withIdentity({ subject: "outsider", org_id: "org_other" }),
    driver: t.withIdentity({ subject: "driver" }),
  }
}

it("keeps unlinked teams owner-managed even if a caller has an organization or roster role", async () => {
  const f = await fixture()
  await f.owner.mutation(api.teams.update, { teamId: f.ids.teamId, name: "Legacy team" })
  await f.t.run(({ db }) =>
    db.insert("teamMembers", {
      teamId: f.ids.teamId,
      userId: "member",
      role: "manager",
      status: "active",
      joinedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    })
  )
  for (const caller of [f.member, f.outsider, f.t]) {
    await expect(
      caller.mutation(api.teams.update, { teamId: f.ids.teamId, name: "Unauthorized" })
    ).rejects.toThrow()
    await expect(
      caller.query(api.teamApplications.getByTeam, { teamId: f.ids.teamId })
    ).rejects.toThrow()
    await expect(
      caller.mutation(api.teamEvents.update, { eventId: f.ids.eventId, title: "Unauthorized" })
    ).rejects.toThrow()
  }
  expect((await f.owner.query(api.grid.workspace, {})).teams.map((team) => team._id)).toContain(
    f.ids.teamId
  )
  expect((await f.member.query(api.grid.workspace, {})).teams).toEqual([])
})

it("allows only the applicant to withdraw and keeps application data isolated", async () => {
  const f = await fixture()
  await expect(
    f.owner.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "withdrawn",
    })
  ).rejects.toThrow()
  expect(await f.outsider.query(api.teamApplications.getByStatus, { status: "pending" })).toEqual(
    []
  )
  expect(await f.owner.query(api.teamApplications.getByStatus, { status: "pending" })).toHaveLength(
    1
  )
  await f.driver.mutation(api.teamApplications.updateStatus, {
    applicationId: f.ids.applicationId,
    status: "withdrawn",
  })
  expect(
    await f.driver.query(api.teamApplications.getByStatus, { status: "withdrawn" })
  ).toHaveLength(1)
})

it("does not derive paid-seat manager permissions from an organization claim", async () => {
  const f = await fixture()
  await expect(
    f.member.run((ctx) => requireTeamManager(ctx, f.ids.teamId, "member"))
  ).rejects.toThrow()
  await expect(
    f.outsider.run((ctx) => requireTeamManager(ctx, f.ids.teamId, "outsider"))
  ).rejects.toThrow()
})

async function linkedFixture() {
  const f = await fixture()
  const mirror = await f.t.run(async ({ db }) => {
    await db.patch(f.ids.teamId, { clerkOrganizationId: "org_team" })
    const organizationId = await db.insert("teamOrganizations", {
      organizationId: "org_team",
      deleted: false,
      providerUpdatedAt: 1,
    })
    const membershipId = await db.insert("teamOrganizationMembers", {
      organizationId: "org_team",
      userId: "member",
      membershipId: "membership_member",
      role: "org:member",
      active: true,
      providerUpdatedAt: 1,
    })
    await db.insert("driverProfiles", {
      userId: "member",
      bio: "Member driver",
      experience: "advanced",
      licenses: [],
      preferredCategories: [],
      availability: [],
      location: "Track",
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return { organizationId, membershipId }
  })
  return { ...f, mirror }
}

it("lets ordinary organization members manage every approved nonfinancial tool", async () => {
  const f = await linkedFixture()
  await f.member.mutation(api.teams.update, { teamId: f.ids.teamId, name: "Shared team" })
  const createdEvent = await f.member.mutation(api.teamEvents.create, {
    teamId: f.ids.teamId,
    title: "Member-created race",
    type: "race",
    date: "2099-09-10",
  })
  await f.member.mutation(api.teamEvents.update, {
    eventId: f.ids.eventId,
    title: "Shared calendar",
  })
  await f.member.mutation(api.teamEvents.remove, { eventId: createdEvent })
  expect(
    await f.member.query(api.teamApplications.getByTeam, { teamId: f.ids.teamId })
  ).toHaveLength(1)
  expect(
    await f.member.query(api.teamApplications.getByStatus, { status: "pending" })
  ).toHaveLength(1)
  await f.member.mutation(api.teamApplications.updateStatus, {
    applicationId: f.ids.applicationId,
    status: "accepted",
  })
  const announcementId = await f.member.mutation(api.grid.create, {
    teamId: f.ids.teamId,
    eventId: f.ids.eventId,
    title: "Shared seat announcement",
    description: "Join us for this race weekend",
    availableSeats: 2,
  })
  await f.member.mutation(api.grid.update, {
    id: announcementId,
    title: "Updated by a member",
    description: "Join our team for the upcoming race",
    availableSeats: 1,
  })
  await f.member.mutation(api.grid.setStatus, { id: announcementId, status: "closed" })
  await f.member.mutation(api.grid.setStatus, { id: announcementId, status: "open" })
  const workspace = await f.member.query(api.grid.workspace, {})
  expect(workspace.teams.map((team) => team._id)).toEqual([f.ids.teamId])
  expect(workspace.announcements.map((announcement) => announcement._id)).toEqual([announcementId])
  await expect(
    f.member.mutation(api.grid.inquire, { id: announcementId, message: "I would like to join" })
  ).rejects.toThrow("own team")
  // Accepting a driver affects only the sporting roster, never Clerk membership.
  await f.t.run(async ({ db }) => {
    expect(await db.query("teamOrganizationMembers").collect()).toHaveLength(1)
    const driver = await db.query("teamMembers").first()
    expect(driver).toMatchObject({ userId: "driver", role: "driver", status: "active" })
    expect((await db.get(f.ids.teamId))?.ownerId).toBe("owner")
    expect(await db.query("payments").collect()).toEqual([])
    expect(await db.query("seatBookings").collect()).toEqual([])
  })
  await expect(
    f.member.run((ctx) => requireTeamManager(ctx, f.ids.teamId, "member"))
  ).rejects.toThrow()
})

it.each([
  "anonymous",
  "outsider",
  "personal",
  "wrong-org",
  "removed",
  "deleted-org",
  "flag-off",
  "banned",
])("denies team-tool access for %s without falling back to historic ownership", async (kind) => {
  const f = await linkedFixture()
  let caller = f.member
  if (kind === "anonymous") caller = f.t
  if (kind === "outsider") caller = f.outsider
  if (kind === "personal") caller = f.t.withIdentity({ subject: "member" })
  if (kind === "wrong-org") caller = f.t.withIdentity({ subject: "member", org_id: "org_other" })
  if (kind === "removed")
    await f.t.run(({ db }) => db.patch(f.mirror.membershipId, { active: false }))
  if (kind === "deleted-org")
    await f.t.run(({ db }) => db.patch(f.mirror.organizationId, { deleted: true }))
  if (kind === "flag-off") vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "false")
  if (kind === "banned")
    await f.t.run(async ({ db }) => {
      const user = await db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", "member"))
        .unique()
      if (!user) throw new Error("Missing member")
      await db.patch(user._id, { isBanned: true })
    })
  await expect(
    caller.mutation(api.teams.update, { teamId: f.ids.teamId, name: "Denied" })
  ).rejects.toThrow()
  await expect(
    caller.mutation(api.teamEvents.update, { eventId: f.ids.eventId, title: "Denied" })
  ).rejects.toThrow()
  await expect(
    caller.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "declined",
    })
  ).rejects.toThrow()
  await expect(
    caller.query(api.teamApplications.getByTeam, { teamId: f.ids.teamId })
  ).rejects.toThrow()
  if (kind === "banned") await expect(caller.query(api.grid.workspace, {})).rejects.toThrow()
  else if (kind !== "anonymous")
    expect((await caller.query(api.grid.workspace, {})).teams).toEqual([])
  // The historical owner cannot bypass the linked organization's permissions.
  await expect(
    f.owner.mutation(api.teams.update, { teamId: f.ids.teamId, name: "Owner fallback" })
  ).rejects.toThrow()
})

it("creates a team only for the verified active organization and rejects duplicate links", async () => {
  const f = await linkedFixture()
  await expect(
    f.member.mutation(api.teams.create, { ...profile, linkOrganization: true })
  ).rejects.toThrow("already")
  await expect(
    f.outsider.mutation(api.teams.create, { ...profile, linkOrganization: true })
  ).rejects.toThrow()
  await expect(
    f.owner.mutation(api.teams.create, { ...profile, linkOrganization: true })
  ).rejects.toThrow()
  await f.t.run(({ db }) => db.patch(f.ids.teamId, { clerkOrganizationId: undefined }))
  const created = await f.member.mutation(api.teams.create, { ...profile, linkOrganization: true })
  expect(await f.t.run(({ db }) => db.get(created))).toMatchObject({
    clerkOrganizationId: "org_team",
    ownerId: "member",
  })
  await expect(
    f.member.mutation(api.teams.create, { ...profile, linkOrganization: true })
  ).rejects.toThrow("already")
})

it("preserves linked-team history instead of permitting permanent deletion", async () => {
  const f = await linkedFixture()
  await expect(f.owner.mutation(api.teams.deleteTeam, { teamId: f.ids.teamId })).rejects.toThrow(
    "history"
  )
  await expect(f.member.mutation(api.teams.deleteTeam, { teamId: f.ids.teamId })).rejects.toThrow()
  expect(await f.t.run(({ db }) => db.get(f.ids.teamId))).not.toBeNull()
})

it("serializes concurrent application acceptance and retries into one roster addition", async () => {
  const f = await linkedFixture()
  const args = { applicationId: f.ids.applicationId, status: "accepted" as const }
  const result = await Promise.all([
    f.member.mutation(api.teamApplications.updateStatus, args),
    f.member.mutation(api.teamApplications.updateStatus, args),
  ])
  expect(result).toEqual([f.ids.applicationId, f.ids.applicationId])
  await f.member.mutation(api.teamApplications.updateStatus, args)
  await f.t.run(async ({ db }) => {
    expect(await db.query("teamMembers").collect()).toHaveLength(1)
    expect(await db.query("teamOrganizationMembers").collect()).toHaveLength(1)
    const notifications = await db.system.query("_scheduled_functions").collect()
    expect(notifications).toHaveLength(1)
  })
  await expect(
    f.driver.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "withdrawn",
    })
  ).rejects.toThrow("already")
})

it("prevents stale review from overwriting a withdrawn or declined application", async () => {
  const f = await linkedFixture()
  await f.driver.mutation(api.teamApplications.updateStatus, {
    applicationId: f.ids.applicationId,
    status: "withdrawn",
  })
  await expect(
    f.member.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "accepted",
    })
  ).rejects.toThrow("already")
  await expect(
    f.member.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "declined",
    })
  ).rejects.toThrow("already")
  await f.driver.mutation(api.teamApplications.updateStatus, {
    applicationId: f.ids.applicationId,
    status: "withdrawn",
  })
  expect(await f.t.run(({ db }) => db.query("teamMembers").collect())).toEqual([])
})

it("lets only one of a concurrent acceptance and withdrawal commit", async () => {
  const f = await linkedFixture()
  const result = await Promise.allSettled([
    f.member.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "accepted",
    }),
    f.driver.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "withdrawn",
    }),
  ])
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1)
  await f.t.run(async ({ db }) => {
    const application = await db.get(f.ids.applicationId)
    const roster = await db.query("teamMembers").collect()
    expect(roster).toHaveLength(application?.status === "accepted" ? 1 : 0)
  })
})

it("preserves active sporting roles and never restores inactive manager privileges through acceptance", async () => {
  for (const status of ["active", "inactive"] as const) {
    const f = await linkedFixture()
    const rosterId = await f.t.run(({ db }) =>
      db.insert("teamMembers", {
        teamId: f.ids.teamId,
        userId: "driver",
        role: "manager",
        status,
        joinedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      })
    )
    await f.member.mutation(api.teamApplications.updateStatus, {
      applicationId: f.ids.applicationId,
      status: "accepted",
    })
    const roster = await f.t.run(({ db }) => db.get(rosterId))
    expect(roster).toMatchObject({
      status: "active",
      role: status === "active" ? "manager" : "driver",
    })
    expect(await f.t.run(({ db }) => db.query("teamMembers").collect())).toHaveLength(1)
  }
})

it("keeps application answers private while preserving the public status summary", async () => {
  const f = await linkedFixture()
  const summary = await f.t.query(api.teamApplications.getPublicByTeam, { teamId: f.ids.teamId })
  expect(summary).toEqual([{ _id: f.ids.applicationId, status: "pending", createdAt: 1 }])
  const privateApplication = (
    await f.member.query(api.teamApplications.getByTeam, { teamId: f.ids.teamId })
  )[0]
  expect(privateApplication).toMatchObject({
    message: "Please consider my application",
    driverId: "driver",
    driverExperience: "Advanced",
  })
})

it("does not share the original owner's private Grid inquiry with organization members", async () => {
  const f = await linkedFixture()
  await f.t.run(({ db }) =>
    db.insert("driverProfiles", {
      userId: "driver",
      bio: "Applicant driver",
      experience: "advanced",
      licenses: [],
      preferredCategories: [],
      availability: [],
      location: "Track",
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
  )
  const announcementId = await f.member.mutation(api.grid.create, {
    teamId: f.ids.teamId,
    eventId: f.ids.eventId,
    title: "Shared management, private inquiry",
    description: "A driver can contact the original host privately",
    availableSeats: 1,
  })
  const inquiry = await f.driver.mutation(api.grid.inquire, {
    id: announcementId,
    message: "Please discuss this race with me",
  })
  await expect(
    f.member.query(api.conversations.getById, {
      conversationId: inquiry.conversationId,
      userId: "member",
    })
  ).rejects.toThrow()
  const conversation = await f.owner.query(api.conversations.getById, {
    conversationId: inquiry.conversationId,
    userId: "owner",
  })
  expect(conversation).toMatchObject({ ownerId: "owner", renterId: "driver" })
})
