// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
async function fixture() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ({ db }) => {
    for (const id of ["owner", "driver", "other"])
      await db.insert("users", { externalId: id, name: id, phone: "SECRET" })
    const teamId = await db.insert("teams", {
      ownerId: "owner",
      name: "Race team",
      description: "Team",
      location: "Track",
      specialties: [],
      availableSeats: 2,
      requirements: [],
      contactInfo: { email: "SECRET" },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("teamEvents", {
      teamId,
      title: "Race",
      date: "2099-06-01",
      type: "race",
      createdBy: "owner",
      createdAt: 1,
      updatedAt: 1,
    })
    const profileId = await db.insert("driverProfiles", {
      userId: "driver",
      bio: "Driver",
      experience: "advanced",
      licenses: [],
      preferredCategories: [],
      availability: [],
      location: "Track",
      contactInfo: { email: "SECRET" },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return { teamId, eventId, profileId }
  })
  const owner = t.withIdentity({ subject: "owner" }),
    driver = t.withIdentity({ subject: "driver" }),
    other = t.withIdentity({ subject: "other" })
  const args = {
    teamId: ids.teamId,
    eventId: ids.eventId,
    title: "Race seat",
    description: "Join us at the track",
    availableSeats: 2,
  }
  const id = await owner.mutation(api.grid.create, {
    teamId: ids.teamId,
    eventId: ids.eventId,
    title: args.title,
    description: args.description,
    availableSeats: 2,
  })
  return { t, owner, driver, other, ids, id, args }
}
it("publishes only safe summaries and restricts team ownership", async () => {
  const f = await fixture()
  const rows = await f.t.query(api.grid.list, {})
  expect(rows).toHaveLength(1)
  expect(JSON.stringify(rows)).not.toContain("SECRET")
  await expect(f.other.mutation(api.grid.create, f.args)).rejects.toThrow()
  await expect(f.t.mutation(api.grid.create, f.args)).rejects.toThrow()
  await expect(
    f.other.mutation(api.grid.setStatus, { id: f.id, status: "closed" })
  ).rejects.toThrow()
  await f.owner.mutation(api.grid.setStatus, { id: f.id, status: "closed" })
  expect(await f.t.query(api.grid.list, {})).toEqual([])
  expect(await f.t.query(api.grid.get, { id: f.id })).toMatchObject({ status: "closed" })
})
it("denies invalid event associations, dates and counts", async () => {
  const f = await fixture()
  await expect(
    f.owner.mutation(api.grid.create, { ...f.args, availableSeats: 0 })
  ).rejects.toThrow()
  await f.t.run(({ db }) => db.patch(f.ids.eventId, { date: "2020-01-01" }))
  expect(await f.t.query(api.grid.list, {})).toEqual([])
  await expect(f.owner.mutation(api.grid.create, f.args)).rejects.toThrow()
  await expect(
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "I would like to inquire" })
  ).rejects.toThrow()
})
it("routes one inquiry into participant-only inbox, deduplicates and preserves capacity", async () => {
  const f = await fixture()
  const args = { id: f.id, message: "I would like to discuss this race" }
  const a = await f.driver.mutation(api.grid.inquire, args),
    b = await f.driver.mutation(api.grid.inquire, args)
  expect(a).toEqual(b)
  await f.t.run(async ({ db }) => {
    expect(await db.query("messages").collect()).toHaveLength(1)
    expect(await db.query("seatBookings").collect()).toHaveLength(0)
    expect(await db.query("payments").collect()).toHaveLength(0)
    expect((await db.get(f.id))?.availableSeats).toBe(2)
  })
  for (const who of [f.owner, f.driver]) {
    const value = await who.query(api.conversations.getById, {
      conversationId: a.conversationId,
      userId: who === f.owner ? "owner" : "driver",
    })
    expect(JSON.stringify(value)).not.toContain("SECRET")
  }
  await expect(
    f.other.query(api.conversations.getById, { conversationId: a.conversationId, userId: "other" })
  ).rejects.toThrow()
})
it("rejects anonymous, own-team and driverless inquiries", async () => {
  const f = await fixture()
  const args = { id: f.id, message: "I would like this seat" }
  for (const who of [f.t, f.owner, f.other])
    await expect(who.mutation(api.grid.inquire, args)).rejects.toThrow()
})
it.each([
  "block",
  "banned",
  "deleting",
  "inactive",
])("rejects inquiry for %s party", async (kind) => {
  const f = await fixture()
  await f.t.run(async ({ db }) => {
    if (kind === "block")
      await db.insert("userBlocks", { blockerId: "owner", blockedUserId: "driver", createdAt: 1 })
    if (kind === "banned") {
      const u = await db
        .query("users")
        .filter((q) => q.eq(q.field("externalId"), "driver"))
        .first()
      if (!u) throw new Error("Missing test user")
      await db.patch(u._id, { isBanned: true })
    }
    if (kind === "deleting")
      await db.insert("accountDeletionIntents", {
        subject: "owner",
        status: "locked",
        createdAt: 1,
        updatedAt: 1,
      })
    if (kind === "inactive") await db.patch(f.ids.teamId, { isActive: false })
  })
  await expect(
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "I would like this seat" })
  ).rejects.toThrow()
})
it("never reuses inquiry addressed to a former team owner", async () => {
  const f = await fixture()
  await f.driver.mutation(api.grid.inquire, { id: f.id, message: "Discuss this seat please" })
  await f.t.run(({ db }) => db.patch(f.ids.teamId, { ownerId: "other" }))
  await expect(
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "Discuss this seat please" })
  ).rejects.toThrow("owner changed")
})

it("validates event team ownership and reopens only eligible announcements", async () => {
  const f = await fixture()
  await f.owner.mutation(api.grid.update, {
    id: f.id,
    title: "Updated seat",
    description: "Updated seat information",
    availableSeats: 1,
  })
  await f.owner.mutation(api.grid.setStatus, { id: f.id, status: "closed" })
  await expect(
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "Please discuss this seat" })
  ).rejects.toThrow()
  await f.owner.mutation(api.grid.setStatus, { id: f.id, status: "open" })
  await f.t.run(({ db }) => db.patch(f.ids.eventId, { type: "meeting" }))
  expect(await f.t.query(api.grid.list, {})).toEqual([])
  await expect(f.owner.mutation(api.grid.create, f.args)).rejects.toThrow()
})
it("concurrent inquiry retries create one message and conversation", async () => {
  const f = await fixture()
  const results = await Promise.all([
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "Please discuss this seat" }),
    f.driver.mutation(api.grid.inquire, { id: f.id, message: "Please discuss this seat" }),
  ])
  expect(results[0]).toEqual(results[1])
  await f.t.run(async ({ db }) => {
    expect(await db.query("conversations").collect()).toHaveLength(1)
    expect(await db.query("messages").collect()).toHaveLength(1)
  })
})

it("rejects cross-team event substitution and keeps owned workspace private", async () => {
  const f = await fixture()
  const otherTeam = await f.t.run(async ({ db }) => {
    const team = await db.get(f.ids.teamId)
    if (!team) throw new Error("Missing fixture team")
    const { _id, _creationTime, ...data } = team
    return db.insert("teams", { ...data, ownerId: "other", name: "Other team" })
  })
  await expect(
    f.owner.mutation(api.grid.create, { ...f.args, teamId: otherTeam })
  ).rejects.toThrow()
  await f.t.run(({ db }) => db.patch(f.ids.eventId, { teamId: otherTeam }))
  await expect(f.owner.mutation(api.grid.create, f.args)).rejects.toThrow()
  expect(await f.t.query(api.grid.list, {})).toEqual([])
  const workspace = await f.other.query(api.grid.workspace, {})
  expect(workspace.teams.map((team) => team._id)).toEqual([otherTeam])
  expect(workspace.announcements).toEqual([])
  await expect(f.t.query(api.grid.workspace, {})).rejects.toThrow()
})

it("reopens a sender-deleted inquiry once without resurrecting deleted history", async () => {
  const f = await fixture()
  const args = { id: f.id, message: "Please discuss this seat" }
  const first = await f.driver.mutation(api.grid.inquire, args)
  await f.driver.mutation(api.conversations.deleteConversation, first)
  await expect(
    f.driver.query(api.conversations.getById, { ...first, userId: "driver" })
  ).rejects.toThrow()
  const results = await Promise.all([
    f.driver.mutation(api.grid.inquire, {
      ...args,
      message: "A fresh inquiry after hiding the conversation",
    }),
    f.driver.mutation(api.grid.inquire, {
      ...args,
      message: "A fresh inquiry after hiding the conversation",
    }),
  ])
  expect(results).toEqual([first, first])
  const conversation = await f.driver.query(api.conversations.getById, {
    ...first,
    userId: "driver",
  })
  expect(conversation?.deletedByRenter).toBe(false)
  const driverMessages = await f.driver.query(api.messages.getByConversation, {
    ...first,
    userId: "driver",
  })
  expect(driverMessages).toHaveLength(1)
  expect(driverMessages[0]?.content).toContain("fresh inquiry")
  const ownerMessages = await f.owner.query(api.messages.getByConversation, {
    ...first,
    userId: "owner",
  })
  expect(ownerMessages).toHaveLength(2)
  await f.t.run(async ({ db }) => {
    expect(await db.query("conversations").collect()).toHaveLength(1)
  })
})

it("does not unhide the receiver or resend on an ordinary visible retry", async () => {
  const f = await fixture()
  const args = { id: f.id, message: "Please discuss this seat" }
  const first = await f.driver.mutation(api.grid.inquire, args)
  await f.owner.mutation(api.conversations.deleteConversation, first)
  expect(await f.driver.mutation(api.grid.inquire, args)).toEqual(first)
  await expect(
    f.owner.query(api.conversations.getById, { ...first, userId: "owner" })
  ).rejects.toThrow()
  await f.t.run(async ({ db }) => {
    expect(await db.query("messages").collect()).toHaveLength(1)
  })
})

it("reopens an archived thread and respects a hidden receiver's cutoff", async () => {
  const f = await fixture()
  const args = { id: f.id, message: "Please discuss this seat" }
  const first = await f.driver.mutation(api.grid.inquire, args)
  await f.owner.mutation(api.conversations.deleteConversation, first)
  await f.t.run(({ db }) => db.patch(first.conversationId, { isActive: false }))
  expect(
    await f.driver.mutation(api.grid.inquire, { ...args, message: "New inquiry after archive" })
  ).toEqual(first)
  const ownerMessages = await f.owner.query(api.messages.getByConversation, {
    ...first,
    userId: "owner",
  })
  expect(ownerMessages).toHaveLength(1)
  expect(ownerMessages[0]?.content).toContain("after archive")
  const thread = await f.owner.query(api.conversations.getById, { ...first, userId: "owner" })
  expect(thread?.isActive).toBe(true)
  expect(thread?.unreadCountOwner).toBe(1)
})
