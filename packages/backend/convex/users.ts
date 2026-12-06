import type { UserJSON } from "@clerk/backend"
import { type Validator, v } from "convex/values"
import { internal } from "./_generated/api"
import {
  type ActionCtx,
  action,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server"
import { additionalDeletionBlockers } from "./accountDeletionChecks"
import { assertAccountsAvailable, deletionIntent } from "./accountDeletionGuards"
import { deletionProvider } from "./clerkDeletion"
import { getWelcomeEmailTemplate, sendTransactionalEmail } from "./emails"
import { recoveryCase } from "./payoutRecovery"
import { isEarlyAdopterPromoActive, resolvePlatformFeePercentage } from "./pricing"
import { clearDraftUploads, requireDraftUpload, requireProfileUpload } from "./r2"
import { rentalPricingUnitForWrite } from "./rentalPricingUnits"
import { retrieveLinkedConnectAccount } from "./stripeOwnership"
import { accountRevocation } from "./stripeRevocations"
import {
  NULLISH_NAME_RE,
  publicAuthorProfile,
  publicDisplayName,
  publicUserProfile,
} from "./userProfile"
import { requireVehicleYear } from "./vehicleYear"

type EarlyAdopterGrant = {
  isEarlyAdopter: true
  platformFeeCapPercentage: number
  earlyAdopterGrantedAt: number
}

/** Fields to stamp on a new user when the early-adopter promo window is active. */
async function earlyAdopterGrantIfPromoActive(
  ctx: MutationCtx
): Promise<EarlyAdopterGrant | Record<string, never>> {
  const settings = await ctx.db
    .query("platformSettings")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .first()
  if (!isEarlyAdopterPromoActive(settings)) {
    return {}
  }
  const now = Date.now()
  return {
    isEarlyAdopter: true,
    platformFeeCapPercentage: settings?.earlyAdopterFeeCapPercentage ?? 3,
    earlyAdopterGrantedAt: now,
  }
}

export const current = query({
  args: {},
  handler: async (ctx) => await getCurrentUser(ctx),
})

/** Provider-facing fee summary for host/coach portals. */
export const getMyPlatformFee = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx)
    if (!user) return null

    const settings = await ctx.db
      .query("platformSettings")
      .withIndex("by_active", (q) => q.eq("isActive", true))
      .first()
    const globalFeePercentage = settings?.platformFeePercentage ?? 5
    const effectiveFeePercentage = resolvePlatformFeePercentage(
      globalFeePercentage,
      user.platformFeeCapPercentage
    )

    return {
      isEarlyAdopter: user.isEarlyAdopter === true,
      platformFeeCapPercentage: user.platformFeeCapPercentage ?? null,
      globalFeePercentage,
      effectiveFeePercentage,
    }
  },
})

export const getByExternalId = query({
  args: { externalId: v.string() },
  handler: async (ctx, { externalId }) => {
    const user = await userByExternalId(ctx, externalId)
    const profile = publicUserProfile(user)
    if (!profile) return null
    // The deployed settings page uses this field to load the caller's billing settings.
    const identity = await ctx.auth.getUserIdentity()
    return {
      ...profile,
      ...(identity?.subject === externalId ? { stripeCustomerId: user?.stripeCustomerId } : {}),
    }
  },
})

// Public author pages never include self-only billing or private account fields.
export const getPublicProfile = query({
  args: { externalId: v.string() },
  handler: (ctx, { externalId }) => publicAuthorProfile(ctx, externalId),
})

export const getByExternalIdInternal = internalQuery({
  args: { externalId: v.string() },
  handler: (ctx, { externalId }) => userByExternalId(ctx, externalId),
})

export const searchForInvoiceRecipients = query({
  args: {
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return []
    }

    const search = (args.search || "").trim().toLowerCase()
    const limit = Math.max(0, Math.min(args.limit ?? 25, 50))
    const users = await ctx.db.query("users").take(200)

    return users
      .filter((user) => user.externalId !== identity.subject)
      .filter((user) => {
        if (!search) return true
        return (
          publicDisplayName(user).toLowerCase().includes(search) ||
          user.email?.trim().toLowerCase() === search ||
          user.externalId.toLowerCase().includes(search)
        )
      })
      .slice(0, limit)
      .map((user) => ({
        externalId: user.externalId,
        name: publicDisplayName(user),
        email: search && user.email?.trim().toLowerCase() === search ? user.email : undefined,
        profileImage: user.profileImage,
        profileImageR2Key: user.profileImageR2Key,
      }))
  },
})

// Get user by Convex document ID (for public profile pages)
export const getById = query({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => publicUserProfile(await ctx.db.get(userId)),
})

function isPlaceholderUserName(name: string | null | undefined): boolean {
  const trimmed = name?.trim() ?? ""
  if (!trimmed) return true
  const lower = trimmed.toLowerCase()
  return (
    lower === "unknown user" ||
    lower === "null" ||
    lower === "undefined" ||
    NULLISH_NAME_RE.test(trimmed)
  )
}

/** Build a display name from Clerk parts — never stringifies null into "null null". */
function displayNameFromClerkParts(
  firstName: string | null | undefined,
  lastName: string | null | undefined
): string {
  return [firstName, lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0 && !isPlaceholderUserName(part))
    .join(" ")
}

export const upsertFromClerk = internalMutation({
  args: { data: v.any() as Validator<UserJSON> }, // no runtime validation, trust Clerk
  async handler(ctx, { data }) {
    if (await deletionIntent(ctx, data.id)) return
    const userData = data as UserJSON // Type assertion for Clerk data
    const user = await userByExternalId(ctx, data.id)
    const isNewUser = user === null
    const nameFromClerk = displayNameFromClerkParts(userData.first_name, userData.last_name)
    const userEmail = userData.email_addresses?.[0]?.email_address
    const fallbackName = userEmail || "Unknown User"

    if (isNewUser) {
      const userName = nameFromClerk || fallbackName
      const earlyAdopter = await earlyAdopterGrantIfPromoActive(ctx)
      await ctx.db.insert("users", {
        externalId: data.id,
        name: userName,
        email: userEmail,
        ...earlyAdopter,
      })

      // Send welcome email to new user
      if (userEmail) {
        try {
          const template = getWelcomeEmailTemplate(userName)
          await sendTransactionalEmail(ctx, userEmail, template)
        } catch (error) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { logError } = require("./logger")
          logError(error, "Failed to send welcome email")
          // Don't fail the mutation if email fails
        }
      }
    } else {
      // Only overwrite name when Clerk has real name parts, or the stored name is a placeholder.
      const updates: { name?: string; email?: string } = {
        email: userEmail || user.email,
      }
      if (nameFromClerk) {
        updates.name = nameFromClerk
      } else if (isPlaceholderUserName(user.name)) {
        updates.name = fallbackName
      }
      await ctx.db.patch(user._id, updates)
    }
  },
})

async function stripeDeletionBlocker(ctx: ActionCtx, stripeAccountId: string, clerkUserId: string) {
  const unverified =
    "Unable to verify your Stripe account balance. Please try again later or contact support."
  try {
    const secretKey = process.env.STRIPE_SECRET_KEY
    if (!secretKey) throw new Error("Stripe is not configured")

    const { default: Stripe } = await import("stripe")
    const stripe = new Stripe(secretKey, { apiVersion: "2025-08-27.basil" })
    const account = await retrieveLinkedConnectAccount(ctx, stripe, stripeAccountId, clerkUserId)
    const balance = await stripe.balance.retrieve({ stripeAccount: stripeAccountId })
    const balances = [
      ...balance.pending,
      ...balance.available,
      ...(balance.connect_reserved ?? []),
      ...(balance.refund_and_dispute_prefunding?.available ?? []),
      ...(balance.refund_and_dispute_prefunding?.pending ?? []),
    ]
    if (account.metadata?.renegadeUserId !== clerkUserId) {
      return balances.some((entry) => entry.amount !== 0) ? unverified : null
    }
    if (balances.some((entry) => entry.amount !== 0)) {
      return "Please resolve all Stripe balances and payouts before deleting your account."
    }
    return null
  } catch {
    return unverified
  }
}

async function rentalDeletionBlockers(ctx: QueryCtx, clerkUserId: string): Promise<string[]> {
  const today = new Date().toISOString().slice(0, 10)
  const bookings = ctx.db.query("reservations")
  const byRenter = bookings.withIndex("by_renter", (q) => q.eq("renterId", clerkUserId))
  const byHost = ctx.db
    .query("reservations")
    .withIndex("by_owner", (q) => q.eq("ownerId", clerkUserId))
  const [renterCount, hostCount] = await Promise.all(
    [byRenter, byHost].map(async (indexed) => {
      const active = await indexed
        .filter((q) =>
          q.or(
            // Approval remains payable until explicitly resolved, even after the rental date.
            q.eq(q.field("status"), "approved"),
            q.eq(q.field("status"), "confirmed"),
            q.and(q.gte(q.field("endDate"), today), q.eq(q.field("status"), "pending"))
          )
        )
        .collect()
      return active.length
    })
  )
  const blockers: string[] = []
  const settlementHolds = await Promise.all([
    ctx.db
      .query("rentalSettlementReviews")
      .withIndex("by_renter_status", (q) => q.eq("renterId", clerkUserId).eq("status", "held"))
      .first(),
    ctx.db
      .query("rentalSettlementReviews")
      .withIndex("by_owner_status", (q) => q.eq("ownerId", clerkUserId).eq("status", "held"))
      .first(),
  ])
  if (settlementHolds.some(Boolean))
    blockers.push("Rental refund settlement requires operator review before deleting your account.")
  if (renterCount)
    blockers.push(`${renterCount} active booking(s) as a renter. Please cancel them first.`)
  if (hostCount) blockers.push(`${hostCount} active reservation(s) on your vehicles.`)
  // Payment settlement can outlive the booking date or cancellation. Inspect the
  // financial records directly, including attempts not linked by reservation.paymentId.
  const unsettledPayments = await Promise.all(
    [
      ctx.db.query("payments").withIndex("by_renter", (q) => q.eq("renterId", clerkUserId)),
      ctx.db.query("payments").withIndex("by_owner", (q) => q.eq("ownerId", clerkUserId)),
    ].map((indexed) =>
      indexed
        .filter((q) =>
          q.or(q.eq(q.field("status"), "pending"), q.eq(q.field("status"), "processing"))
        )
        .first()
    )
  )
  if (unsettledPayments.some((payment) => payment !== null)) {
    blockers.push(
      "Rental payments are still pending or processing. Please wait for them to resolve before deleting your account."
    )
  }
  return [...blockers, ...(await additionalDeletionBlockers(ctx, clerkUserId))]
}

export const getRentalDeletionBlockers = internalQuery({
  args: { clerkUserId: v.string() },
  handler: (ctx, { clerkUserId }) => rentalDeletionBlockers(ctx, clerkUserId),
})

type DeletionEligibility = { canDelete: boolean; reason?: string; blockingFactors: string[] }

async function deletionEligibility(
  ctx: ActionCtx,
  clerkUserId: string,
  stripeAccountId?: string
): Promise<DeletionEligibility> {
  const blockingFactors = await ctx.runQuery(internal.users.getRentalDeletionBlockers, {
    clerkUserId,
  })
  if (stripeAccountId) {
    const blocker = await stripeDeletionBlocker(ctx, stripeAccountId, clerkUserId)
    if (blocker) blockingFactors.push(blocker)
  }
  return blockingFactors.length
    ? {
        canDelete: false,
        reason: `Cannot delete account: ${blockingFactors.join(" ")}`,
        blockingFactors,
      }
    : { canDelete: true, blockingFactors }
}

// Existing clients can pass their own Clerk ID. The authenticated subject is authoritative.
export const checkUserDeletionEligibility = action({
  args: { clerkUserId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<DeletionEligibility> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new Error("Not authenticated")
    if (args.clerkUserId !== undefined && args.clerkUserId !== identity.subject) {
      throw new Error("Not authorized to check another user's deletion eligibility")
    }
    const user = await ctx.runQuery(internal.users.getByExternalIdInternal, {
      externalId: identity.subject,
    })
    if (!user) return { canDelete: true, blockingFactors: [] }
    return await deletionEligibility(ctx, identity.subject, user.stripeAccountId)
  },
})

// The local eligibility check and durable subject lock share one transaction.
// External Stripe balance reads happen after locking; no new obligation may race them.
export const beginAccountDeletion = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) => {
    const existing = await deletionIntent(ctx, subject)
    if (existing) return existing
    const blockers = await rentalDeletionBlockers(ctx, subject)
    if (blockers.length) throw new Error(`Cannot delete account: ${blockers.join(" ")}`)
    const now = Date.now()
    const id = await ctx.db.insert("accountDeletionIntents", {
      subject,
      status: "locked",
      createdAt: now,
      updatedAt: now,
    })
    await ctx.scheduler.runAfter(2 * 60_000, internal.users.reconcileAccountDeletion, {
      subject,
      attempt: 0,
    })
    await ctx.db.insert("auditLogs", {
      entityType: "user",
      entityId: subject,
      action: "deletion_requested",
      userId: subject,
      timestamp: now,
    })
    return (await ctx.db.get(id))!
  },
})

export const noteDeletionFailure = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) => {
    const intent = await deletionIntent(ctx, subject)
    if (intent?.status === "locked")
      await ctx.db.patch(intent._id, { lastFailure: "provider_unconfirmed", updatedAt: Date.now() })
  },
})

// Recovery only reads the exact provider subject of an existing durable intent.
// It never starts deletion of an arbitrary identity or depends on a live user JWT.
export const reconcileAccountDeletion = internalAction({
  args: { subject: v.string(), attempt: v.optional(v.number()) },
  handler: async (ctx, { subject, attempt = 0 }): Promise<void> => {
    const intent = await ctx.runQuery(internal.users.getDeletionIntent, { subject })
    if (!intent || intent.status === "completed") return
    try {
      const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN || process.env.CLERK_FRONTEND_API_URL || ""
      const provider = await deletionProvider({ subject, issuer })
      if (await provider.exists()) return
      await ctx.runMutation(internal.users.confirmProviderDeletion, { subject })
      await ctx.runAction(internal.users.performUserDeletionWithChecks, { clerkUserId: subject })
    } catch {
      await ctx.runMutation(internal.users.noteDeletionFailure, { subject })
      if (attempt < 2)
        await ctx.scheduler.runAfter(
          (attempt + 1) * 10 * 60_000,
          internal.users.reconcileAccountDeletion,
          { subject, attempt: attempt + 1 }
        )
    }
  },
})

export const confirmProviderDeletion = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) => {
    const intent = await deletionIntent(ctx, subject)
    if (intent?.status === "completed") return
    const now = Date.now()
    if (intent)
      await ctx.db.patch(intent._id, {
        status: "provider_deleted",
        providerDeletedAt: now,
        updatedAt: now,
      })
    else
      await ctx.db.insert("accountDeletionIntents", {
        subject,
        status: "provider_deleted",
        providerDeletedAt: now,
        createdAt: now,
        updatedAt: now,
      })
  },
})

export const requestAccountDeletion = action({
  args: { reauthToken: v.string() },
  handler: async (
    ctx,
    { reauthToken }
  ): Promise<
    | { deleted: true; cleanupPending: boolean }
    | {
        clerk_error: {
          type: "forbidden"
          reason: "reverification-error"
          metadata: { reverification: { level: "second_factor"; afterMinutes: number } }
        }
      }
  > => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new Error("Not authenticated")
    // Verify exact provider/issuer binding before creating an otherwise durable lock.
    const provider = await deletionProvider(identity)
    if (!(await provider.verifyRecentAuthentication(reauthToken)))
      return {
        clerk_error: {
          type: "forbidden",
          reason: "reverification-error",
          metadata: { reverification: { level: "second_factor", afterMinutes: 10 } },
        },
      }
    const intent = await ctx.runMutation(internal.users.beginAccountDeletion, {
      subject: identity.subject,
    })
    if (intent.status === "completed") return { deleted: true, cleanupPending: false }
    let providerConfirmed = intent.status === "provider_deleted"
    try {
      if (intent.status === "locked") {
        // An absent exact subject is authoritative confirmation after a lost response.
        if (await provider.exists()) {
          const user = await ctx.runQuery(internal.users.getByExternalIdInternal, {
            externalId: identity.subject,
          })
          const eligibility = await deletionEligibility(
            ctx,
            identity.subject,
            user?.stripeAccountId
          )
          if (!eligibility.canDelete) throw new Error(eligibility.reason)
          await provider.delete()
          if (await provider.exists())
            throw new Error("Account deletion is not confirmed. Please retry.")
        }
        await ctx.runMutation(internal.users.confirmProviderDeletion, { subject: identity.subject })
        providerConfirmed = true
      }
      await ctx.runAction(internal.users.performUserDeletionWithChecks, {
        clerkUserId: identity.subject,
      })
      return { deleted: true, cleanupPending: false }
    } catch (error) {
      await ctx.runMutation(internal.users.noteDeletionFailure, { subject: identity.subject })
      if (providerConfirmed) {
        await ctx.scheduler.runAfter(2 * 60_000, internal.users.reconcileAccountDeletion, {
          subject: identity.subject,
          attempt: 0,
        })
        return { deleted: true, cleanupPending: true }
      }
      throw error
    }
  },
})

// Provider confirmation (BAPI or signed user.deleted) is required for cleanup.
export const performUserDeletionWithChecks = internalAction({
  args: { clerkUserId: v.string() },
  handler: async (ctx, { clerkUserId }): Promise<void> => {
    const intent = await ctx.runQuery(internal.users.getDeletionIntent, { subject: clerkUserId })
    if (!intent || intent.status === "locked") throw new Error("Provider deletion is not confirmed")
    if (intent.status === "completed") return
    const user = await ctx.runQuery(internal.users.getByExternalIdInternal, {
      externalId: clerkUserId,
    })
    if (!user) {
      await ctx.runMutation(internal.users.finishAccountDeletion, { subject: clerkUserId })
      return
    }
    const eligibility = await deletionEligibility(ctx, clerkUserId, user.stripeAccountId)
    if (!eligibility.canDelete) throw new Error(eligibility.reason)
    await ctx.runMutation(internal.users.performUserDeletion, {
      userId: user._id,
      clerkUserId,
      checkedStripeAccountId: user.stripeAccountId,
    })
  },
})

export const getDeletionIntent = internalQuery({
  args: { subject: v.string() },
  handler: (ctx, { subject }) => deletionIntent(ctx, subject),
})

export const finishAccountDeletion = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) => {
    const intent = await deletionIntent(ctx, subject)
    if (!intent || intent.status === "locked") throw new Error("Provider deletion is not confirmed")
    await ctx.db.patch(intent._id, {
      status: "completed",
      completedAt: Date.now(),
      updatedAt: Date.now(),
    })
  },
})

export const performUserDeletion = internalMutation({
  args: {
    userId: v.id("users"),
    clerkUserId: v.string(),
    checkedStripeAccountId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const intent = await deletionIntent(ctx, args.clerkUserId)
    if (!intent || intent.status === "locked") throw new Error("Provider deletion is not confirmed")
    const user = await ctx.db.get(args.userId)
    if (!user) return
    if (
      user.externalId !== args.clerkUserId ||
      user.stripeAccountId !== args.checkedStripeAccountId
    ) {
      throw new Error(
        "Account changed while verifying deletion eligibility. Retry the deletion check."
      )
    }
    // Recheck local obligations inside the deletion transaction after external Stripe I/O.
    const blockers = await rentalDeletionBlockers(ctx, args.clerkUserId)
    if (blockers.length) throw new Error(`Cannot delete account: ${blockers.join(" ")}`)
    // Keep the financial actor and provider IDs for late signed settlement events.
    // The tombstone prevents resurrection; private profile fields are removed.
    await ctx.db.replace(user._id, {
      externalId: user.externalId,
      name: "Deleted user",
      stripeAccountId: user.stripeAccountId,
      stripeAccountStatus: user.stripeAccountStatus,
      stripeCustomerId: user.stripeCustomerId,
    })
    await ctx.db.patch(intent._id, {
      status: "completed",
      completedAt: Date.now(),
      updatedAt: Date.now(),
    })
  },
})

export const updateProfileImage = mutation({
  args: {
    r2Key: v.optional(v.string()), // R2 object key (preferred)
    storageId: v.optional(v.id("_storage")), // Retained to give legacy clients a re-upload error.
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    // Legacy blobs have no server-proven uploader. Keep existing profile URLs
    // readable, but never publish a new URL from an arbitrary storage ID.
    if (args.storageId) {
      throw new Error("Legacy storage is unavailable for profile use; upload a new profile photo")
    }
    if (!args.r2Key) {
      throw new Error("A profile photo upload is required")
    }

    const userId = identity.subject

    // Get or create user
    let user = await userByExternalId(ctx, userId)
    if (!user) {
      // Create user if they don't exist
      const earlyAdopter = await earlyAdopterGrantIfPromoActive(ctx)
      const userData = {
        externalId: userId,
        name: identity.name || identity.email || "Unknown User",
        email: identity.email,
        ...earlyAdopter,
      }
      const newUserId = await ctx.db.insert("users", userData)
      user = await ctx.db.get(newUserId)
    }

    if (!user) {
      throw new Error("Failed to create or retrieve user")
    }

    await requireProfileUpload(ctx, user, args.r2Key)
    await ctx.db.patch(user._id, { profileImageR2Key: args.r2Key })

    return user._id
  },
})

export const updateProfile = mutation({
  args: {
    name: v.string(),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    interests: v.optional(v.array(v.string())),
    bio: v.optional(v.string()),
    location: v.optional(v.string()),
    experience: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const userId = identity.subject

    // Get or create user
    let user = await userByExternalId(ctx, userId)
    if (!user) {
      // Create user if they don't exist
      const earlyAdopter = await earlyAdopterGrantIfPromoActive(ctx)
      const userData = {
        externalId: userId,
        name: args.name || identity.name || identity.email || "Unknown User",
        email: args.email || identity.email,
        phone: args.phone,
        interests: args.interests,
        bio: args.bio,
        location: args.location,
        experience: args.experience,
        ...earlyAdopter,
      }
      const newUserId = await ctx.db.insert("users", userData)
      user = await ctx.db.get(newUserId)
    }

    if (!user) {
      throw new Error("Failed to create or retrieve user")
    }

    await ctx.db.patch(user._id, {
      name: args.name,
      email: args.email,
      phone: args.phone,
      interests: args.interests,
      bio: args.bio,
      location: args.location,
      experience: args.experience,
    })

    return user._id
  },
})

// Update notification preferences
export const updateNotificationPreferences = mutation({
  args: {
    preferences: v.object({
      reservationUpdates: v.boolean(),
      messages: v.boolean(),
      reviewsAndRatings: v.boolean(),
      paymentUpdates: v.boolean(),
      marketing: v.boolean(),
    }),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    await ctx.db.patch(user._id, {
      notificationPreferences: args.preferences,
    })

    return user._id
  },
})

// Get notification preferences for current user
export const getNotificationPreferences = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return null
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      return null
    }

    // Return default preferences if none set
    return (
      user.notificationPreferences || {
        reservationUpdates: true,
        messages: true,
        reviewsAndRatings: true,
        paymentUpdates: true,
        marketing: false,
      }
    )
  },
})

// Replacing an unclaimed legacy account is safe only before any checkout was opened.
async function hasPayoutHistory(ctx: QueryCtx, userId: string): Promise<boolean> {
  const records = await Promise.all([
    ctx.db
      .query("payments")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .first(),
    ctx.db
      .query("coachingBookings")
      .withIndex("by_coach_user", (q) => q.eq("coachUserId", userId))
      .filter((q) =>
        q.or(
          q.neq(q.field("stripeCheckoutSessionId"), undefined),
          q.neq(q.field("stripePaymentIntentId"), undefined)
        )
      )
      .first(),
    ctx.db
      .query("damageInvoices")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .filter((q) =>
        q.or(
          q.neq(q.field("stripeCheckoutSessionId"), undefined),
          q.neq(q.field("stripePaymentIntentId"), undefined)
        )
      )
      .first(),
    ctx.db
      .query("invoices")
      .withIndex("by_sender", (q) => q.eq("senderId", userId))
      .filter((q) =>
        q.or(
          q.neq(q.field("stripeInvoiceId"), undefined),
          q.neq(q.field("stripeCheckoutSessionId"), undefined),
          q.neq(q.field("stripeCheckoutUrl"), undefined),
          q.neq(q.field("stripePaymentIntentId"), undefined),
          q.neq(q.field("stripeChargeId"), undefined),
          q.neq(q.field("stripeDepositRefundId"), undefined)
        )
      )
      .first(),
    ctx.db
      .query("seatBookings")
      .withIndex("by_host", (q) => q.eq("hostUserId", userId))
      .filter((q) =>
        q.or(
          q.neq(q.field("stripeDepositCheckoutSessionId"), undefined),
          q.neq(q.field("stripeBalanceCheckoutSessionId"), undefined),
          q.neq(q.field("stripeDepositPaymentIntentId"), undefined),
          q.neq(q.field("stripeBalancePaymentIntentId"), undefined)
        )
      )
      .first(),
  ])
  return records.some(Boolean)
}

export const hasPayoutHistoryForOnboarding = internalQuery({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => hasPayoutHistory(ctx, userId),
})

// These IDs are established by server-side Stripe creation, never by a client.
export const setStripeAccountId = internalMutation({
  args: {
    userId: v.string(),
    stripeAccountId: v.string(),
    replaceUnusedAccount: v.optional(v.string()),
  },
  handler: async (ctx, { userId, stripeAccountId, replaceUnusedAccount }) => {
    await assertAccountsAvailable(ctx, userId)
    if ((await recoveryCase(ctx, userId))?.held)
      throw new Error("Use the reviewed payout recovery transition")
    const user = await userByExternalId(ctx, userId)
    if (!user) throw new Error("User not found")
    if (
      (await accountRevocation(ctx, stripeAccountId)) ||
      (user.stripeAccountId && (await accountRevocation(ctx, user.stripeAccountId)))
    ) {
      throw new Error("Stripe account access was revoked; operator review required")
    }
    const existing = await ctx.db
      .query("users")
      .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", stripeAccountId))
      .unique()
    if (existing && existing._id !== user._id) throw new Error("Stripe account is already linked")
    if (user.stripeAccountId === stripeAccountId) return user._id
    if (user.stripeAccountId !== replaceUnusedAccount) throw new Error("Stripe account has changed")
    if (
      replaceUnusedAccount &&
      (user.stripeAccountStatus !== "pending" || (await hasPayoutHistory(ctx, userId)))
    ) {
      throw new Error("Existing payout account requires verification")
    }
    await ctx.db.patch(user._id, { stripeAccountId, stripeAccountStatus: "pending" })
    return user._id
  },
})

export const getByStripeAccountId = internalQuery({
  args: { stripeAccountId: v.string() },
  handler: async (ctx, { stripeAccountId }) =>
    ctx.db
      .query("users")
      .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", stripeAccountId))
      .unique(),
})

export const updateStripeAccountStatus = internalMutation({
  args: {
    stripeAccountId: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("enabled"),
      v.literal("restricted"),
      v.literal("disabled")
    ),
  },
  handler: async (ctx, { stripeAccountId, status }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", stripeAccountId))
      .unique()
    if (user) {
      const revoked = await accountRevocation(ctx, stripeAccountId)
      await ctx.db.patch(user._id, { stripeAccountStatus: revoked ? "disabled" : status })
    }
  },
})

export const setStripeCustomerId = internalMutation({
  args: { userId: v.string(), stripeCustomerId: v.string() },
  handler: async (ctx, { userId, stripeCustomerId }) => {
    await assertAccountsAvailable(ctx, userId)
    const user = await userByExternalId(ctx, userId)
    if (!user) throw new Error("User not found")
    const existing = await ctx.db
      .query("users")
      .withIndex("by_stripe_customer", (q) => q.eq("stripeCustomerId", stripeCustomerId))
      .unique()
    if (
      (existing && existing._id !== user._id) ||
      (user.stripeCustomerId && user.stripeCustomerId !== stripeCustomerId)
    ) {
      throw new Error("Stripe customer is already linked")
    }
    if (!user.stripeCustomerId) await ctx.db.patch(user._id, { stripeCustomerId })
    return user._id
  },
})

export async function getCurrentUserOrThrow(ctx: QueryCtx) {
  const userRecord = await getCurrentUser(ctx)
  if (!userRecord) throw new Error("Can't get current user")
  return userRecord
}

export async function getCurrentUser(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity()
  if (identity === null) {
    return null
  }
  if (await deletionIntent(ctx, identity.subject)) return null
  return await userByExternalId(ctx, identity.subject)
}

async function userByExternalId(ctx: QueryCtx, externalId: string) {
  return await ctx.db
    .query("users")
    .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
    .unique()
}

// ============================================================================
// Host Onboarding Functions
// ============================================================================

export const getHostOnboardingStatus = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return null
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      return {
        status: "not_started" as const,
        steps: {
          personalInfo: false,
          vehicleAdded: false,
          payoutSetup: false,
          safetyStandards: false,
        },
      }
    }

    // Check if user has vehicles (for vehicleAdded step)
    const vehicles = await ctx.db
      .query("vehicles")
      .withIndex("by_owner", (q) => q.eq("ownerId", identity.subject))
      .collect()

    // Check if user has Stripe account (for payoutSetup step)
    const hasStripeAccount = !!user.stripeAccountId

    // Auto-complete steps based on existing data
    // Note: payoutSetup is no longer required for onboarding completion
    const steps = {
      personalInfo: !!(user.phone && user.location),
      vehicleAdded: vehicles.length > 0,
      payoutSetup: hasStripeAccount, // Tracked but not required for completion
      safetyStandards: user.hostOnboardingSteps?.safetyStandards ?? false,
    }

    // Determine overall status
    // Only require vehicleAdded and safetyStandards for completion (payoutSetup is optional)
    const requiredStepsComplete =
      steps.vehicleAdded && (steps.safetyStandards || user.hostOnboardingStatus === "completed")
    const anyStepComplete = Object.values(steps).some((step) => step === true)

    let status: "not_started" | "in_progress" | "completed"
    if (user.hostOnboardingStatus === "completed" || requiredStepsComplete) {
      status = "completed"
    } else if (user.hostOnboardingStatus === "in_progress" || anyStepComplete) {
      status = "in_progress"
    } else {
      status = "not_started"
    }

    return {
      status,
      steps,
    }
  },
})

export const updateHostOnboardingStep = mutation({
  args: {
    step: v.union(
      v.literal("personalInfo"),
      v.literal("vehicleAdded"),
      v.literal("payoutSetup"),
      v.literal("safetyStandards")
    ),
    completed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    const currentSteps = user.hostOnboardingSteps || {
      personalInfo: false,
      vehicleAdded: false,
      payoutSetup: false,
      safetyStandards: false,
    }

    const updatedSteps = {
      ...currentSteps,
      [args.step]: args.completed,
    }

    // Check if required steps are complete (payoutSetup is optional)
    const requiredStepsComplete = updatedSteps.vehicleAdded && updatedSteps.safetyStandards

    await ctx.db.patch(user._id, {
      hostOnboardingSteps: updatedSteps,
      hostOnboardingStatus: requiredStepsComplete
        ? "completed"
        : user.hostOnboardingStatus === "not_started"
          ? "in_progress"
          : user.hostOnboardingStatus || "in_progress",
    })

    return { success: true }
  },
})

const onboardingAddress = v.object({
  street: v.string(),
  city: v.string(),
  state: v.string(),
  zipCode: v.string(),
})

export const saveOnboardingVehicleAddress = mutation({
  args: {
    address: onboardingAddress,
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    // Save address without coordinates first (geocoding happens async)
    await ctx.db.patch(user._id, {
      onboardingVehicleAddress: args.address,
      hostOnboardingStatus:
        user.hostOnboardingStatus === "not_started"
          ? "in_progress"
          : user.hostOnboardingStatus || "in_progress",
    })

    // Schedule geocoding action
    await ctx.scheduler.runAfter(0, internal.users.geocodeOnboardingAddress, {
      userId: user._id,
      address: args.address,
    })

    return { success: true }
  },
})

// Internal mutation to update onboarding address coordinates after geocoding
export const updateOnboardingAddressCoordinates = internalMutation({
  args: {
    userId: v.id("users"),
    address: onboardingAddress,
    latitude: v.number(),
    longitude: v.number(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId)
    const saved = user?.onboardingVehicleAddress
    if (
      !saved ||
      saved.street !== args.address.street ||
      saved.city !== args.address.city ||
      saved.state !== args.address.state ||
      saved.zipCode !== args.address.zipCode
    ) {
      return
    }

    await ctx.db.patch(args.userId, {
      onboardingVehicleAddress: {
        ...saved,
        latitude: args.latitude,
        longitude: args.longitude,
      },
    })
  },
})

// Action to geocode onboarding address (can make network calls)
export const geocodeOnboardingAddress = internalAction({
  args: {
    userId: v.id("users"),
    address: onboardingAddress,
  },
  handler: async (ctx, args) => {
    const { geocodeAddress } = await import("./geocoding")

    const result = await geocodeAddress(args.address)

    if (result) {
      await ctx.runMutation(internal.users.updateOnboardingAddressCoordinates, {
        userId: args.userId,
        address: args.address,
        latitude: result.latitude,
        longitude: result.longitude,
      })
    }
  },
})

export const getOnboardingVehicleAddress = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return null
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      return null
    }

    return user.onboardingVehicleAddress || null
  },
})

export const completeHostOnboarding = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    // Publishing binds vehicle images before this mutation. Only unused, owned
    // onboarding uploads are eligible for cleanup.
    await clearDraftUploads(ctx, user)
    await ctx.db.patch(user._id, {
      hostOnboardingStatus: "completed",
      onboardingVehicleAddress: undefined,
      hostOnboardingDraft: undefined,
    })

    return { success: true }
  },
})

export const resetHostOnboarding = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    await ctx.db.patch(user._id, {
      hostOnboardingStatus: "not_started",
      hostOnboardingSteps: {
        personalInfo: false,
        vehicleAdded: false,
        payoutSetup: false,
        safetyStandards: false,
      },
    })

    return { success: true }
  },
})

export const checkFirstVehicle = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return false
    }

    const vehicles = await ctx.db
      .query("vehicles")
      .withIndex("by_owner", (q) => q.eq("ownerId", identity.subject))
      .collect()

    return vehicles.length === 0
  },
})

// Save onboarding draft data
export const saveOnboardingDraft = mutation({
  args: {
    address: v.optional(
      v.object({
        street: v.string(),
        city: v.string(),
        state: v.string(),
        zipCode: v.string(),
      })
    ),
    vehicleData: v.optional(
      v.object({
        trackId: v.optional(v.string()),
        make: v.string(),
        model: v.string(),
        year: v.number(),
        dailyRate: v.number(),
        pricingUnit: v.optional(v.literal("usd_cents_v1")),
        description: v.string(),
        horsepower: v.optional(v.number()),
        transmission: v.optional(v.string()),
        drivetrain: v.optional(v.string()),
        engineType: v.optional(v.string()),
        mileage: v.optional(v.number()),
        amenities: v.array(v.string()),
        addOns: v.array(
          v.object({
            name: v.string(),
            price: v.number(),
            description: v.optional(v.string()),
            isRequired: v.optional(v.boolean()),
            priceType: v.optional(v.union(v.literal("daily"), v.literal("one-time"))),
          })
        ),
        advanceNotice: v.optional(v.string()),
        minTripDuration: v.optional(v.string()),
        maxTripDuration: v.optional(v.string()),
        requireWeekendMin: v.optional(v.boolean()),
      })
    ),
    images: v.optional(
      v.array(
        v.object({
          r2Key: v.string(),
          isPrimary: v.boolean(),
          order: v.number(),
        })
      )
    ),
    currentStep: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    const currentDraft = user.hostOnboardingDraft || {}
    if (args.vehicleData && !Object.is(args.vehicleData.year, currentDraft.vehicleData?.year)) {
      requireVehicleYear(args.vehicleData.year)
    }

    const vehicleData = args.vehicleData
      ? {
          ...args.vehicleData,
          pricingUnit: rentalPricingUnitForWrite(args.vehicleData, currentDraft.vehicleData, {
            draft: true,
          }),
        }
      : currentDraft.vehicleData

    if (args.images) {
      const keys = new Set(args.images.map((image) => image.r2Key))
      if (keys.size !== args.images.length) throw new Error("Choose distinct onboarding photos")
      for (const key of keys) await requireDraftUpload(ctx, user.externalId, key)
      await clearDraftUploads(ctx, user, keys)
    }

    const updatedDraft = {
      ...currentDraft,
      address: args.address ?? currentDraft.address,
      vehicleData,
      images: args.images ?? currentDraft.images,
      currentStep: args.currentStep ?? currentDraft.currentStep,
      lastSavedAt: Date.now(),
    }

    await ctx.db.patch(user._id, {
      hostOnboardingDraft: updatedDraft,
      hostOnboardingStatus:
        user.hostOnboardingStatus === "not_started"
          ? "in_progress"
          : user.hostOnboardingStatus || "in_progress",
    })

    return { success: true }
  },
})

// Get onboarding draft data
export const getOnboardingDraft = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return null
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      return null
    }

    return user.hostOnboardingDraft || null
  },
})

// Clear onboarding draft
export const clearOnboardingDraft = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    await clearDraftUploads(ctx, user)

    await ctx.db.patch(user._id, {
      hostOnboardingDraft: undefined,
    })

    return { success: true }
  },
})

// Start over onboarding - clears draft, images, and resets status
export const startOverOnboarding = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (identity) await assertAccountsAvailable(ctx, identity.subject)
    if (!identity) {
      throw new Error("Not authenticated")
    }

    const user = await userByExternalId(ctx, identity.subject)
    if (!user) {
      throw new Error("User not found")
    }

    await clearDraftUploads(ctx, user)

    // Reset onboarding status and clear all draft data
    await ctx.db.patch(user._id, {
      hostOnboardingStatus: "not_started",
      hostOnboardingDraft: undefined,
      onboardingVehicleAddress: undefined,
    })

    return { success: true }
  },
})
