import type { UserIdentity } from "convex/server"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { MutationCtx } from "./_generated/server"
import { action, internalMutation, internalQuery, query } from "./_generated/server"
import {
  activeTeamOrganization,
  canManageTeam,
  listManagedTeams,
  teamOrganizationsEnabled,
} from "./teamAccess"
import { getCurrentUserOrThrow } from "./users"

const CLERK_KEY_PATTERN = /^sk_(test|live)_/

const organizationFields = {
  organizationId: v.string(),
  deleted: v.boolean(),
  providerUpdatedAt: v.number(),
}
const memberFields = {
  organizationId: v.string(),
  userId: v.string(),
  membershipId: v.string(),
  role: v.string(),
  active: v.boolean(),
  providerUpdatedAt: v.number(),
}
type OrganizationFact = { organizationId: string; deleted: boolean; providerUpdatedAt: number }
type MemberFact = {
  organizationId: string
  userId: string
  membershipId: string
  role: string
  active: boolean
  providerUpdatedAt: number
}

async function applyOrganization(ctx: MutationCtx, fact: OrganizationFact) {
  const existing = await ctx.db
    .query("teamOrganizations")
    .withIndex("by_organization", (q) => q.eq("organizationId", fact.organizationId))
    .unique()
  // Provider organization IDs are never recycled. Deletion permanently denies access.
  if (
    existing?.deleted ||
    (existing && !fact.deleted && existing.providerUpdatedAt > fact.providerUpdatedAt)
  )
    return
  if (existing) await ctx.db.patch(existing._id, fact)
  else await ctx.db.insert("teamOrganizations", fact)
}

async function applyMember(ctx: MutationCtx, fact: MemberFact) {
  const revoked = await ctx.db
    .query("teamOrganizationRevocations")
    .withIndex("by_membership", (q) => q.eq("membershipId", fact.membershipId))
    .unique()
  const existing = await ctx.db
    .query("teamOrganizationMembers")
    .withIndex("by_organization_user", (q) =>
      q.eq("organizationId", fact.organizationId).eq("userId", fact.userId)
    )
    .unique()
  if (!(fact.active || revoked))
    await ctx.db.insert("teamOrganizationRevocations", { membershipId: fact.membershipId })
  // A deleted membership cannot be resurrected by a delayed create/update/snapshot.
  if (fact.active && revoked) return
  // A delayed deletion for a previous invitation must not revoke a new membership.
  if (!fact.active && existing && existing.membershipId !== fact.membershipId) return
  if (existing && fact.active && existing.providerUpdatedAt > fact.providerUpdatedAt) return
  if (existing) await ctx.db.patch(existing._id, fact)
  else await ctx.db.insert("teamOrganizationMembers", fact)
}

export const recordOrganization = internalMutation({
  args: organizationFields,
  handler: applyOrganization,
})
export const recordMembership = internalMutation({ args: memberFields, handler: applyMember })
export const availableAccount = internalQuery({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUserOrThrow(ctx)
    if (user.isBanned) throw new Error("This account cannot manage teams")
    return user.externalId
  },
})

/** Verify fixed Clerk endpoints against this deployment's issuer and instance before reading membership. */
async function liveOrganization(identity: UserIdentity) {
  if (!teamOrganizationsEnabled()) throw new Error("Team organizations are not enabled")
  const organizationId = identity.org_id
  const secret = process.env.CLERK_SECRET_KEY
  const configured = process.env.CLERK_JWT_ISSUER_DOMAIN || process.env.CLERK_FRONTEND_API_URL
  if (
    typeof organizationId !== "string" ||
    !organizationId ||
    !secret ||
    !CLERK_KEY_PATTERN.test(secret) ||
    !configured ||
    !process.env.CLERK_INSTANCE_ID
  )
    throw new Error("Select a team organization and verify the Clerk configuration")
  const issuer = new URL(configured)
  if (
    issuer.protocol !== "https:" ||
    issuer.pathname !== "/" ||
    issuer.search ||
    issuer.hash ||
    identity.issuer !== issuer.origin
  )
    throw new Error("Team organization provider does not match this session")
  async function read(path: string): Promise<Record<string, unknown>> {
    const response = await fetch(`https://api.clerk.com/v1${path}`, {
      headers: { Authorization: `Bearer ${secret}` },
      redirect: "error",
    })
    if (!response.ok) throw new Error("Unable to verify your team organization. Please retry.")
    return (await response.json()) as Record<string, unknown>
  }
  const domains = (await read("/domains")) as { data?: { frontend_api_url?: string }[] }
  if (
    !domains.data?.some((domain) => {
      try {
        return new URL(domain.frontend_api_url ?? "").origin === issuer.origin
      } catch {
        return false
      }
    })
  )
    throw new Error("Team organization provider does not match this application")
  const instance = await read("/instance")
  if (
    instance.id !== process.env.CLERK_INSTANCE_ID ||
    instance.environment_type !== (secret.startsWith("sk_live_") ? "production" : "development")
  )
    throw new Error("Team organization provider does not match this application")
  const organization = await read(`/organizations/${encodeURIComponent(organizationId)}`)
  const memberships = (await read(
    `/organizations/${encodeURIComponent(organizationId)}/memberships?user_id=${encodeURIComponent(identity.subject)}&limit=1`
  )) as { data?: Record<string, unknown>[] }
  const member = memberships.data?.find(
    (m) => (m.public_user_data as { user_id?: string } | undefined)?.user_id === identity.subject
  )
  if (
    organization.id !== organizationId ||
    !member ||
    typeof member.id !== "string" ||
    typeof member.role !== "string" ||
    typeof member.updated_at !== "number" ||
    typeof organization.updated_at !== "number"
  )
    throw new Error("Active team membership could not be verified")
  return {
    organization: { organizationId, deleted: false, providerUpdatedAt: organization.updated_at },
    member: {
      organizationId,
      userId: identity.subject,
      membershipId: member.id,
      role: member.role,
      active: true,
      providerUpdatedAt: member.updated_at,
    },
  }
}

export const saveVerified = internalMutation({
  args: {
    organization: v.object(organizationFields),
    member: v.object(memberFields),
    teamId: v.optional(v.id("teams")),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUserOrThrow(ctx)
    const identity = await ctx.auth.getUserIdentity()
    if (
      !teamOrganizationsEnabled() ||
      user.isBanned ||
      identity?.org_id !== args.organization.organizationId ||
      args.member.userId !== user.externalId ||
      args.member.organizationId !== args.organization.organizationId
    )
      throw new Error("Team organization verification does not match this session")
    await applyOrganization(ctx, args.organization)
    await applyMember(ctx, args.member)
    const organizationId = await activeTeamOrganization(ctx, user.externalId)
    const effective = await ctx.db
      .query("teamOrganizationMembers")
      .withIndex("by_organization_user", (q) =>
        q.eq("organizationId", organizationId).eq("userId", user.externalId)
      )
      .unique()
    if (
      !effective?.active ||
      effective.membershipId !== args.member.membershipId ||
      effective.role !== args.member.role
    )
      throw new Error("Team membership changed during verification. Please retry.")
    if (args.teamId) {
      if (effective.role !== "org:admin")
        throw new Error("Only an organization admin can link an existing team")
      const team = await ctx.db.get(args.teamId)
      if (!team || team.ownerId !== user.externalId)
        throw new Error("Only the existing owner can link this team")
      if (team.clerkOrganizationId && team.clerkOrganizationId !== organizationId)
        throw new Error("This team is already linked")
      const bound = await ctx.db
        .query("teams")
        .withIndex("by_organization", (q) => q.eq("clerkOrganizationId", organizationId))
        .unique()
      if (bound && bound._id !== args.teamId)
        throw new Error("This organization already has a team")
      await ctx.db.patch(team._id, { clerkOrganizationId: organizationId, updatedAt: Date.now() })
    }
    return { organizationId }
  },
})

export const verifyActiveOrganization = action({
  args: {},
  handler: async (ctx): Promise<{ organizationId: string }> => {
    await ctx.runQuery(internal.teamOrganizations.availableAccount, {})
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new Error("Sign in to verify your organization")
    const facts = await liveOrganization(identity)
    return await ctx.runMutation(internal.teamOrganizations.saveVerified, facts)
  },
})
export const bindExisting = action({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args): Promise<{ organizationId: string }> => {
    await ctx.runQuery(internal.teamOrganizations.availableAccount, {})
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new Error("Sign in to link your team")
    const facts = await liveOrganization(identity)
    return await ctx.runMutation(internal.teamOrganizations.saveVerified, {
      ...facts,
      teamId: args.teamId,
    })
  },
})
export const capabilities = query({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args) => {
    const team = await ctx.db.get(args.teamId)
    const identity = await ctx.auth.getUserIdentity()
    return {
      canManage: identity ? await canManageTeam(ctx, team, identity.subject) : false,
      isOwner: !!identity && team?.ownerId === identity.subject,
      organizationId: team?.clerkOrganizationId ?? null,
    }
  },
})
export const managedTeams = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUserOrThrow(ctx)
    return await listManagedTeams(ctx, user.externalId)
  },
})
