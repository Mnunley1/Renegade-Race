import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

export function teamOrganizationsEnabled() {
  return process.env.TEAM_ORGANIZATIONS_ENABLED === "true"
}

export async function teamOrganizationIdentity(ctx: QueryCtx, userId: string) {
  if (!teamOrganizationsEnabled()) throw new Error("Team organizations are not enabled")
  const identity = await ctx.auth.getUserIdentity()
  if (identity?.subject !== userId || typeof identity.org_id !== "string" || !identity.org_id)
    throw new Error("Select a verified team organization")
  return { identity, organizationId: identity.org_id }
}

async function availableAccount(ctx: QueryCtx, userId: string) {
  const user = await ctx.db
    .query("users")
    .withIndex("by_external_id", (q) => q.eq("externalId", userId))
    .unique()
  const deleting = await ctx.db
    .query("accountDeletionIntents")
    .withIndex("by_subject", (q) => q.eq("subject", userId))
    .first()
  return !!user && !user.isBanned && !deleting
}

export async function activeTeamOrganization(ctx: QueryCtx, userId: string) {
  const { organizationId } = await teamOrganizationIdentity(ctx, userId)
  const organization = await ctx.db
    .query("teamOrganizations")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .unique()
  const member = await ctx.db
    .query("teamOrganizationMembers")
    .withIndex("by_organization_user", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId)
    )
    .unique()
  if (
    !organization ||
    organization.deleted ||
    !member?.active ||
    !(await availableAccount(ctx, userId))
  )
    throw new Error("Verify your active team organization membership")
  return organizationId
}

/** Nonfinancial team tools only. Never use this helper for paid seats or messages. */
export async function canManageTeam(ctx: QueryCtx, team: Doc<"teams"> | null, userId: string) {
  const identity = await ctx.auth.getUserIdentity()
  if (!team || identity?.subject !== userId || !(await availableAccount(ctx, userId))) return false
  if (!team.clerkOrganizationId) return team.ownerId === userId
  try {
    return (await activeTeamOrganization(ctx, userId)) === team.clerkOrganizationId
  } catch {
    return false
  }
}

export async function requireTeamAccess(ctx: QueryCtx, teamId: Id<"teams">, userId: string) {
  const team = await ctx.db.get(teamId)
  if (!(team && (await canManageTeam(ctx, team, userId))))
    throw new Error("Not authorized to manage this team")
  return team
}

export async function listManagedTeams(ctx: QueryCtx, userId: string) {
  const identity = await ctx.auth.getUserIdentity()
  if (identity?.subject !== userId || !(await availableAccount(ctx, userId))) return []
  const owned = await ctx.db
    .query("teams")
    .withIndex("by_owner", (q) => q.eq("ownerId", userId))
    .order("desc")
    .take(100)
  let organizationTeams: Doc<"teams">[] = []
  try {
    const organizationId = await activeTeamOrganization(ctx, userId)
    organizationTeams = await ctx.db
      .query("teams")
      .withIndex("by_organization", (q) => q.eq("clerkOrganizationId", organizationId))
      .order("desc")
      .take(100)
  } catch {
    /* Personal mode retains only legacy owner-managed teams. */
  }
  return [...owned.filter((t) => !t.clerkOrganizationId), ...organizationTeams]
    .sort((a, b) => b._creationTime - a._creationTime)
    .slice(0, 100)
}
