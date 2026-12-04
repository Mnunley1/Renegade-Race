import { hasOutstandingSeatRefunds, hasPlannedSeatRefundDue } from "./seatRefundLiability"
import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { ErrorCode, throwError } from "./errors"
import { teamOrganizationsEnabled } from "./teamAccess"

export type SeatCapability = "manage" | "sign" | "view"
const ACCOUNT_ID = /^acct_[A-Za-z0-9]+$/

function reference(value: string, label: string) {
  if (!value.trim() || value.length > 1000) throw new Error(`${label} required`)
}

export async function requireSeatAccountAvailable(ctx: QueryCtx, subject: string) {
  const [user, deleting] = await Promise.all([
    ctx.db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", subject))
      .unique(),
    ctx.db
      .query("accountDeletionIntents")
      .withIndex("by_subject", (q) => q.eq("subject", subject))
      .unique(),
  ])
  if (deleting) throw new Error("This account is being deleted and cannot start new activity.")
  if (!user || user.isBanned) throwError(ErrorCode.FORBIDDEN, "Paid-seat account is unavailable")
  return user
}

/** Platform support authority is distinct from a Clerk organization admin role. */
export async function requireSeatOperator(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
  const claims = identity as typeof identity & {
    metadata?: { role?: string }
    publicMetadata?: { role?: string }
  }
  if (claims.metadata?.role !== "admin" && claims.publicMetadata?.role !== "admin") {
    throwError(ErrorCode.FORBIDDEN, "Platform paid-seat support access required")
  }
  await requireSeatAccountAvailable(ctx, identity.subject)
  return identity
}

export async function isSeatOperator(ctx: QueryCtx) {
  try {
    await requireSeatOperator(ctx)
    return true
  } catch {
    return false
  }
}

async function membership(ctx: QueryCtx, team: Doc<"teams">, userId: string) {
  const organizationId = team.clerkOrganizationId
  if (!organizationId) return null
  if (!teamOrganizationsEnabled()) throwError(ErrorCode.FORBIDDEN, "Verify the team organization")
  const [organization, member] = await Promise.all([
    ctx.db
      .query("teamOrganizations")
      .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
      .unique(),
    ctx.db
      .query("teamOrganizationMembers")
      .withIndex("by_organization_user", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId)
      )
      .unique(),
  ])
  if (!organization || organization.deleted || !member?.active) {
    throwError(ErrorCode.FORBIDDEN, "Verify current paid-seat team membership")
  }
  if (
    await ctx.db
      .query("teamOrganizationRevocations")
      .withIndex("by_membership", (q) => q.eq("membershipId", member.membershipId))
      .unique()
  ) {
    throwError(ErrorCode.FORBIDDEN, "Paid-seat team membership was revoked")
  }
  return member
}

export function financialAssociation(ctx: QueryCtx, teamId: Id<"teams">) {
  return ctx.db
    .query("seatFinancialAssociations")
    .withIndex("by_team", (q) => q.eq("teamId", teamId))
    .unique()
}

/** Local verified binding only. Checkout must ALSO apply provider ownership/hold guards. */
export async function requireSeatSeller(ctx: QueryCtx, teamId: Id<"teams">, hostUserId: string) {
  const [team, association] = await Promise.all([
    ctx.db.get(teamId),
    financialAssociation(ctx, teamId),
  ])
  if (
    !(team?.isActive && association) ||
    association.retiredAt !== undefined ||
    association.sellerId !== hostUserId ||
    association.teamOwnerId !== team.ownerId ||
    association.organizationId !== team.clerkOrganizationId ||
    association.verifiedStripeOwnerId !== association.sellerId
  ) {
    throwError(ErrorCode.FORBIDDEN, "A verified paid-seat seller association is required")
  }
  const seller = await requireSeatAccountAvailable(ctx, hostUserId)
  const linked = await ctx.db
    .query("users")
    .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", association.stripeAccountId))
    .unique()
  if (seller.stripeAccountId !== association.stripeAccountId || linked?._id !== seller._id) {
    throwError(ErrorCode.FORBIDDEN, "Paid-seat recipient changed; operator review required")
  }
  const sellerMember = await membership(ctx, team, hostUserId)
  if (sellerMember?.membershipId !== association.sellerMembershipId) {
    throwError(ErrorCode.FORBIDDEN, "Paid-seat seller membership changed; operator review required")
  }
  if (!team.clerkOrganizationId && team.ownerId !== hostUserId) {
    throwError(ErrorCode.FORBIDDEN, "Verify the legacy team seller")
  }
  return { team, association, seller }
}

export async function requireSeatCapability(
  ctx: QueryCtx,
  teamId: Id<"teams">,
  userId: string,
  capability: SeatCapability
) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity || identity.subject !== userId)
    throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
  const result = await requireCurrentSeatAuthority(ctx, teamId, userId, capability)
  if (result.team.clerkOrganizationId && identity.org_id !== result.team.clerkOrganizationId) {
    throwError(ErrorCode.FORBIDDEN, "Select the verified paid-seat team organization")
  }
  return result
}

/** Fresh stored authority for server-side validity checks; does not authenticate a caller. */
export async function requireCurrentSeatAuthority(
  ctx: QueryCtx,
  teamId: Id<"teams">,
  userId: string,
  capability: SeatCapability
) {
  await requireSeatAccountAvailable(ctx, userId)
  const association = await financialAssociation(ctx, teamId)
  if (!association)
    throwError(ErrorCode.FORBIDDEN, "A verified paid-seat seller association is required")
  const verified = await requireSeatSeller(ctx, teamId, association.sellerId)
  const { team } = verified
  const member = await membership(ctx, team, userId)
  if (userId === association.sellerId) return { ...verified, role: "seller" as const }
  const grant = await ctx.db
    .query("seatFinancialGrants")
    .withIndex("by_team_user", (q) => q.eq("teamId", teamId).eq("userId", userId))
    .unique()
  if (
    !(member && grant) ||
    grant.revokedAt !== undefined ||
    grant.associationId !== association._id ||
    grant.membershipId !== member.membershipId ||
    !(capability === "view" ? grant.manage || grant.sign : grant[capability])
  ) {
    throwError(ErrorCode.FORBIDDEN, "Explicit paid-seat financial authority is required")
  }
  return { ...verified, role: "delegate" as const, grant }
}

export async function isSeatCapability(
  ctx: QueryCtx,
  teamId: Id<"teams">,
  userId: string,
  capability: SeatCapability
) {
  try {
    await requireSeatCapability(ctx, teamId, userId, capability)
    return true
  } catch {
    return false
  }
}

async function requireSellerActor(ctx: QueryCtx, teamId: Id<"teams">) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
  const result = await requireSeatCapability(ctx, teamId, identity.subject, "manage")
  if (result.association.sellerId !== identity.subject) {
    throwError(ErrorCode.FORBIDDEN, "Only the verified seller may delegate financial authority")
  }
  return { ...result, identity }
}

async function audit(
  ctx: MutationCtx,
  teamId: Id<"teams">,
  actor: string,
  entry: { action: string; [key: string]: unknown }
) {
  // Existing entity category; explicit action/metadata distinguish grants from bookings.
  await ctx.db.insert("auditLogs", {
    entityType: "seat_booking",
    entityId: teamId,
    action: entry.action,
    userId: actor,
    metadata: entry,
    timestamp: Date.now(),
  })
}

/** Trusted operator path, never callable by an app user. It never clears a hold. */
export const bootstrapSeller = internalMutation({
  args: {
    teamId: v.id("teams"),
    sellerId: v.string(),
    stripeAccountId: v.string(),
    operatorId: v.string(),
    evidenceRef: v.string(),
    consentRef: v.string(),
    legalSellerName: v.string(),
    verifiedStripeOwnerId: v.string(),
  },
  handler: async (ctx, args) => {
    for (const key of ["operatorId", "evidenceRef", "consentRef", "legalSellerName"] as const)
      reference(args[key], key)
    if (!ACCOUNT_ID.test(args.stripeAccountId) || args.verifiedStripeOwnerId !== args.sellerId) {
      throwError(ErrorCode.FORBIDDEN, "Independent Stripe owner evidence must match the seller")
    }
    const team = await ctx.db.get(args.teamId)
    if (!team?.isActive) throwError(ErrorCode.NOT_FOUND, "Active team required")
    const seller = await requireSeatAccountAvailable(ctx, args.sellerId)
    const linked = await ctx.db
      .query("users")
      .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", args.stripeAccountId))
      .unique()
    if (seller.stripeAccountId !== args.stripeAccountId || linked?._id !== seller._id)
      throwError(ErrorCode.FORBIDDEN, "Unique current seller payout link required")
    const sellerMember = await membership(ctx, team, args.sellerId)
    if (!team.clerkOrganizationId && team.ownerId !== args.sellerId)
      throwError(ErrorCode.FORBIDDEN, "Verify the legacy team owner as seller")
    const existing = await financialAssociation(ctx, args.teamId)
    if (existing) {
      if (existing.retiredAt !== undefined) {
        throwError(ErrorCode.FORBIDDEN, "Retired seller associations cannot be reactivated")
      }
      if (
        existing.sellerId !== args.sellerId ||
        existing.stripeAccountId !== args.stripeAccountId ||
        existing.legalSellerName !== args.legalSellerName ||
        existing.teamOwnerId !== team.ownerId ||
        existing.organizationId !== team.clerkOrganizationId ||
        existing.sellerMembershipId !== sellerMember?.membershipId
      ) {
        throwError(
          ErrorCode.FORBIDDEN,
          "Seller association is immutable; separate recovery required"
        )
      }
      return existing._id
    }
    // Existing historical money/obligations may never be retargeted by bootstrap.
    const [bookings, offerings, cars] = await Promise.all([
      ctx.db
        .query("seatBookings")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
      ctx.db
        .query("seatOfferings")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
      ctx.db
        .query("teamCars")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
    ])
    if ([...bookings, ...offerings, ...cars].some((row) => row.hostUserId !== args.sellerId)) {
      throwError(
        ErrorCode.FORBIDDEN,
        "Existing paid-seat seller history conflicts; operator review required"
      )
    }
    const id = await ctx.db.insert("seatFinancialAssociations", {
      ...args,
      teamOwnerId: team.ownerId,
      organizationId: team.clerkOrganizationId,
      sellerMembershipId: sellerMember?.membershipId,
      createdAt: Date.now(),
    })
    await audit(ctx, args.teamId, args.operatorId, {
      action: "seat_seller_verified",
      associationId: id,
      sellerId: args.sellerId,
      stripeAccountId: args.stripeAccountId,
      evidenceRef: args.evidenceRef,
      consentRef: args.consentRef,
    })
    return id
  },
})

/** Offboarding is evidence-backed, irreversible and never releases a payment hold. */
export const retireSeller = internalMutation({
  args: {
    teamId: v.id("teams"),
    operatorId: v.string(),
    evidenceRef: v.string(),
    settlementEvidenceRef: v.string(),
  },
  handler: async (ctx, args) => {
    reference(args.operatorId, "Operator identity")
    reference(args.evidenceRef, "Retirement approval evidence")
    reference(args.settlementEvidenceRef, "Verified settlement evidence")
    const association = await financialAssociation(ctx, args.teamId)
    if (!association) throwError(ErrorCode.NOT_FOUND, "Paid-seat seller association not found")
    if (association.retiredAt !== undefined) return association._id
    const listings = await ctx.db
      .query("paidSeatListings")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .collect()
    const offers = await ctx.db
      .query("paidSeatOffers")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .collect()
    if (
      listings.some((l) => l.status !== "closed") ||
      offers.some((o) => o.status === "proposed")
    ) {
      throw new Error("Close paid-seat listings and withdraw open offers before seller retirement")
    }
    const [offerings, bookings] = await Promise.all([
      ctx.db
        .query("seatOfferings")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
      ctx.db
        .query("seatBookings")
        .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
        .collect(),
    ])
    if (offerings.some((offering) => offering.isActive)) {
      throwError(ErrorCode.FORBIDDEN, "Close active seat offerings before seller retirement")
    }
    const open = new Set(["pending", "waitlisted", "approved", "deposit_paid", "confirmed"])
    if (
      bookings.some(
        (booking) =>
          open.has(booking.status) ||
          booking.depositPaymentStatus === "pending" ||
          booking.balancePaymentStatus === "pending"
      )
    ) {
      throwError(
        ErrorCode.FORBIDDEN,
        "Resolve open seat bookings and pending payments before seller retirement"
      )
    }
    const inventoryHolds = await ctx.db
      .query("paidSeatHolds")
      .withIndex("by_team", (q) => q.eq("teamId", args.teamId))
      .collect()
    const captureReviews = await ctx.db
      .query("paidSeatCaptureReviews")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .collect()
    if (
      inventoryHolds.some(
        (h) =>
          h.status === "confirmed" ||
          h.status === "review" ||
          (h.status === "held" && h.expiresAt > Date.now())
      ) ||
      captureReviews.length
    )
      throw new Error(
        "Resolve paid-seat inventory and captured-payment review before seller retirement"
      )
    const fullAttempts = await ctx.db
      .query("paidSeatPaymentAttempts")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .collect()
    const fullPurchases = await ctx.db
      .query("paidSeatPurchases")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .first()
    const fullReview = await ctx.db
      .query("paidSeatPaymentReviews")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .first()
    const fullRefundPlan = await ctx.db
      .query("paidSeatFullRefundPlans")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .first()
    if (
      fullRefundPlan ||
      fullPurchases ||
      fullReview ||
      fullAttempts.some((a) => a.status !== "expired")
    )
      throw new Error("Resolve full-payment seat obligations before seller retirement")
    const reviews = await ctx.db
      .query("seatSettlementReviews")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .collect()
    const attempts = await ctx.db
      .query("seatRefundAttempts")
      .withIndex("by_seller", (q) => q.eq("sellerId", association.sellerId))
      .collect()
    if (
      reviews.some((r) => r.status === "held") ||
      hasOutstandingSeatRefunds(attempts) ||
      bookings.some(hasPlannedSeatRefundDue)
    )
      throw new Error("Resolve seat refund settlement before seller retirement")
    const operation = await ctx.db
      .query("accountOperations")
      .withIndex("by_subject", (q) => q.eq("subject", association.sellerId))
      .filter((q) => q.eq(q.field("status"), "active"))
      .first()
    if (operation)
      throwError(ErrorCode.FORBIDDEN, "Resolve active account operations before seller retirement")
    // Provider refunds/disputes may outlive local booking states. The trusted
    // operator must verify those final outcomes and provide restricted evidence.
    const retiredAt = Date.now()
    await ctx.db.patch(association._id, { retiredAt, retirementEvidenceRef: args.evidenceRef })
    await audit(ctx, args.teamId, args.operatorId, {
      action: "seat_seller_retired",
      associationId: association._id,
      sellerId: association.sellerId,
      evidenceRef: args.evidenceRef,
      settlementEvidenceRef: args.settlementEvidenceRef,
    })
    return association._id
  },
})

export const grantCapabilities = mutation({
  args: {
    teamId: v.id("teams"),
    userId: v.string(),
    manage: v.boolean(),
    sign: v.boolean(),
    evidenceRef: v.string(),
  },
  handler: async (ctx, args) => {
    reference(args.evidenceRef, "Delegation evidence")
    if (!(args.manage || args.sign))
      throw new Error("At least one explicit financial capability required")
    const { team, association, identity } = await requireSellerActor(ctx, args.teamId)
    if (args.userId === association.sellerId)
      throw new Error("The verified seller does not require a delegate grant")
    await requireSeatAccountAvailable(ctx, args.userId)
    const member = await membership(ctx, team, args.userId)
    if (!member) throwError(ErrorCode.FORBIDDEN, "Delegates require a verified team organization")
    const previous = await ctx.db
      .query("seatFinancialGrants")
      .withIndex("by_team_user", (q) => q.eq("teamId", args.teamId).eq("userId", args.userId))
      .unique()
    const now = Date.now()
    const data = {
      teamId: args.teamId,
      userId: args.userId,
      associationId: association._id,
      membershipId: member.membershipId,
      manage: args.manage,
      sign: args.sign,
      grantedBy: identity.subject,
      revision: (previous?.revision ?? 0) + 1,
      evidenceRef: args.evidenceRef,
      updatedAt: now,
      revokedAt: undefined,
      revocationReason: undefined,
    }
    let id: Id<"seatFinancialGrants">
    if (previous) {
      await ctx.db.patch(previous._id, data)
      id = previous._id
    } else {
      id = await ctx.db.insert("seatFinancialGrants", { ...data, createdAt: now })
    }
    await audit(ctx, args.teamId, identity.subject, {
      action: "seat_capabilities_granted",
      grantId: id,
      associationId: association._id,
      userId: args.userId,
      manage: args.manage,
      sign: args.sign,
      membershipId: member.membershipId,
      evidenceRef: args.evidenceRef,
      previous: previous
        ? { manage: previous.manage, sign: previous.sign, revokedAt: previous.revokedAt }
        : null,
    })
    return id
  },
})

export const revokeCapabilities = mutation({
  args: { teamId: v.id("teams"), userId: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    reference(args.reason, "Revocation reason")
    const { association, identity } = await requireSellerActor(ctx, args.teamId)
    const grant = await ctx.db
      .query("seatFinancialGrants")
      .withIndex("by_team_user", (q) => q.eq("teamId", args.teamId).eq("userId", args.userId))
      .unique()
    if (!grant || grant.revokedAt !== undefined) return
    await ctx.db.patch(grant._id, {
      revokedAt: Date.now(),
      revision: (grant.revision ?? 0) + 1,
      revocationReason: args.reason,
      updatedAt: Date.now(),
    })
    await audit(ctx, args.teamId, identity.subject, {
      action: "seat_capabilities_revoked",
      grantId: grant._id,
      associationId: association._id,
      userId: args.userId,
      reason: args.reason,
    })
  },
})

export const getCapabilities = query({
  args: { teamId: v.id("teams") },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throwError(ErrorCode.AUTH_REQUIRED, "Not authenticated")
    return {
      manage: await isSeatCapability(ctx, args.teamId, identity.subject, "manage"),
      sign: await isSeatCapability(ctx, args.teamId, identity.subject, "sign"),
      view: await isSeatCapability(ctx, args.teamId, identity.subject, "view"),
    }
  },
})
