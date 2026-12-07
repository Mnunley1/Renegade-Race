// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { internal } from "./_generated/api"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>
  }
).glob("./**/*.ts")
const deployment = "https://earnest-panther-585.convex.cloud"
beforeEach(() => vi.stubEnv("CONVEX_CLOUD_URL", deployment))
afterEach(() => vi.unstubAllEnvs())

async function setup() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ({ db }) => {
    const trackId = await db.insert("tracks", {
      name: "Synthetic",
      location: "Test",
      isActive: true,
    })
    const vehicleId = await db.insert("vehicles", {
      ownerId: "test-host",
      trackId,
      make: "Synthetic",
      model: "Price Review",
      year: 2026,
      dailyRate: 1000,
      description: "Synthetic only",
      amenities: [],
      addOns: [
        {
          name: "Tires",
          price: 150,
          description: "Keep this description",
          priceType: "daily",
          isRequired: true,
        },
      ],
      damageDepositAmount: 12345,
      isActive: true,
      isApproved: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const reservationId = await db.insert("reservations", {
      vehicleId,
      renterId: "test-renter",
      ownerId: "test-host",
      startDate: "2030-01-01",
      endDate: "2030-01-01",
      totalDays: 1,
      dailyRate: 1000,
      totalAmount: 1150,
      addOns: [{ name: "Tires", price: 150, priceType: "daily" }],
      quoteVersion: 1,
      status: "approved",
      createdAt: 1,
      updatedAt: 1,
    })
    return { vehicleId, reservationId }
  })
  const item = {
    vehicleId: ids.vehicleId,
    expected: {
      ownerId: "test-host",
      dailyRate: 1000,
      addOns: [{ name: "Tires", price: 150, priceType: "daily" as const, isRequired: true }],
      pricingUnit: null,
    },
    approved: {
      dailyRate: 100000,
      addOns: [{ name: "Tires", price: 15000, priceType: "daily" as const, isRequired: true }],
    },
    evidenceRef: "synthetic-reviewed-prices",
    reason: "Synthetic operator test only",
  }
  const args = {
    environment: "staging" as const,
    expectedDeploymentUrl: deployment,
    batchId: "synthetic-review-001",
    operatorRef: "operator-test",
    dryRun: true,
    corrections: [item],
  }
  return { t, ids, item, args }
}

it("dry-runs every correction without changing prices, quotes or audit logs", async () => {
  const { t, args, ids } = await setup()
  const before = await t.run(({ db }) => db.get(ids.reservationId))
  const result = await t.mutation(internal.rentalPricingReview.applyReviewedBatch, args)
  expect(result.listings[0].after.dailyRate).toBe(100000)
  expect(await t.run(({ db }) => db.get(ids.vehicleId))).toMatchObject({ dailyRate: 1000 })
  expect(await t.run(({ db }) => db.get(ids.reservationId))).toEqual(before)
  expect(await t.run(({ db }) => db.query("auditLogs").collect())).toEqual([])
})

it("applies once, preserves non-price metadata and reservations, and audits exact before/after", async () => {
  const { t, args, ids } = await setup()
  const before = await t.run(({ db }) => db.get(ids.reservationId))
  const first = await t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
    ...args,
    dryRun: false,
  })
  expect(first.listings[0].alreadyApplied).toBe(false)
  const vehicle = await t.run(({ db }) => db.get(ids.vehicleId))
  expect(vehicle).toMatchObject({
    dailyRate: 100000,
    pricingUnit: "usd_cents_v1",
    damageDepositAmount: 12345,
    addOns: [
      {
        name: "Tires",
        price: 15000,
        description: "Keep this description",
        priceType: "daily",
        isRequired: true,
      },
    ],
  })
  expect(await t.run(({ db }) => db.get(ids.reservationId))).toEqual(before)
  const logs = await t.run(({ db }) => db.query("auditLogs").collect())
  expect(logs).toHaveLength(2)
  expect(logs.find((x) => x.action === "rental_pricing_correction")).toMatchObject({
    previousState: args.corrections[0].expected,
    metadata: { evidenceRef: "synthetic-reviewed-prices" },
  })
  const retry = await t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
    ...args,
    dryRun: false,
  })
  expect(retry.listings[0].alreadyApplied).toBe(true)
  expect(await t.run(({ db }) => db.get(ids.vehicleId))).toEqual(vehicle)
  expect(await t.run(({ db }) => db.query("auditLogs").collect())).toEqual(logs)
})

it.each([
  "dailyRate",
  "ownerId",
  "pricingUnit",
  "addOns",
] as const)("refuses stale %s snapshots", async (field) => {
  const { t, args, ids } = await setup()
  const patch = {
    dailyRate: 1001,
    ownerId: "different-owner",
    pricingUnit: "usd_cents_v1" as const,
    addOns: [{ name: "Tires", price: 151 }],
  }
  await t.run(({ db }) => db.patch(ids.vehicleId, { [field]: patch[field] }))
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, { ...args, dryRun: false })
  ).rejects.toThrow("changed")
  expect(await t.run(({ db }) => db.query("auditLogs").collect())).toEqual([])
})

it("preflights the entire batch and never applies an earlier valid row on later drift", async () => {
  const { t, args, item, ids } = await setup()
  const second = await t.run(async ({ db }) => {
    const original = await db.get(ids.vehicleId)
    if (!original) throw new Error("fixture missing")
    const { _id: _ignored, _creationTime: _time, ...copy } = original
    return db.insert("vehicles", { ...copy, ownerId: "other-owner" })
  })
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      dryRun: false,
      corrections: [item, { ...item, vehicleId: second }],
    })
  ).rejects.toThrow("changed")
  expect(await t.run(({ db }) => db.get(ids.vehicleId))).toMatchObject({ dailyRate: 1000 })
  expect(await t.run(({ db }) => db.query("auditLogs").collect())).toEqual([])
})

it.each([
  "name",
  "priceType",
  "isRequired",
])("rejects changes to add-on %s terms", async (field) => {
  const { t, args, item } = await setup()
  const change = { name: "New extra", priceType: "one-time", isRequired: false }
  const altered = {
    ...item,
    approved: {
      ...item.approved,
      addOns: [{ ...item.approved.addOns[0], [field]: change[field as keyof typeof change] }],
    },
  }
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      corrections: [altered],
    } as typeof args)
  ).rejects.toThrow("identity or terms")
})

it.each([
  1000.5,
  -100,
  Number.MAX_SAFE_INTEGER,
])("rejects invalid approved cents %s", async (dailyRate) => {
  const { t, args, item } = await setup()
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      corrections: [{ ...item, approved: { ...item.approved, dailyRate } }],
    })
  ).rejects.toThrow("integer USD cents")
})

it("refuses to confirm a fractional legacy deposit without rewriting it", async () => {
  const { t, args, ids } = await setup()
  await t.run(({ db }) => db.patch(ids.vehicleId, { damageDepositAmount: 123.45 }))
  await expect(t.mutation(internal.rentalPricingReview.applyReviewedBatch, args)).rejects.toThrow(
    "Damage deposit"
  )
  expect(await t.run(({ db }) => db.get(ids.vehicleId))).toMatchObject({
    damageDepositAmount: 123.45,
    dailyRate: 1000,
  })
})

it("refuses a wrong deployment or environment even on a dry run", async () => {
  const { t, args } = await setup()
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      environment: "production",
    })
  ).rejects.toThrow("deployment mismatch")
  vi.stubEnv("CONVEX_CLOUD_URL", "https://hidden-greyhound-476.convex.cloud")
  await expect(t.mutation(internal.rentalPricingReview.applyReviewedBatch, args)).rejects.toThrow(
    "deployment mismatch"
  )
})

it("rejects duplicate rows, missing evidence, changed retry batches and post-correction drift", async () => {
  const { t, args, item, ids } = await setup()
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      corrections: [item, item],
    })
  ).rejects.toThrow("duplicate")
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      corrections: [{ ...item, evidenceRef: "" }],
    })
  ).rejects.toThrow("evidence")
  await t.mutation(internal.rentalPricingReview.applyReviewedBatch, { ...args, dryRun: false })
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, {
      ...args,
      operatorRef: "changed-operator",
    })
  ).rejects.toThrow("different reviewed")
  await t.run(({ db }) => db.patch(ids.vehicleId, { dailyRate: 200000 }))
  await expect(
    t.mutation(internal.rentalPricingReview.applyReviewedBatch, { ...args, dryRun: false })
  ).rejects.toThrow("retry differs")
})
