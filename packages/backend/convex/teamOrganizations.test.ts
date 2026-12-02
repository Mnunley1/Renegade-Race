// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { Webhook } from "svix"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: () => Promise.resolve({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
beforeEach(() => vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true"))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const organization = { organizationId: "org_team", deleted: false, providerUpdatedAt: 10 }
const member = {
  organizationId: "org_team",
  userId: "member",
  membershipId: "membership_1",
  role: "org:member",
  active: true,
  providerUpdatedAt: 10,
}
async function fixture() {
  const t = convexTest(schema, modules)
  const teamId = await t.run(async ({ db }) => {
    for (const externalId of ["owner", "member", "outsider"])
      await db.insert("users", { externalId, name: externalId })
    return await db.insert("teams", {
      ownerId: "owner",
      name: "Team",
      description: "Race team",
      location: "Track",
      specialties: [],
      requirements: [],
      availableSeats: 1,
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
  })
  await t.mutation(internal.teamOrganizations.recordOrganization, organization)
  await t.mutation(internal.teamOrganizations.recordMembership, member)
  return { t, teamId }
}
async function link(
  t: Awaited<ReturnType<typeof fixture>>["t"],
  teamId: Awaited<ReturnType<typeof fixture>>["teamId"]
) {
  await t.run(async ({ db }) => db.patch(teamId, { clerkOrganizationId: "org_team" }))
}

it("keeps legacy teams owner managed and grants every verified organization member only after linking", async () => {
  const { t, teamId } = await fixture()
  const owner = t.withIdentity({ subject: "owner" })
  const activeMember = t.withIdentity({ subject: "member", org_id: "org_team" })
  expect((await owner.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(true)
  expect((await activeMember.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(
    false
  )
  await link(t, teamId)
  expect((await activeMember.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(
    true
  )
  expect((await owner.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(false)
  expect(await activeMember.query(api.teamOrganizations.managedTeams, {})).toHaveLength(1)
  expect(await owner.query(api.teamOrganizations.managedTeams, {})).toHaveLength(0)
})

it("denies anonymous, outsider, missing/wrong active organization and disabled rollout", async () => {
  const { t, teamId } = await fixture()
  await link(t, teamId)
  for (const client of [
    t,
    t.withIdentity({ subject: "outsider", org_id: "org_team" }),
    t.withIdentity({ subject: "member" }),
    t.withIdentity({ subject: "member", org_id: "org_other" }),
  ]) {
    expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(
      false
    )
  }
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "false")
  expect(
    (
      await t
        .withIdentity({ subject: "member", org_id: "org_team" })
        .query(api.teamOrganizations.capabilities, { teamId })
    ).canManage
  ).toBe(false)
})

it("permanently rejects delayed creates and verified snapshots for a revoked membership", async () => {
  const { t, teamId } = await fixture()
  await link(t, teamId)
  const client = t.withIdentity({ subject: "member", org_id: "org_team" })
  await t.mutation(internal.teamOrganizations.recordMembership, { ...member, active: false })
  await t.mutation(internal.teamOrganizations.recordMembership, {
    ...member,
    providerUpdatedAt: 20,
  })
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(false)
  await expect(
    client.mutation(internal.teamOrganizations.saveVerified, { organization, member })
  ).rejects.toThrow("Verify your active")
  await t.mutation(internal.teamOrganizations.recordMembership, {
    ...member,
    membershipId: "membership_2",
    providerUpdatedAt: 30,
  })
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(true)
  // A delayed delete from the old invitation cannot revoke the new membership.
  await t.mutation(internal.teamOrganizations.recordMembership, { ...member, active: false })
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(true)
})

it("retains an organization deletion tombstone and preserves the team/history without owner fallback", async () => {
  const { t, teamId } = await fixture()
  await link(t, teamId)
  await t.mutation(internal.teamOrganizations.recordOrganization, {
    ...organization,
    deleted: true,
    providerUpdatedAt: 0,
  })
  await t.mutation(internal.teamOrganizations.recordOrganization, {
    ...organization,
    providerUpdatedAt: 100,
  })
  expect(
    (
      await t
        .withIdentity({ subject: "member", org_id: "org_team" })
        .query(api.teamOrganizations.capabilities, { teamId })
    ).canManage
  ).toBe(false)
  expect(
    (
      await t
        .withIdentity({ subject: "owner" })
        .query(api.teamOrganizations.capabilities, { teamId })
    ).canManage
  ).toBe(false)
  expect(await t.run(async ({ db }) => db.get(teamId))).not.toBeNull()
})

it("checks verified linking ownership, administrator status, current subject and unique organization binding", async () => {
  const { t, teamId } = await fixture()
  const admin = { ...member, userId: "owner", membershipId: "membership_owner", role: "org:admin" }
  const owner = t.withIdentity({ subject: "owner", org_id: "org_team" })
  await expect(
    t
      .withIdentity({ subject: "member", org_id: "org_team" })
      .mutation(internal.teamOrganizations.saveVerified, { organization, member, teamId })
  ).rejects.toThrow("Only an organization admin")
  await expect(
    t
      .withIdentity({ subject: "member", org_id: "org_team" })
      .mutation(internal.teamOrganizations.saveVerified, {
        organization,
        member: { ...member, role: "org:admin" },
        teamId,
      })
  ).rejects.toThrow("Only the existing owner")
  await expect(
    owner.mutation(internal.teamOrganizations.saveVerified, { organization, member, teamId })
  ).rejects.toThrow("does not match this session")
  await owner.mutation(internal.teamOrganizations.saveVerified, {
    organization,
    member: admin,
    teamId,
  })
  const otherId = await t.run(async ({ db }) => {
    const team = await db.get(teamId)
    if (!team) throw new Error("Missing fixture")
    const { _id, _creationTime, clerkOrganizationId, ...copy } = team
    return await db.insert("teams", copy)
  })
  await expect(
    owner.mutation(internal.teamOrganizations.saveVerified, {
      organization,
      member: admin,
      teamId: otherId,
    })
  ).rejects.toThrow("already has a team")
})

it("revokes team tools for banned or deletion-locked member accounts", async () => {
  const { t, teamId } = await fixture()
  await link(t, teamId)
  const client = t.withIdentity({ subject: "member", org_id: "org_team" })
  await t.run(async ({ db }) => {
    const user = await db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", "member"))
      .unique()
    if (user) await db.patch(user._id, { isBanned: true })
  })
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(false)
})

it("verifies fixed Clerk provider instance before reading exact authenticated membership", async () => {
  const { t } = await fixture()
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_synthetic")
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://synthetic.clerk.accounts.dev")
  vi.stubEnv("CLERK_INSTANCE_ID", "ins_synthetic")
  const fetchMock = vi.fn((url: string) => {
    let payload: Record<string, unknown> = { id: "org_team", updated_at: 10 }
    if (url.endsWith("/domains"))
      payload = { data: [{ frontend_api_url: "https://synthetic.clerk.accounts.dev" }] }
    else if (url.endsWith("/instance"))
      payload = { id: "ins_synthetic", environment_type: "development" }
    else if (url.includes("/memberships?"))
      payload = {
        data: [
          {
            id: "membership_1",
            role: "org:member",
            updated_at: 10,
            public_user_data: { user_id: "member" },
          },
        ],
      }
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }))
  })
  vi.stubGlobal("fetch", fetchMock)
  const client = t.withIdentity({
    subject: "member",
    issuer: "https://synthetic.clerk.accounts.dev",
    org_id: "org_team",
  })
  expect(await client.action(api.teamOrganizations.verifyActiveOrganization, {})).toEqual({
    organizationId: "org_team",
  })
  expect(fetchMock).toHaveBeenCalledTimes(4)
  expect(fetchMock.mock.calls[3]?.[0]).toContain("user_id=member")
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({ data: [{ frontend_api_url: "https://wrong.clerk.accounts.dev" }] }),
        { status: 200 }
      )
    )
  )
  await expect(client.action(api.teamOrganizations.verifyActiveOrganization, {})).rejects.toThrow(
    "provider does not match"
  )
})

it("rejects a stale live administrator snapshot after a newer signed demotion", async () => {
  const { t, teamId } = await fixture()
  const admin = { ...member, userId: "owner", membershipId: "membership_owner", role: "org:admin" }
  await t.mutation(internal.teamOrganizations.recordMembership, {
    ...admin,
    role: "org:member",
    providerUpdatedAt: 20,
  })
  await expect(
    t
      .withIdentity({ subject: "owner", org_id: "org_team" })
      .mutation(internal.teamOrganizations.saveVerified, { organization, member: admin, teamId })
  ).rejects.toThrow("changed during verification")
  expect((await t.run(async ({ db }) => db.get(teamId)))?.clerkOrganizationId).toBeUndefined()
})

it("routes only signed organization lifecycle events and makes duplicates and delayed grants safe", async () => {
  const { t, teamId } = await fixture()
  await link(t, teamId)
  const secret = `whsec_${btoa("synthetic-organization-webhook-secret")}`
  vi.stubEnv("CLERK_WEBHOOK_SECRET", secret)
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic")
  const client = t.withIdentity({ subject: "member", org_id: "org_team" })
  const payloadMember = {
    id: "membership_1",
    role: "org:member",
    updated_at: 10,
    organization: { id: "org_team", updated_at: 10 },
    public_user_data: { user_id: "member" },
  }
  async function post(type: string, data: Record<string, unknown>, id: string, signer = secret) {
    const timestamp = new Date(),
      body = JSON.stringify({ type, data })
    return await t.fetch("/clerk-users-webhook", {
      method: "POST",
      body,
      headers: {
        "svix-id": id,
        "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
        "svix-signature": new Webhook(signer).sign(id, timestamp, body),
      },
    })
  }
  expect(
    (
      await post(
        "organizationMembership.deleted",
        payloadMember,
        "msg_forged",
        `whsec_${btoa("wrong-secret")}`
      )
    ).status
  ).toBe(400)
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(true)
  expect((await post("organizationMembership.deleted", payloadMember, "msg_delete")).status).toBe(
    200
  )
  expect((await post("organizationMembership.deleted", payloadMember, "msg_delete")).status).toBe(
    200
  )
  expect(
    (await post("organizationMembership.created", payloadMember, "msg_delayed_create")).status
  ).toBe(200)
  expect((await client.query(api.teamOrganizations.capabilities, { teamId })).canManage).toBe(false)
  expect(
    (await post("organization.deleted", { id: "org_team", deleted: true }, "msg_org_delete")).status
  ).toBe(200)
  expect(
    (await post("organization.updated", { id: "org_team", updated_at: 100 }, "msg_delayed_org"))
      .status
  ).toBe(200)
  expect((await t.run(async ({ db }) => db.query("teamOrganizations").first()))?.deleted).toBe(true)
})
