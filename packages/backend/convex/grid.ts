import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, type QueryCtx, query } from "./_generated/server"
import { assertAccountsAvailable } from "./accountDeletionGuards"
import { formatDateToISO, parseLocalDate } from "./dateUtils"
import { rateLimiter } from "./rateLimiter"
import { sanitizeMessage } from "./sanitize"
import { canManageTeam, listManagedTeams } from "./teamAccess"
import { getCurrentUserOrThrow } from "./users"

const experience = v.optional(
  v.union(
    v.literal("beginner"),
    v.literal("intermediate"),
    v.literal("advanced"),
    v.literal("professional")
  )
)
const fields = {
  title: v.string(),
  description: v.string(),
  availableSeats: v.number(),
  experience,
}
type Read = Pick<QueryCtx, "db">
async function parents(ctx: Read, teamId: Id<"teams">, eventId: Id<"teamEvents">) {
  const team = await ctx.db.get(teamId),
    event = await ctx.db.get(eventId)
  const today = formatDateToISO(new Date())
  if (
    !(team?.isActive && event) ||
    event.teamId !== teamId ||
    !["race", "practice"].includes(event.type) ||
    !parseLocalDate(event.date) ||
    (event.endDate && (!parseLocalDate(event.endDate) || event.endDate < event.date)) ||
    (event.endDate ?? event.date) < today
  )
    return null
  const owner = await ctx.db
    .query("users")
    .withIndex("by_external_id", (q) => q.eq("externalId", team.ownerId))
    .first()
  const deleting = await ctx.db
    .query("accountDeletionIntents")
    .withIndex("by_subject", (q) => q.eq("subject", team.ownerId))
    .first()
  return !owner || owner.isBanned || deleting ? null : { team, event }
}
export async function publicSeatAnnouncement(
  ctx: Read,
  id: Id<"seatAnnouncements">,
  options?: { includeClosed?: boolean }
) {
  const a = await ctx.db.get(id)
  if (!a || (!options?.includeClosed && a.status !== "open")) return null
  const p = await parents(ctx, a.teamId, a.eventId)
  if (!p) return null
  return {
    ...a,
    team: {
      _id: p.team._id,
      name: p.team.name,
      location: p.team.location,
      racingType: p.team.racingType,
    },
    event: {
      _id: p.event._id,
      title: p.event.title,
      date: p.event.date,
      endDate: p.event.endDate,
      location: p.event.location,
      type: p.event.type,
    },
  }
}
async function actor(ctx: QueryCtx) {
  const u = await getCurrentUserOrThrow(ctx)
  await assertAccountsAvailable(ctx, u.externalId)
  if (u.isBanned) throw new Error("Account unavailable")
  return u
}
async function owned(ctx: QueryCtx, id: Id<"seatAnnouncements">) {
  const u = await actor(ctx)
  const a = await ctx.db.get(id)
  const t = a ? await ctx.db.get(a.teamId) : null
  if (!(a && t && (await canManageTeam(ctx, t, u.externalId))))
    throw new Error("Team management access is required for this announcement")
  return { u, a, t }
}
function clean(args: { title: string; description: string; availableSeats: number }) {
  const title = args.title.trim(),
    description = sanitizeMessage(args.description).trim()
  if (
    !title ||
    title.length > 120 ||
    !description ||
    description.length > 3000 ||
    !Number.isInteger(args.availableSeats) ||
    args.availableSeats < 1 ||
    args.availableSeats > 20
  )
    throw new Error("Provide a title, description and between 1 and 20 seats")
  return { title, description, availableSeats: args.availableSeats }
}
export const list = query({
  args: { search: v.optional(v.string()), teamId: v.optional(v.id("teams")) },
  handler: async (ctx, args) => {
    // Search intentionally covers the latest 200 open announcements, bounded like Paddock discovery.
    const rows = await ctx.db
      .query("seatAnnouncements")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .order("desc")
      .take(200)
    const items = await Promise.all(
      rows
        .filter((a) => !args.teamId || a.teamId === args.teamId)
        .map((a) => publicSeatAnnouncement(ctx, a._id))
    )
    const term = args.search?.trim().toLowerCase() ?? ""
    return items
      .filter((a): a is NonNullable<typeof a> => a !== null)
      .filter(
        (a) =>
          a &&
          (!term ||
            [
              a.title,
              a.description,
              a.team.name,
              a.team.location,
              a.event.title,
              a.event.location,
            ].some((x) => x?.toLowerCase().includes(term)))
      )
  },
})
export const get = query({
  args: { id: v.id("seatAnnouncements") },
  handler: (ctx, args) => publicSeatAnnouncement(ctx, args.id, { includeClosed: true }),
})
export const workspace = query({
  args: {},
  handler: async (ctx) => {
    const u = await actor(ctx)
    const teams = await listManagedTeams(ctx, u.externalId)
    const announcements: Array<
      Doc<"seatAnnouncements"> & {
        team: NonNullable<Awaited<ReturnType<typeof publicSeatAnnouncement>>>["team"]
        event: Doc<"teamEvents"> | null
      }
    > = []
    const result: Array<{ _id: Id<"teams">; name: string; events: Doc<"teamEvents">[] }> = []
    for (const team of teams) {
      const events = await ctx.db
        .query("teamEvents")
        .withIndex("by_team", (q) => q.eq("teamId", team._id))
        .order("desc")
        .take(200)
      result.push({
        _id: team._id,
        name: team.name,
        events: events.filter(
          (e) =>
            ["race", "practice"].includes(e.type) &&
            !!parseLocalDate(e.date) &&
            (e.endDate ?? e.date) >= formatDateToISO(new Date())
        ),
      })
      const rows = await ctx.db
        .query("seatAnnouncements")
        .withIndex("by_team", (q) => q.eq("teamId", team._id))
        .order("desc")
        .take(200)
      for (const a of rows)
        announcements.push({
          ...a,
          team: {
            _id: team._id,
            name: team.name,
            location: team.location,
            racingType: team.racingType,
          },
          event: events.find((e) => e._id === a.eventId) ?? null,
        })
    }
    const profile = await ctx.db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", u.externalId))
      .filter((q) => q.eq(q.field("isActive"), true))
      .first()
    return { teams: result, announcements, driverProfileId: profile?._id ?? null }
  },
})
export const create = mutation({
  args: { teamId: v.id("teams"), eventId: v.id("teamEvents"), ...fields },
  handler: async (ctx, args) => {
    const u = await actor(ctx),
      p = await parents(ctx, args.teamId, args.eventId)
    if (!(p && (await canManageTeam(ctx, p.team, u.externalId))))
      throw new Error("Choose an upcoming race or practice for your active team")
    return ctx.db.insert("seatAnnouncements", {
      ...args,
      ...clean(args),
      status: "open",
      createdBy: u.externalId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  },
})
export const update = mutation({
  args: { id: v.id("seatAnnouncements"), ...fields },
  handler: async (ctx, args) => {
    const { a } = await owned(ctx, args.id)
    if (!(await parents(ctx, a.teamId, a.eventId))) throw new Error("Team or event unavailable")
    await ctx.db.patch(a._id, {
      ...clean(args),
      experience: args.experience,
      updatedAt: Date.now(),
    })
    return a._id
  },
})
export const setStatus = mutation({
  args: { id: v.id("seatAnnouncements"), status: v.union(v.literal("open"), v.literal("closed")) },
  handler: async (ctx, args) => {
    await owned(ctx, args.id)
    const a = await ctx.db.get(args.id)
    if (args.status === "open" && !(a && (await parents(ctx, a.teamId, a.eventId))))
      throw new Error("Team or event unavailable")
    await ctx.db.patch(args.id, { status: args.status, updatedAt: Date.now() })
    return args.id
  },
})

function inquiryTimestamp(existing: Doc<"conversations"> | null, latest: Doc<"messages"> | null) {
  return Math.max(
    Date.now(),
    existing ? existing.lastMessageAt + 1 : 0,
    latest ? latest.createdAt + 1 : 0,
    existing?.reopenedAtRenter ? existing.reopenedAtRenter + 1 : 0,
    existing?.reopenedAtOwner ? existing.reopenedAtOwner + 1 : 0
  )
}
export const inquire = mutation({
  args: { id: v.id("seatAnnouncements"), message: v.string() },
  handler: async (ctx, args) => {
    const u = await actor(ctx),
      a = await publicSeatAnnouncement(ctx, args.id)
    if (!a) throw new Error("Announcement unavailable")
    const team = await ctx.db.get(a.teamId)
    if (!team || team.ownerId === u.externalId || (await canManageTeam(ctx, team, u.externalId)))
      throw new Error("You cannot inquire about your own team")
    await assertAccountsAvailable(ctx, team.ownerId)
    const member = await ctx.db
      .query("teamMembers")
      .withIndex("by_team_user", (q) => q.eq("teamId", team._id).eq("userId", u.externalId))
      .first()
    if (member?.status === "active") throw new Error("You already belong to this team")
    for (const [one, two] of [
      [u.externalId, team.ownerId],
      [team.ownerId, u.externalId],
    ] as const)
      if (
        await ctx.db
          .query("userBlocks")
          .withIndex("by_blocker_blocked", (q) => q.eq("blockerId", one).eq("blockedUserId", two))
          .first()
      )
        throw new Error("Messaging unavailable")
    const profile = await ctx.db
      .query("driverProfiles")
      .withIndex("by_user", (q) => q.eq("userId", u.externalId))
      .filter((q) => q.eq(q.field("isActive"), true))
      .first()
    if (!profile) throw new Error("Create an active driver profile first")
    const message = sanitizeMessage(args.message).trim()
    if (message.length < 10 || message.length > 2000)
      throw new Error("Write an inquiry between 10 and 2000 characters")
    const existing = await ctx.db
      .query("conversations")
      .withIndex("by_announcement_driver", (q) =>
        q.eq("seatAnnouncementId", a._id).eq("renterId", u.externalId)
      )
      .first()
    if (existing && existing.ownerId !== team.ownerId)
      throw new Error("The team owner changed; contact the current team owner")
    // A visible retry is idempotent, including when only the recipient hid it.
    // A fresh explicit inquiry after sender deletion/archive restores this thread.
    if (existing && !existing.deletedByRenter && existing.isActive)
      return { conversationId: existing._id }
    await rateLimiter.limit(ctx, "sendMessage", { key: u.externalId, throws: true })
    const latest = existing
      ? await ctx.db
          .query("messages")
          .withIndex("by_conversation_created", (q) => q.eq("conversationId", existing._id))
          .order("desc")
          .first()
      : null
    const now = inquiryTimestamp(existing, latest)
    const content = `Open seat inquiry: ${a.title} · ${a.event.title} · ${a.event.date}\n\n${message}`
    if (existing) {
      await ctx.db.patch(existing._id, {
        isActive: true,
        lastMessageAt: now,
        lastMessageText: content,
        lastMessageSenderId: u.externalId,
        unreadCountRenter: 0,
        unreadCountOwner: existing.deletedByOwner ? 1 : existing.unreadCountOwner + 1,
        updatedAt: now,
        ...(existing.deletedByRenter ? { deletedByRenter: false, reopenedAtRenter: now } : {}),
        ...(existing.deletedByOwner ? { deletedByOwner: false, reopenedAtOwner: now } : {}),
      })
      await ctx.db.insert("messages", {
        conversationId: existing._id,
        senderId: u.externalId,
        content,
        messageType: "text",
        isRead: false,
        createdAt: now,
      })
      return { conversationId: existing._id }
    }
    const conversationId = await ctx.db.insert("conversations", {
      renterId: u.externalId,
      ownerId: team.ownerId,
      conversationType: "grid",
      seatAnnouncementId: a._id,
      teamId: team._id,
      driverProfileId: profile._id,
      lastMessageAt: now,
      lastMessageText: content,
      lastMessageSenderId: u.externalId,
      unreadCountRenter: 0,
      unreadCountOwner: 1,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("messages", {
      conversationId,
      senderId: u.externalId,
      content,
      messageType: "text",
      isRead: false,
      createdAt: now,
    })
    return { conversationId }
  },
})
