import { v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { internalMutation } from "./_generated/server"
import { RENTAL_PRICING_UNIT, validateRentalPriceWrite } from "./rentalPricingUnits"

// Deliberately fail closed if this project's deployment bindings change.
const DEPLOYMENTS = {
  staging: "https://earnest-panther-585.convex.cloud",
  production: "https://hidden-greyhound-476.convex.cloud",
} as const

const addOnPrice = v.object({
  name: v.string(),
  price: v.number(),
  priceType: v.optional(v.union(v.literal("daily"), v.literal("one-time"))),
  isRequired: v.optional(v.boolean()),
})
const prices = v.object({ dailyRate: v.number(), addOns: v.array(addOnPrice) })
const correction = v.object({
  vehicleId: v.id("vehicles"),
  expected: v.object({
    ownerId: v.string(),
    dailyRate: v.number(),
    addOns: v.array(addOnPrice),
    pricingUnit: v.union(v.null(), v.literal("usd_cents_v1")),
  }),
  approved: prices,
  evidenceRef: v.string(),
  reason: v.string(),
})

type AddOn = {
  name: string
  price: number
  priceType?: "daily" | "one-time"
  isRequired?: boolean
}
function snapshot(record: {
  ownerId: string
  dailyRate: number
  addOns: AddOn[]
  pricingUnit?: typeof RENTAL_PRICING_UNIT | null
}) {
  return JSON.stringify({
    ownerId: record.ownerId,
    dailyRate: record.dailyRate,
    addOns: record.addOns.map(({ name, price, priceType, isRequired }) => ({
      name,
      price,
      priceType: priceType ?? "one-time",
      isRequired: isRequired ?? false,
    })),
    pricingUnit: record.pricingUnit ?? null,
  })
}
function reference(value: string, label: string) {
  if (value.trim().length < 4 || value.length > 500) throw new Error(`Invalid ${label}`)
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => `${JSON.stringify(key)}:${canonical(v)}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

/** Operator-only, explicitly targeted, all-or-nothing price corrections. Never reprices bookings. */
export const applyReviewedBatch = internalMutation({
  args: {
    environment: v.union(v.literal("staging"), v.literal("production")),
    expectedDeploymentUrl: v.string(),
    batchId: v.string(),
    operatorRef: v.string(),
    dryRun: v.boolean(),
    corrections: v.array(correction),
  },
  handler: async (ctx, args) => {
    if (
      args.expectedDeploymentUrl !== DEPLOYMENTS[args.environment] ||
      args.expectedDeploymentUrl !== process.env.CONVEX_CLOUD_URL
    )
      throw new Error("Pricing correction deployment mismatch")
    reference(args.batchId, "batch ID")
    reference(args.operatorRef, "operator reference")
    if (
      args.corrections.length === 0 ||
      args.corrections.length > 25 ||
      new Set(args.corrections.map((item) => item.vehicleId)).size !== args.corrections.length
    )
      throw new Error("Invalid or duplicate correction batch")
    const batchEntity = `rental-pricing-batch:${args.batchId}`
    const batchRecord = await ctx.db
      .query("auditLogs")
      .withIndex("by_entity", (q) => q.eq("entityType", "vehicle").eq("entityId", batchEntity))
      .filter((q) => q.eq(q.field("action"), "rental_pricing_batch"))
      .unique()
    const reviewedBatch = {
      environment: args.environment,
      deploymentUrl: args.expectedDeploymentUrl,
      operatorRef: args.operatorRef,
      corrections: args.corrections,
    }
    if (batchRecord && canonical(batchRecord.metadata) !== canonical(reviewedBatch)) {
      throw new Error("Batch ID is already bound to a different reviewed correction")
    }

    const checked: {
      item: (typeof args.corrections)[number]
      vehicle: Doc<"vehicles">
      alreadyApplied: boolean
    }[] = []
    for (const item of args.corrections) {
      reference(item.evidenceRef, "price evidence")
      reference(item.reason, "correction reason")
      validateRentalPriceWrite(item.approved, undefined, { confirmAll: true })
      // A money correction cannot add/remove/rename extras or alter their charging rules.
      if (
        item.expected.addOns.length !== item.approved.addOns.length ||
        item.expected.addOns.some((before, index) => {
          const after = item.approved.addOns[index]
          return (
            !after ||
            before.name !== after.name ||
            (before.priceType ?? "one-time") !== (after.priceType ?? "one-time") ||
            (before.isRequired ?? false) !== (after.isRequired ?? false)
          )
        })
      )
        throw new Error("Price correction cannot change add-on identity or terms")
      const vehicle = await ctx.db.get(item.vehicleId)
      if (!vehicle) throw new Error("Correction listing not found")
      validateRentalPriceWrite(
        {
          ...item.approved,
          damageDepositAmount: vehicle.damageDepositAmount,
        },
        undefined,
        { confirmAll: true }
      )
      const previous = await ctx.db
        .query("auditLogs")
        .withIndex("by_entity", (q) => q.eq("entityType", "vehicle").eq("entityId", item.vehicleId))
        .filter((q) => q.eq(q.field("action"), "rental_pricing_correction"))
        .collect()
      const prior = previous.find((entry) => entry.metadata?.batchId === args.batchId)
      if (!!prior !== !!batchRecord) throw new Error("Incomplete correction audit trail")
      const target = {
        ownerId: item.expected.ownerId,
        ...item.approved,
        pricingUnit: RENTAL_PRICING_UNIT,
      }
      if (prior) {
        if (
          canonical(prior.metadata?.correction) !== canonical(item) ||
          prior.metadata?.operatorRef !== args.operatorRef ||
          snapshot(vehicle) !== snapshot(target)
        )
          throw new Error("Correction retry differs from the reviewed batch or current listing")
      } else if (snapshot(vehicle) !== snapshot(item.expected)) {
        throw new Error("Listing pricing or ownership changed; correction stopped")
      }
      checked.push({ item, vehicle, alreadyApplied: !!prior })
    }

    if (!args.dryRun) {
      for (const { item, vehicle, alreadyApplied } of checked) {
        if (alreadyApplied) continue
        const addOns = vehicle.addOns.map((addOn, index) => {
          const approved = item.approved.addOns[index]
          if (!approved) throw new Error("Missing approved add-on price")
          return { ...addOn, price: approved.price }
        })
        await ctx.db.patch(item.vehicleId, {
          dailyRate: item.approved.dailyRate,
          addOns,
          pricingUnit: RENTAL_PRICING_UNIT,
          updatedAt: Date.now(),
        })
        await ctx.db.insert("auditLogs", {
          entityType: "vehicle",
          entityId: item.vehicleId,
          action: "rental_pricing_correction",
          previousState: item.expected,
          newState: { ...item.approved, pricingUnit: RENTAL_PRICING_UNIT },
          metadata: {
            batchId: args.batchId,
            environment: args.environment,
            deploymentUrl: args.expectedDeploymentUrl,
            operatorRef: args.operatorRef,
            evidenceRef: item.evidenceRef,
            reason: item.reason,
            correction: item,
          },
          timestamp: Date.now(),
        })
      }
      if (!batchRecord)
        await ctx.db.insert("auditLogs", {
          entityType: "vehicle",
          entityId: batchEntity,
          action: "rental_pricing_batch",
          metadata: reviewedBatch,
          timestamp: Date.now(),
        })
    }
    return {
      dryRun: args.dryRun,
      environment: args.environment,
      batchId: args.batchId,
      listings: checked.map(({ item, alreadyApplied }) => ({
        vehicleId: item.vehicleId,
        alreadyApplied,
        before: item.expected,
        after: { ...item.approved, pricingUnit: RENTAL_PRICING_UNIT },
      })),
    }
  },
})
