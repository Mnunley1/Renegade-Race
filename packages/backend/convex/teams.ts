import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { requirePublicMediaFields } from "./r2"
import { activeTeamOrganization, requireTeamAccess } from "./teamAccess"
import { getCurrentUserOrThrow } from "./users"

export const create = mutation({
  args: {
    linkOrganization: v.optional(v.boolean()),
    name: v.string(),
    description: v.string(),
    logoUrl: v.optional(v.string()),
    logoR2Key: v.optional(v.string()),
    location: v.string(),
    racingType: v.optional(
      v.union(v.literal("real-world"), v.literal("sim-racing"), v.literal("both"))
    ),
    simRacingPlatforms: v.optional(v.array(v.string())),
    specialties: v.array(v.string()),
    availableSeats: v.number(),
    requirements: v.array(v.string()),
    contactInfo: v.object({
      phone: v.optional(v.string()),
      email: v.optional(v.string()),
      website: v.optional(v.string()),
    }),
    socialLinks: v.optional(
      v.object({
        instagram: v.optional(v.string()),
        twitter: v.optional(v.string()),
        facebook: v.optional(v.string()),
        linkedin: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUserOrThrow(ctx)
    await requirePublicMediaFields(ctx, user, {
      kind: "general",
      key: args.logoR2Key,
      url: args.logoUrl,
    })

    const { linkOrganization, ...profile } = args
    const clerkOrganizationId = linkOrganization
      ? await activeTeamOrganization(ctx, user.externalId)
      : undefined
    if (clerkOrganizationId) {
      const linked = await ctx.db
        .query("teams")
        .withIndex("by_organization", (q) => q.eq("clerkOrganizationId", clerkOrganizationId))
        .first()
      if (linked) throw new Error("This organization already has a team profile")
    }
    const teamId = await ctx.db.insert("teams", {
      ...profile,
      clerkOrganizationId,
      ownerId: user.externalId,
      isActive: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    // Update user type to include team
    await ctx.db.patch(user._id, {
      userType: user.userType === "driver" ? "both" : "team",
    })

    return teamId
  },
})

export const update = mutation({
  args: {
    teamId: v.id("teams"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    logoR2Key: v.optional(v.string()),
    location: v.optional(v.string()),
    racingType: v.optional(
      v.union(v.literal("real-world"), v.literal("sim-racing"), v.literal("both"))
    ),
    simRacingPlatforms: v.optional(v.array(v.string())),
    specialties: v.optional(v.array(v.string())),
    availableSeats: v.optional(v.number()),
    requirements: v.optional(v.array(v.string())),
    contactInfo: v.optional(
      v.object({
        phone: v.optional(v.string()),
        email: v.optional(v.string()),
        website: v.optional(v.string()),
      })
    ),
    socialLinks: v.optional(
      v.object({
        instagram: v.optional(v.string()),
        twitter: v.optional(v.string()),
        facebook: v.optional(v.string()),
        linkedin: v.optional(v.string()),
      })
    ),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await getCurrentUserOrThrow(ctx)
    const { teamId, ...updates } = args

    const team = await requireTeamAccess(ctx, teamId, user.externalId)

    await requirePublicMediaFields(ctx, user, {
      kind: "general",
      key: args.logoR2Key,
      url: args.logoUrl,
      previous: { key: team.logoR2Key, url: team.logoUrl },
    })

    await ctx.db.patch(teamId, {
      ...updates,
      updatedAt: Date.now(),
    })

    return teamId
  },
})

export const list = query({
  args: {
    location: v.optional(v.string()),
    racingType: v.optional(
      v.union(v.literal("real-world"), v.literal("sim-racing"), v.literal("both"))
    ),
    specialties: v.optional(v.array(v.string())),
    availableSeats: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    let teamsQuery = ctx.db.query("teams").withIndex("by_active", (q) => q.eq("isActive", true))

    if (args.location) {
      teamsQuery = teamsQuery.filter((q) => q.eq(q.field("location"), args.location))
    }

    if (args.racingType) {
      teamsQuery = teamsQuery.filter((q) =>
        q.or(q.eq(q.field("racingType"), args.racingType), q.eq(q.field("racingType"), "both"))
      )
    }

    if (typeof args.availableSeats === "number") {
      const seats = args.availableSeats // Type guard narrows to number
      teamsQuery = teamsQuery.filter((q) => q.gte(q.field("availableSeats"), seats))
    }

    const teams = await teamsQuery.collect()

    // Filter by specialties if specified
    if (args.specialties && args.specialties.length > 0) {
      return teams.filter((team) =>
        args.specialties?.some((specialty) => team.specialties.includes(specialty))
      )
    }

    return teams
  },
})

export const getById = query({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args) => await ctx.db.get(args.teamId),
})

export const getByOwner = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUserOrThrow(ctx)
    return await ctx.db
      .query("teams")
      .withIndex("by_owner", (q) => q.eq("ownerId", user.externalId))
      .collect()
  },
})

export const deleteTeam = mutation({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args) => {
    const user = await getCurrentUserOrThrow(ctx)
    const team = await ctx.db.get(args.teamId)

    if (!team || team.ownerId !== user.externalId) {
      throw new Error("Not authorized to delete this team")
    }

    if (team.clerkOrganizationId) {
      throw new Error("Organization-linked teams must be deactivated to preserve team history")
    }
    const financial = await ctx.db
      .query("seatFinancialAssociations")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .first()
    const bookings = await ctx.db
      .query("seatBookings")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .first()
    if (financial || bookings)
      throw new Error("Deactivate this team to preserve paid-seat financial history")
    await ctx.db.delete(args.teamId)
    return true
  },
})

export const getSimilar = query({
  args: {
    teamId: v.id("teams"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const team = await ctx.db.get(args.teamId)
    if (!team) return []

    const allTeams = await ctx.db
      .query("teams")
      .filter((q) => q.and(q.neq(q.field("_id"), args.teamId), q.eq(q.field("isActive"), true)))
      .take(50)

    const scored = allTeams.map((t) => {
      let score = 0
      if (t.racingType === team.racingType) score += 2
      if (t.location === team.location) score += 2
      for (const spec of t.specialties) {
        if (team.specialties.includes(spec)) score += 1
      }
      return { ...t, score }
    })

    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, args.limit || 3).filter((t) => t.score > 0)
  },
})
