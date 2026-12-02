// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import {
  PADDOCK_ATTACHMENT_CANDIDATE_LIMIT,
  PADDOCK_ATTACHMENT_IMAGE_LIMIT,
} from "./postAttachments"
import { requirePublicMediaUpload } from "./r2"
import schema from "./schema"

vi.mock("./r2", () => ({ requirePublicMediaUpload: vi.fn() }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const PRIVATE_SEAT_FIELDS = /PRIVATE|contactInfo|stripeAccount/
const MULTIPLE_ATTACHMENTS = /only one/
const UNAVAILABLE_ATTACHMENT = /publicly available/

async function fixture() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ({ db }) => {
    await db.insert("users", {
      externalId: "poster",
      name: "Public Author",
      email: "private-author@example.test",
    })
    const ownerId = await db.insert("users", {
      externalId: "owner",
      name: "Public Coach",
      email: "private-owner@example.test",
      phone: "PRIVATE-PHONE",
      stripeAccountId: "acct_PRIVATE",
      stripeAccountStatus: "disabled",
      profileImageR2Key: "images/profiles/owner/user-photo",
    })
    const trackId = await db.insert("tracks", {
      name: "Watkins Glen",
      location: "Watkins Glen, NY",
      isActive: true,
    })
    const vehicleId = await db.insert("vehicles", {
      ownerId: "owner",
      trackId,
      year: 2026,
      make: "BMW",
      model: "M3",
      description: "Public listing description",
      address: { street: "PRIVATE-PICKUP-STREET", zipCode: "PRIVATE-ZIP" },
      dailyRate: 12345,
      damageDepositAmount: 50000,
      amenities: [],
      addOns: [],
      isActive: true,
      isApproved: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const otherImageId = await db.insert("vehicleImages", {
      vehicleId,
      r2Key: "images/vehicles/car/secondary",
      isPrimary: false,
      order: 0,
    })
    const imageId = await db.insert("vehicleImages", {
      vehicleId,
      r2Key: "images/vehicles/car/primary",
      isPrimary: true,
      order: 10,
    })
    const coachProfileId = await db.insert("coachProfiles", {
      userId: "owner",
      headline: "Racecraft coaching",
      bio: "Public bio",
      location: "Austin, TX",
      specialties: ["GT3"],
      hourlyRate: 12345,
      contactInfo: { email: "PRIVATE-COACH-CONTACT" },
      moderationNotes: "PRIVATE-MODERATION",
      avatarR2Key: "images/profiles/owner/coach-photo",
      isActive: true,
      verificationStatus: "pending",
      createdAt: 1,
      updatedAt: 1,
    })
    const teamId = await db.insert("teams", {
      ownerId: "owner",
      name: "Public Racing Team",
      description: "Team description",
      location: "Austin",
      specialties: [],
      availableSeats: 0,
      requirements: [],
      contactInfo: { email: "PRIVATE-TEAM-CONTACT" },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("teamEvents", {
      teamId,
      title: "Track weekend",
      description: "PRIVATE-NOTES-NOT-SUMMARIZED",
      date: "2099-05-01",
      location: "Circuit of the Americas",
      type: "race",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
    return { ownerId, trackId, vehicleId, imageId, otherImageId, coachProfileId, teamId, eventId }
  })
  return {
    t,
    ids,
    poster: t.withIdentity({ subject: "poster" }),
    owner: t.withIdentity({ subject: "owner" }),
  }
}
const optionTypes = ["vehicle", "coach", "event"] as const

it("allows anonymous safe discovery but requires authentication for post creation", async () => {
  const f = await fixture()
  for (const type of optionTypes) {
    const options = await f.t.query(api.posts.listAttachmentOptions, { type })
    expect(options).toHaveLength(1)
    expect(options[0]?.type).toBe(type)
  }
  await expect(
    f.t.mutation(api.posts.createPost, { content: "Anonymous", vehicleId: f.ids.vehicleId })
  ).rejects.toThrow()
})

it("projects only public summaries and server-generated destinations, never private target fields", async () => {
  const { t, ids } = await fixture()
  const result = await t.query(api.posts.discover, {})
  expect(result.vehicles[0]).toEqual({
    type: "vehicle",
    id: ids.vehicleId,
    title: "2026 BMW M3",
    href: `/vehicles/${ids.vehicleId}`,
    subtitle: "Watkins Glen · Watkins Glen, NY",
    imageR2Key: "images/vehicles/car/primary",
  })
  expect(result.coaches[0]).toEqual({
    type: "coach",
    id: ids.coachProfileId,
    title: "Public Coach",
    href: `/coaches/${ids.coachProfileId}`,
    subtitle: "Racecraft coaching · Austin, TX",
    imageR2Key: "images/profiles/owner/coach-photo",
  })
  expect(result.events[0]).toEqual({
    type: "event",
    id: ids.eventId,
    title: "Track weekend",
    href: `/motorsports/teams/${ids.teamId}#event-${ids.eventId}`,
    subtitle: "Public Racing Team · Circuit of the Americas",
    date: "2099-05-01",
  })
  expect(JSON.stringify(result)).not.toContain("PRIVATE")
  expect(JSON.stringify(result)).not.toContain("private-owner")
  for (const rows of Object.values(result))
    for (const attachment of rows) {
      expect(
        Object.keys(attachment).every((key) =>
          ["type", "id", "title", "href", "subtitle", "imageR2Key", "date"].includes(key)
        )
      ).toBe(true)
    }
})

it("creates each attachment type and retains it consistently on feed, discussion and getPost", async () => {
  const { t, ids, poster } = await fixture()
  for (const fields of [
    { vehicleId: ids.vehicleId },
    { coachProfileId: ids.coachProfileId },
    { eventId: ids.eventId },
  ]) {
    const postId = await poster.mutation(api.posts.createPost, {
      content: "  A public connected post  ",
      ...fields,
    })
    await poster.mutation(api.posts.addComment, { postId, content: "Discussion remains available" })
    const detail = await t.query(api.posts.getPost, { postId })
    expect(detail?.content).toBe("A public connected post")
    expect(detail?.attachments).toHaveLength(1)
    expect((await t.query(api.posts.listComments, { postId }))[0]?.content).toBe(
      "Discussion remains available"
    )
    for (const scope of ["global", "for_you"] as const) {
      const feed = await t.query(api.posts.listFeed, { scope })
      expect(feed.find((row) => row._id === postId)?.attachments).toEqual(detail?.attachments)
    }
    const following = await poster.query(api.posts.listFeed, { scope: "following" })
    expect(following.find((row) => row._id === postId)?.attachments).toEqual(detail?.attachments)
  }
})

it("permits old text/team/track/media posts and rejects multiple primary attachments atomically", async () => {
  const { t, ids, poster, owner } = await fixture()
  const legacyId = await owner.mutation(api.posts.createPost, {
    content: "Legacy tags",
    teamId: ids.teamId,
    trackId: ids.trackId,
    mediaR2Keys: ["images/general/owner/post"],
  })
  expect((await t.query(api.posts.getPost, { postId: legacyId }))?.attachments).toEqual([])
  expect(vi.mocked(requirePublicMediaUpload)).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ externalId: "owner" }),
    "images/general/owner/post",
    "general"
  )
  const connectedId = await poster.mutation(api.posts.createPost, {
    content: "Track remains independent",
    vehicleId: ids.vehicleId,
    trackId: ids.trackId,
  })
  expect((await t.query(api.posts.getPost, { postId: connectedId }))?.attachments).toHaveLength(1)
  for (const fields of [
    { vehicleId: ids.vehicleId, coachProfileId: ids.coachProfileId },
    { vehicleId: ids.vehicleId, eventId: ids.eventId },
    { coachProfileId: ids.coachProfileId, eventId: ids.eventId },
  ]) {
    await expect(
      poster.mutation(api.posts.createPost, { content: "Rejected combined post", ...fields })
    ).rejects.toThrow("Attach only one")
  }
  expect(
    (await t.run(({ db }) => db.query("posts").collect())).map((post) => post.content)
  ).toEqual(["Legacy tags", "Track remains independent"])
})

it.each([
  { isActive: false },
  { isApproved: false },
  { deletedAt: 0 },
  { isSuspended: true },
])("does not expose or attach withdrawn vehicles even to their owner: %j", async (patch) => {
  const { t, ids, poster, owner } = await fixture()
  const postId = await poster.mutation(api.posts.createPost, {
    content: "Vehicle before withdrawal",
    vehicleId: ids.vehicleId,
  })
  await t.run(({ db }) => db.patch(ids.vehicleId, patch))
  for (const viewer of [t, poster, owner]) {
    expect(await viewer.query(api.posts.listAttachmentOptions, { type: "vehicle" })).toEqual([])
    expect((await viewer.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  }
  await expect(
    owner.mutation(api.posts.createPost, {
      content: "Cannot re-expose own archive",
      vehicleId: ids.vehicleId,
    })
  ).rejects.toThrow("no longer publicly available")
})

it("withdraws inactive or deleted coaches and missing targets without changing the original post", async () => {
  const { t, ids, poster } = await fixture()
  const postId = await poster.mutation(api.posts.createPost, {
    content: "Retained coaching discussion",
    coachProfileId: ids.coachProfileId,
  })
  await t.run(({ db }) => db.patch(ids.coachProfileId, { isActive: false }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "coach" })).toEqual([])
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  await expect(
    poster.mutation(api.posts.createPost, {
      content: "Unavailable coach",
      coachProfileId: ids.coachProfileId,
    })
  ).rejects.toThrow("no longer publicly available")
  await t.run(({ db }) => db.delete(ids.coachProfileId))
  expect((await t.query(api.posts.getPost, { postId }))?.content).toBe(
    "Retained coaching discussion"
  )
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
})

it.each([
  "meeting",
  "social",
  "other",
] as const)("excludes %s events from public attachment choices and new posts", async (type) => {
  const { t, ids, poster } = await fixture()
  await t.run(({ db }) => db.patch(ids.eventId, { type }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "event" })).toEqual([])
  await expect(
    poster.mutation(api.posts.createPost, { content: "Non-racing event", eventId: ids.eventId })
  ).rejects.toThrow("no longer publicly available")
})

it("withdraws events when their team is inactive/deleted or the event is deleted", async () => {
  const { t, ids, poster } = await fixture()
  const postId = await poster.mutation(api.posts.createPost, {
    content: "Event before withdrawal",
    eventId: ids.eventId,
  })
  await t.run(({ db }) => db.patch(ids.teamId, { isActive: false }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "event" })).toEqual([])
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  await expect(
    poster.mutation(api.posts.createPost, {
      content: "Unavailable team event",
      eventId: ids.eventId,
    })
  ).rejects.toThrow("no longer publicly available")
  await t.run(({ db }) => db.delete(ids.teamId))
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  await t.run(({ db }) => db.delete(ids.eventId))
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
})

it("filters searches against public text only, including after more than twenty other records", async () => {
  const { t, ids } = await fixture()
  await t.run(async ({ db }) => {
    for (let i = 0; i < 24; i++)
      await db.insert("coachProfiles", {
        userId: "owner",
        headline: `Other coach ${i}`,
        bio: "Text",
        location: "Seattle",
        specialties: [],
        isActive: true,
        createdAt: i + 2,
        updatedAt: i + 2,
      })
  })
  expect(
    await t.query(api.posts.listAttachmentOptions, { type: "coach", search: "  AUSTIN  " })
  ).toMatchObject([{ id: ids.coachProfileId }])
  expect(
    await t.query(api.posts.listAttachmentOptions, {
      type: "coach",
      search: "PRIVATE-COACH-CONTACT",
    })
  ).toEqual([])
  expect(
    await t.query(api.posts.listAttachmentOptions, {
      type: "coach",
      search: "private-owner@example.test",
    })
  ).toEqual([])
  expect(
    await t.query(api.posts.listAttachmentOptions, {
      type: "vehicle",
      search: "PRIVATE-PICKUP-STREET",
    })
  ).toEqual([])
  expect(await t.query(api.posts.listAttachmentOptions, { type: "coach" })).toHaveLength(20)
  expect(
    (await t.query(api.posts.listAttachmentOptions, { type: "vehicle", search: "watkins" }))[0]?.id
  ).toBe(ids.vehicleId)
  expect(
    (await t.query(api.posts.listAttachmentOptions, { type: "event", search: "racing team" }))[0]
      ?.id
  ).toBe(ids.eventId)
})

it("limits discovery to three per type and orders only upcoming valid racing events", async () => {
  const { t, ids } = await fixture()
  await t.run(async ({ db }) => {
    for (let i = 0; i < 5; i++)
      await db.insert("teamEvents", {
        teamId: ids.teamId,
        title: `Future practice ${i}`,
        date: `2098-01-0${i + 1}`,
        type: "practice",
        createdBy: "owner",
        createdAt: i + 2,
        updatedAt: i + 2,
      })
    await db.insert("teamEvents", {
      teamId: ids.teamId,
      title: "Past race",
      date: "2020-01-01",
      type: "race",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert("teamEvents", {
      teamId: ids.teamId,
      title: "Invalid race",
      date: "2099-99-99",
      type: "race",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert("teamEvents", {
      teamId: ids.teamId,
      title: "Future meeting",
      date: "2097-01-01",
      type: "meeting",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
  })
  const result = await t.query(api.posts.discover, {})
  expect(result.events.map((event) => event.title)).toEqual([
    "Future practice 0",
    "Future practice 1",
    "Future practice 2",
  ])
  expect(result.vehicles.length).toBeLessThanOrEqual(3)
  expect(result.coaches.length).toBeLessThanOrEqual(3)
})

it("validates activity targets by table and current public visibility without trusting metadata", async () => {
  const { t, ids } = await fixture()
  const activities = await t.run(async ({ db }) => {
    const activity = (
      type: Doc<"activityEvents">["type"],
      targetType: Doc<"activityEvents">["targetType"],
      targetId: string,
      createdAt: number
    ) =>
      db.insert("activityEvents", {
        actorId: "owner",
        type,
        targetType,
        targetId,
        metadata: {
          href: "https://untrusted.example/should-not-be-used",
          title: "Forged display name",
        },
        visibility: "public",
        createdAt,
      })
    return {
      vehicle: await activity("vehicle_listed", "vehicle", ids.vehicleId, 1),
      coach: await activity("coach_listing_created", "coach_service", ids.coachProfileId, 2),
      event: await activity("team_event_created", "team_event", ids.eventId, 3),
      wrongTable: await activity("coach_listing_created", "coach_service", ids.vehicleId, 4),
      legacy: await activity("coach_listing_created", "coach_service", "legacy-coach-service", 5),
      other: await activity("driver_joined_team", "team", ids.teamId, 6),
    }
  })
  const feed = await t.query(api.posts.listFeed, { scope: "for_you" })
  for (const key of ["vehicle", "coach", "event"] as const) {
    const row = feed.find((item) => item._id === activities[key])
    expect(row?.attachments).toHaveLength(1)
    expect(JSON.stringify(row?.attachments)).not.toContain("untrusted.example")
    expect(JSON.stringify(row?.attachments)).not.toContain("Forged display name")
  }
  for (const key of ["wrongTable", "legacy", "other"] as const)
    expect(feed.find((item) => item._id === activities[key])?.attachments).toEqual([])
  await t.run(({ db }) => db.patch(ids.vehicleId, { isActive: false }))
  expect(
    (await t.query(api.posts.listFeed, { scope: "for_you" })).find(
      (item) => item._id === activities.vehicle
    )?.attachments
  ).toEqual([])
})

it("omits private or malformed image keys and falls back only to another known-public key", async () => {
  const { t, ids } = await fixture()
  await t.run(async ({ db }) => {
    await db.patch(ids.imageId, { r2Key: "images/returns/PRIVATE/secret" })
    await db.patch(ids.coachProfileId, { avatarR2Key: "images/damage/PRIVATE/secret" })
  })
  expect((await t.query(api.posts.listAttachmentOptions, { type: "vehicle" }))[0]?.imageR2Key).toBe(
    "images/vehicles/car/secondary"
  )
  expect((await t.query(api.posts.listAttachmentOptions, { type: "coach" }))[0]?.imageR2Key).toBe(
    "images/profiles/owner/user-photo"
  )
  await t.run(async ({ db }) => {
    await db.patch(ids.otherImageId, { r2Key: "images/vehicles/../returns/PRIVATE" })
    await db.patch(ids.ownerId, {
      profileImageR2Key: "images/profiles/%2e%2e/PRIVATE",
      profileImage: "https://arbitrary.example/image",
    })
  })
  expect(
    (await t.query(api.posts.listAttachmentOptions, { type: "vehicle" }))[0]?.imageR2Key
  ).toBeUndefined()
  expect(
    (await t.query(api.posts.listAttachmentOptions, { type: "coach" }))[0]?.imageR2Key
  ).toBeUndefined()
  expect((await t.query(api.posts.listAttachmentOptions, { type: "coach" }))[0]).not.toHaveProperty(
    "imageUrl"
  )
})

it("bounds missing searches to the recent candidate window rather than scanning all profiles", async () => {
  const { t } = await fixture()
  await t.run(async ({ db }) => {
    for (let i = 0; i < PADDOCK_ATTACHMENT_CANDIDATE_LIMIT + 1; i++)
      await db.insert("coachProfiles", {
        userId: "owner",
        headline: `Recent coach ${i}`,
        bio: "Text",
        location: "Seattle",
        specialties: [],
        isActive: true,
        createdAt: i + 2,
        updatedAt: i + 2,
      })
  })
  expect(
    await t.query(api.posts.listAttachmentOptions, { type: "coach", search: "Austin" })
  ).toEqual([])
  expect(
    await t.query(api.posts.listAttachmentOptions, { type: "coach", search: "Recent coach" })
  ).toHaveLength(20)
})

it("finds a primary photo independently of the bounded legacy fallback image window", async () => {
  const { t, ids } = await fixture()
  await t.run(async ({ db }) => {
    await db.delete(ids.imageId)
    await db.delete(ids.otherImageId)
    for (let i = 0; i < PADDOCK_ATTACHMENT_IMAGE_LIMIT + 1; i++)
      await db.insert("vehicleImages", {
        vehicleId: ids.vehicleId,
        r2Key: `images/vehicles/car/legacy-${i}`,
        isPrimary: false,
        order: i,
      })
    await db.insert("vehicleImages", {
      vehicleId: ids.vehicleId,
      r2Key: "images/vehicles/car/selected-primary",
      isPrimary: true,
      order: 999,
    })
  })
  expect((await t.query(api.posts.listAttachmentOptions, { type: "vehicle" }))[0]?.imageR2Key).toBe(
    "images/vehicles/car/selected-primary"
  )
})

it("hides closed open-seat links and never exposes team contact fields", async () => {
  const { t, ids, poster } = await fixture()
  const id = await t.run(({ db }) =>
    db.insert("seatAnnouncements", {
      teamId: ids.teamId,
      eventId: ids.eventId,
      title: "Open race seat",
      description: "Join the race",
      availableSeats: 2,
      status: "open",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
  )
  const options = await t.query(api.posts.listAttachmentOptions, { type: "seat" })
  expect(options).toHaveLength(1)
  expect(options[0]).toMatchObject({
    type: "seat",
    title: "Open race seat",
    href: `/motorsports/seats/${id}`,
  })
  expect(JSON.stringify(options)).not.toMatch(PRIVATE_SEAT_FIELDS)
  const postId = await poster.mutation(api.posts.createPost, {
    content: "Race with us",
    seatAnnouncementId: id,
  })
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  expect(
    (await t.query(api.posts.getPost, { postId, includeSeatAnnouncements: true }))?.attachments
  ).toHaveLength(1)
  for (const scope of ["global", "for_you", "following"] as const) {
    const legacy = await poster.query(api.posts.listFeed, { scope })
    expect(legacy.every((item) => item.attachments.every((a) => a.type !== "seat"))).toBe(true)
    const capable = await poster.query(api.posts.listFeed, {
      scope,
      includeSeatAnnouncements: true,
    })
    expect(capable.some((item) => item.attachments.some((a) => a.type === "seat"))).toBe(true)
  }
  await expect(
    poster.mutation(api.posts.createPost, {
      content: "Two links",
      seatAnnouncementId: id,
      eventId: ids.eventId,
    })
  ).rejects.toThrow(MULTIPLE_ATTACHMENTS)
  await t.run(({ db }) => db.patch(ids.teamId, { isActive: false }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "seat" })).toEqual([])
  await t.run(({ db }) => db.patch(ids.teamId, { isActive: true }))
  await t.run(({ db }) => db.patch(ids.eventId, { date: "2000-01-01" }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "seat" })).toEqual([])
  await t.run(({ db }) => db.patch(ids.eventId, { date: "2099-05-01" }))
  await t.run(({ db }) => db.patch(id, { status: "closed" }))
  expect(await t.query(api.posts.listAttachmentOptions, { type: "seat" })).toEqual([])
  expect((await t.query(api.posts.getPost, { postId }))?.attachments).toEqual([])
  await expect(
    poster.mutation(api.posts.createPost, { content: "Closed", seatAnnouncementId: id })
  ).rejects.toThrow(UNAVAILABLE_ATTACHMENT)
})
