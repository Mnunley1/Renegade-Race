import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { formatDateToISO, parseLocalDate } from "./dateUtils"
import { publicSeatAnnouncement } from "./grid"
import { publicDisplayName } from "./userProfile"
import { isVehicleArchived } from "./vehicleLifecycle"
import { formatVehicleTitle } from "./vehicleYear"

export type PaddockAttachmentType = "vehicle" | "coach" | "event" | "seat"
export type PaddockAttachment = {
  type: PaddockAttachmentType
  id: string
  title: string
  href: string
  subtitle?: string
  imageR2Key?: string
  imageUrl?: string
  date?: string
}

type ReadContext = Pick<QueryCtx, "db">
type PostAttachmentIds = {
  vehicleId?: Id<"vehicles">
  coachProfileId?: Id<"coachProfiles">
  eventId?: Id<"teamEvents">
  seatAnnouncementId?: Id<"seatAnnouncements">
}

/** Discovery scans recent candidates; it is not a full catalog search. */
export const PADDOCK_ATTACHMENT_CANDIDATE_LIMIT = 200
export const PADDOCK_ATTACHMENT_IMAGE_LIMIT = 20

const PUBLIC_IMAGE_FOLDERS = new Set([
  "vehicles",
  "vehicle",
  "onboarding",
  "general",
  "uploads",
  "profiles",
])
const UNSAFE_IMAGE_KEY = /[\\:%?#]/

/** Public attachment images never include protected reservation evidence. */
function publicImageKey(value: string | undefined): string | undefined {
  if (
    !value ||
    value !== value.trim() ||
    UNSAFE_IMAGE_KEY.test(value) ||
    [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  )
    return
  const parts = value.split("/")
  if (
    parts[0] !== "images" ||
    !PUBLIC_IMAGE_FOLDERS.has(parts[1] ?? "") ||
    parts.length < 3 ||
    parts.some((part) => !part || part === "." || part === "..")
  )
    return
  return value
}

function validDate(value: string): string | undefined {
  const parsed = parseLocalDate(value)
  return parsed && formatDateToISO(parsed) === value ? value : undefined
}

function firstPublicImage(images: Doc<"vehicleImages">[]) {
  return images
    .slice()
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
    .map((image) => publicImageKey(image.r2Key))
    .find(Boolean)
}

async function vehicleImageKey(ctx: ReadContext, vehicleId: Id<"vehicles">) {
  // Prefer a safe primary image; both legacy image scans have a hard read bound.
  const primary = await ctx.db
    .query("vehicleImages")
    .withIndex("by_vehicle_primary", (q) => q.eq("vehicleId", vehicleId).eq("isPrimary", true))
    .take(PADDOCK_ATTACHMENT_IMAGE_LIMIT)
  const key = firstPublicImage(primary)
  if (key) return key
  const fallback = await ctx.db
    .query("vehicleImages")
    .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicleId))
    .take(PADDOCK_ATTACHMENT_IMAGE_LIMIT)
  return firstPublicImage(fallback)
}

async function vehicleAttachment(
  ctx: ReadContext,
  vehicle: Doc<"vehicles"> | null,
  includeImage = true
): Promise<PaddockAttachment | null> {
  // Authenticated owner/history access must never make an archived listing public.
  if (!vehicle?.isApproved || isVehicleArchived(vehicle)) return null
  const track = await ctx.db.get(vehicle.trackId)
  return {
    type: "vehicle",
    id: vehicle._id,
    title: formatVehicleTitle(vehicle),
    href: `/vehicles/${vehicle._id}`,
    subtitle: [track?.name, track?.location].filter(Boolean).join(" · ") || undefined,
    imageR2Key: includeImage ? await vehicleImageKey(ctx, vehicle._id) : undefined,
  }
}

async function coachAttachment(
  ctx: ReadContext,
  coach: Doc<"coachProfiles"> | null
): Promise<PaddockAttachment | null> {
  if (!coach?.isActive) return null
  const user = await ctx.db
    .query("users")
    .withIndex("by_external_id", (q) => q.eq("externalId", coach.userId))
    .first()
  return {
    type: "coach",
    id: coach._id,
    title: user ? publicDisplayName(user) : "Coach",
    href: `/coaches/${coach._id}`,
    subtitle: [coach.headline, coach.location].filter(Boolean).join(" · ") || undefined,
    imageR2Key: publicImageKey(coach.avatarR2Key) ?? publicImageKey(user?.profileImageR2Key),
  }
}

async function eventAttachment(
  ctx: ReadContext,
  event: Doc<"teamEvents"> | null
): Promise<PaddockAttachment | null> {
  if (!event || (event.type !== "race" && event.type !== "practice")) return null
  const team = await ctx.db.get(event.teamId)
  // Active teams are the public team directory; there is no separate privacy flag.
  if (!team?.isActive) return null
  return {
    type: "event",
    id: event._id,
    title: event.title,
    href: `/motorsports/teams/${team._id}#event-${event._id}`,
    subtitle: [team.name, event.location].filter(Boolean).join(" · ") || undefined,
    date: validDate(event.date),
  }
}

async function seatAttachment(
  ctx: ReadContext,
  id: Id<"seatAnnouncements">
): Promise<PaddockAttachment | null> {
  const item = await publicSeatAnnouncement(ctx, id)
  if (!item || item.status !== "open") return null
  return {
    type: "seat",
    id: item._id,
    title: item.title,
    href: `/motorsports/seats/${item._id}`,
    subtitle: `${item.team.name} · ${item.availableSeats} open seats`,
    date: item.event.date,
  }
}

/** Normalize legacy activity strings by target table before reading any document. */
export async function loadPaddockAttachment(
  ctx: ReadContext,
  type: PaddockAttachmentType,
  id: string,
  includeImage = true
): Promise<PaddockAttachment | null> {
  if (type === "seat") {
    const normalized = ctx.db.normalizeId("seatAnnouncements", id)
    return normalized ? seatAttachment(ctx, normalized) : null
  }
  if (type === "vehicle") {
    const normalized = ctx.db.normalizeId("vehicles", id)
    return normalized ? vehicleAttachment(ctx, await ctx.db.get(normalized), includeImage) : null
  }
  if (type === "coach") {
    const normalized = ctx.db.normalizeId("coachProfiles", id)
    return normalized ? coachAttachment(ctx, await ctx.db.get(normalized)) : null
  }
  const normalized = ctx.db.normalizeId("teamEvents", id)
  return normalized ? eventAttachment(ctx, await ctx.db.get(normalized)) : null
}

export async function postAttachments(
  ctx: ReadContext,
  post: PostAttachmentIds,
  includeImage = true
): Promise<PaddockAttachment[]> {
  const targets: [PaddockAttachmentType, string | undefined][] = [
    ["vehicle", post.vehicleId],
    ["coach", post.coachProfileId],
    ["event", post.eventId],
    ["seat", post.seatAnnouncementId],
  ]
  const attachments = await Promise.all(
    targets.map(([type, id]) => (id ? loadPaddockAttachment(ctx, type, id, includeImage) : null))
  )
  return attachments.filter((attachment): attachment is PaddockAttachment => attachment !== null)
}

export async function validatePostAttachment(ctx: ReadContext, fields: PostAttachmentIds) {
  const count = [
    fields.vehicleId,
    fields.coachProfileId,
    fields.eventId,
    fields.seatAnnouncementId,
  ].filter(Boolean).length
  if (count > 1) throw new Error("Attach only one vehicle, coach, event, or open seat")
  if (count && (await postAttachments(ctx, fields, false)).length !== 1)
    throw new Error("This attachment is no longer publicly available")
}

export async function activityAttachments(
  ctx: ReadContext,
  activity: Pick<Doc<"activityEvents">, "targetType" | "targetId">
): Promise<PaddockAttachment[]> {
  if (!activity.targetId) return []
  const type =
    activity.targetType === "vehicle"
      ? "vehicle"
      : activity.targetType === "coach_service"
        ? "coach"
        : activity.targetType === "team_event"
          ? "event"
          : null
  if (!type) return []
  const attachment = await loadPaddockAttachment(ctx, type, activity.targetId)
  return attachment ? [attachment] : []
}

/** Search public summaries only; private target fields never affect discovery. */
export async function listPaddockAttachments(
  ctx: ReadContext,
  type: PaddockAttachmentType,
  options: { search?: string; limit?: number; upcomingEvents?: boolean } = {}
): Promise<PaddockAttachment[]> {
  const limit = Math.min(20, Math.max(0, options.limit ?? 20))
  if (!limit) return []
  const search = options.search?.trim().toLowerCase()
  const matches = (attachment: PaddockAttachment) =>
    !search ||
    [attachment.title, attachment.subtitle, attachment.date]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(search)
  const result: PaddockAttachment[] = []
  if (type === "vehicle") {
    const rows = await ctx.db
      .query("vehicles")
      .withIndex("by_active_approved", (q) => q.eq("isActive", true).eq("isApproved", true))
      .order("desc")
      .take(PADDOCK_ATTACHMENT_CANDIDATE_LIMIT)
    for (const row of rows) {
      // Search summaries before inspecting any vehicle images.
      const attachment = await vehicleAttachment(ctx, row, false)
      if (attachment && matches(attachment))
        result.push({ ...attachment, imageR2Key: await vehicleImageKey(ctx, row._id) })
      if (result.length >= limit) break
    }
  } else if (type === "coach") {
    const rows = await ctx.db
      .query("coachProfiles")
      .withIndex("by_active", (q) => q.eq("isActive", true))
      .order("desc")
      .take(PADDOCK_ATTACHMENT_CANDIDATE_LIMIT)
    for (const row of rows) {
      const attachment = await coachAttachment(ctx, row)
      if (attachment && matches(attachment)) result.push(attachment)
      if (result.length >= limit) break
    }
  } else if (type === "seat") {
    const rows = await ctx.db
      .query("seatAnnouncements")
      .order("desc")
      .take(PADDOCK_ATTACHMENT_CANDIDATE_LIMIT)
    for (const row of rows) {
      const attachment = await seatAttachment(ctx, row._id)
      if (attachment && matches(attachment)) result.push(attachment)
      if (result.length >= limit) break
    }
  } else {
    const today = formatDateToISO(new Date())
    const rows = options.upcomingEvents
      ? await ctx.db
          .query("teamEvents")
          .withIndex("by_date", (q) => q.gte("date", today))
          .order("asc")
          .take(PADDOCK_ATTACHMENT_CANDIDATE_LIMIT)
      : await ctx.db
          .query("teamEvents")
          .withIndex("by_date")
          .order("desc")
          .take(PADDOCK_ATTACHMENT_CANDIDATE_LIMIT)
    for (const row of rows) {
      const attachment = await eventAttachment(ctx, row)
      if (attachment && (!options.upcomingEvents || attachment.date) && matches(attachment))
        result.push(attachment)
      if (result.length >= limit) break
    }
  }
  return result
}
