// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import {
  RENTAL_PRICING_UNIT,
  rentalPricingUnitForWrite,
  validateRentalPriceWrite,
} from "./rentalPricingUnits"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const vehicleData = {
  make: "BMW",
  model: "Synthetic pricing audit",
  year: 2026,
  dailyRate: 100000,
  description: "Synthetic",
  amenities: [],
  addOns: [{ name: "Tires", price: 12500 }],
}

async function fixture() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async ({ db }) => {
    const userId = await db.insert("users", { externalId: "host", name: "Synthetic host" })
    const trackId = await db.insert("tracks", {
      name: "Synthetic track",
      location: "Test",
      isActive: true,
    })
    const vehicleId = await db.insert("vehicles", {
      ...vehicleData,
      dailyRate: 1399.5,
      addOns: [{ name: "Legacy tires", price: 75.5 }],
      damageDepositAmount: 150.5,
      ownerId: "host",
      trackId,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return { userId, trackId, vehicleId }
  })
  return { t, owner: t.withIdentity({ subject: "host" }), ...ids }
}

describe("rental price storage contracts", () => {
  it.each([
    99,
    -1,
    100.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    5_000_001,
  ])("rejects invalid newly authored daily cents %s", (dailyRate) => {
    expect(() => validateRentalPriceWrite({ dailyRate })).toThrow("Daily rate")
  })
  it.each([
    -1,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    100_001,
  ])("rejects invalid newly authored add-on cents %s", (price) => {
    expect(() =>
      validateRentalPriceWrite({ dailyRate: 100, addOns: [{ name: "A", price }] })
    ).toThrow("Add-on price")
  })
  it("allows boundary rates, free add-ons and incomplete zero-dollar drafts", () => {
    expect(() =>
      validateRentalPriceWrite({ dailyRate: 100, addOns: [{ name: "Free", price: 0 }] })
    ).not.toThrow()
    expect(() => validateRentalPriceWrite({ dailyRate: 5_000_000 })).not.toThrow()
    expect(() =>
      validateRentalPriceWrite({ dailyRate: 0 }, undefined, { draft: true })
    ).not.toThrow()
    expect(() => validateRentalPriceWrite({ dailyRate: 0 })).toThrow()
  })
  it("does not infer whether small integer amounts are dollars or cents", () => {
    expect(rentalPricingUnitForWrite({ dailyRate: 1000 })).toBeUndefined()
    expect(rentalPricingUnitForWrite({ dailyRate: 1000, pricingUnit: RENTAL_PRICING_UNIT })).toBe(
      RENTAL_PRICING_UNIT
    )
  })
  it("preserves a legacy fractional snapshot but requires complete validation before marking it", () => {
    const legacy = { dailyRate: 1399.5, addOns: [{ name: "Tires", price: 75.5 }] }
    expect(rentalPricingUnitForWrite(legacy, legacy)).toBeUndefined()
    expect(() =>
      rentalPricingUnitForWrite({ ...legacy, pricingUnit: RENTAL_PRICING_UNIT }, legacy)
    ).toThrow()
  })
  it.each([
    { name: "New tires", price: 75.5 },
    { name: "Tires", price: 75.5, priceType: "daily" as const },
    { name: "Tires", price: 75.5, isRequired: true },
  ])("validates a changed add-on identity or charging rule despite the same indexed legacy amount: %j", (addOn) => {
    const legacy = { dailyRate: 1399.5, addOns: [{ name: "Tires", price: 75.5 }] }
    expect(() => rentalPricingUnitForWrite({ ...legacy, addOns: [addOn] }, legacy)).toThrow(
      "Add-on price"
    )
  })
  it("preserves unchanged legacy add-on terms when their implicit defaults become explicit", () => {
    const legacy = { dailyRate: 1399.5, addOns: [{ name: "Tires", price: 75.5 }] }
    expect(
      rentalPricingUnitForWrite(
        {
          ...legacy,
          addOns: [{ name: "Tires", price: 75.5, priceType: "one-time", isRequired: false }],
        },
        legacy
      )
    ).toBeUndefined()
  })
  it("retains the marker for unchanged prices and clears it for an unmarked price edit", () => {
    const previous = { ...vehicleData, pricingUnit: RENTAL_PRICING_UNIT }
    expect(rentalPricingUnitForWrite({ ...vehicleData }, previous)).toBe(RENTAL_PRICING_UNIT)
    expect(
      rentalPricingUnitForWrite({ ...vehicleData, dailyRate: 100001 }, previous)
    ).toBeUndefined()
    expect(
      rentalPricingUnitForWrite(
        { ...vehicleData, addOns: [{ name: "Tires", price: 12500, priceType: "daily" }] },
        previous
      )
    ).toBeUndefined()
    expect(
      rentalPricingUnitForWrite(
        { ...vehicleData, dailyRate: 100001, pricingUnit: RENTAL_PRICING_UNIT },
        previous
      )
    ).toBe(RENTAL_PRICING_UNIT)
  })
})

describe("vehicle and draft price write boundaries", () => {
  it("validates create payloads without silently marking old clients or multiplying amounts", async () => {
    const { t, owner, trackId } = await fixture()
    await expect(
      owner.mutation(api.vehicles.createVehicleWithImages, {
        ...vehicleData,
        dailyRate: 1000.5,
        trackId,
        images: [],
      })
    ).rejects.toThrow("Daily rate")
    const legacyId = await owner.mutation(api.vehicles.createVehicleWithImages, {
      ...vehicleData,
      dailyRate: 1000,
      trackId,
      images: [],
    })
    const explicitId = await owner.mutation(api.vehicles.createVehicleWithImages, {
      ...vehicleData,
      pricingUnit: RENTAL_PRICING_UNIT,
      trackId,
      images: [],
    })
    expect(await t.run(({ db }) => db.get(legacyId))).toMatchObject({ dailyRate: 1000 })
    expect((await t.run(({ db }) => db.get(legacyId)))?.pricingUnit).toBeUndefined()
    expect(await t.run(({ db }) => db.get(explicitId))).toMatchObject({
      dailyRate: 100000,
      pricingUnit: RENTAL_PRICING_UNIT,
    })
  })
  it("preserves raw legacy values on unrelated and full-form roundtrips", async () => {
    const { t, owner, vehicleId } = await fixture()
    await owner.mutation(api.vehicles.update, { id: vehicleId, description: "Unrelated edit" })
    await owner.mutation(api.vehicles.update, {
      id: vehicleId,
      dailyRate: 1399.5,
      addOns: [{ name: "Legacy tires", price: 75.5 }],
      damageDepositAmount: 150.5,
    })
    expect(await t.run(({ db }) => db.get(vehicleId))).toMatchObject({
      dailyRate: 1399.5,
      addOns: [{ price: 75.5 }],
      damageDepositAmount: 150.5,
    })
    expect((await t.run(({ db }) => db.get(vehicleId)))?.pricingUnit).toBeUndefined()
  })
  it("checks every amount before confirming the complete snapshot", async () => {
    const { t, owner, vehicleId } = await fixture()
    await expect(
      owner.mutation(api.vehicles.update, { id: vehicleId, pricingUnit: RENTAL_PRICING_UNIT })
    ).rejects.toThrow("Daily rate")
    await expect(
      owner.mutation(api.vehicles.update, {
        id: vehicleId,
        dailyRate: 139900,
        pricingUnit: RENTAL_PRICING_UNIT,
      })
    ).rejects.toThrow("Add-on price")
    await expect(
      owner.mutation(api.vehicles.update, {
        id: vehicleId,
        dailyRate: 139900,
        addOns: [{ name: "Legacy tires", price: 7500 }],
        pricingUnit: RENTAL_PRICING_UNIT,
      })
    ).rejects.toThrow("Damage deposit")
    await owner.mutation(api.vehicles.update, {
      id: vehicleId,
      dailyRate: 139900,
      addOns: [{ name: "Legacy tires", price: 7500 }],
      damageDepositAmount: 15000,
      pricingUnit: RENTAL_PRICING_UNIT,
    })
    expect(await t.run(({ db }) => db.get(vehicleId))).toMatchObject({
      dailyRate: 139900,
      pricingUnit: RENTAL_PRICING_UNIT,
    })
    await owner.mutation(api.vehicles.update, { id: vehicleId, description: "Updated copy" })
    expect((await t.run(({ db }) => db.get(vehicleId)))?.pricingUnit).toBe(RENTAL_PRICING_UNIT)
    await owner.mutation(api.vehicles.update, { id: vehicleId, dailyRate: 140000 })
    expect((await t.run(({ db }) => db.get(vehicleId)))?.pricingUnit).toBeUndefined()
  })
  it("rejects invalid changes and preserves ownership checks", async () => {
    const { t, owner, vehicleId } = await fixture()
    await expect(
      owner.mutation(api.vehicles.update, { id: vehicleId, dailyRate: 1399.6 })
    ).rejects.toThrow("Daily rate")
    await expect(
      owner.mutation(api.vehicles.update, {
        id: vehicleId,
        addOns: [{ name: "Legacy tires", price: -1 }],
      })
    ).rejects.toThrow("Add-on price")
    await expect(
      owner.mutation(api.vehicles.update, { id: vehicleId, damageDepositAmount: 0.5 })
    ).rejects.toThrow("Damage deposit")
    await expect(
      t.mutation(api.vehicles.update, {
        id: vehicleId,
        dailyRate: 100000,
        pricingUnit: RENTAL_PRICING_UNIT,
      })
    ).rejects.toThrow("Not authenticated")
    await expect(
      t.withIdentity({ subject: "unrelated" }).mutation(api.vehicles.update, {
        id: vehicleId,
        dailyRate: 100000,
        pricingUnit: RENTAL_PRICING_UNIT,
      })
    ).rejects.toThrow("Not authorized")
  })
  it("guards draft prices while preserving progress and unchanged legacy values", async () => {
    const { t, owner, userId } = await fixture()
    await owner.mutation(api.users.saveOnboardingDraft, {
      vehicleData: { ...vehicleData, dailyRate: 0, pricingUnit: RENTAL_PRICING_UNIT },
    })
    expect(
      (await t.run(({ db }) => db.get(userId)))?.hostOnboardingDraft?.vehicleData
    ).toMatchObject({ dailyRate: 0, pricingUnit: RENTAL_PRICING_UNIT })
    await t.run(({ db }) =>
      db.patch(userId, {
        hostOnboardingDraft: { vehicleData: { ...vehicleData, dailyRate: 1399.5 } },
      })
    )
    await owner.mutation(api.users.saveOnboardingDraft, { currentStep: 3 })
    await owner.mutation(api.users.saveOnboardingDraft, {
      vehicleData: { ...vehicleData, dailyRate: 1399.5, description: "Unrelated draft edit" },
    })
    expect(
      (await t.run(({ db }) => db.get(userId)))?.hostOnboardingDraft?.vehicleData?.dailyRate
    ).toBe(1399.5)
    await expect(
      owner.mutation(api.users.saveOnboardingDraft, {
        vehicleData: { ...vehicleData, dailyRate: 1399.6 },
      })
    ).rejects.toThrow("Daily rate")
    await expect(
      owner.mutation(api.users.saveOnboardingDraft, {
        vehicleData: { ...vehicleData, dailyRate: 1399.5, pricingUnit: RENTAL_PRICING_UNIT },
      })
    ).rejects.toThrow("Daily rate")
    await owner.mutation(api.users.saveOnboardingDraft, {
      vehicleData: { ...vehicleData, dailyRate: 139900, pricingUnit: RENTAL_PRICING_UNIT },
    })
    await owner.mutation(api.users.saveOnboardingDraft, { currentStep: 4 })
    expect(
      (await t.run(({ db }) => db.get(userId)))?.hostOnboardingDraft?.vehicleData
    ).toMatchObject({ dailyRate: 139900, pricingUnit: RENTAL_PRICING_UNIT })
  })
})
