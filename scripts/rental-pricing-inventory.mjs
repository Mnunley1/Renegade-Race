#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const PRICING_UNIT = "usd_cents_v1"
const ENVIRONMENTS = new Set(["staging", "production"])
const PAID = new Set(["paid", "succeeded", "refunded", "partially_refunded"])
const OPEN = new Set(["pending", "approved"])
const ACTIVE_ATTEMPT = new Set(["pending", "processing"])
const TERMINAL_ATTEMPT = new Set(["failed", "cancelled"])

function idOf(record, label) {
  const id = record.id ?? record._id
  if (typeof id !== "string" || !id.trim()) throw new Error(`${label} needs an id`)
  return id
}

function indexed(records, label) {
  if (!Array.isArray(records)) throw new Error(`${label} must be an array`)
  const result = new Map()
  for (const record of records) {
    const id = idOf(record, label)
    if (result.has(id)) throw new Error(`Duplicate ${label} id: ${id}`)
    result.set(id, record)
  }
  return result
}

function addOnMoney(addOn) {
  return {
    name: addOn.name,
    price: addOn.price,
    ...(addOn.priceType !== undefined ? { priceType: addOn.priceType } : {}),
    ...(addOn.isRequired !== undefined ? { isRequired: addOn.isRequired } : {}),
  }
}

export function pricingSnapshot(vehicle) {
  return {
    ownerId: vehicle.ownerId ?? null,
    dailyRate: vehicle.dailyRate,
    addOns: (vehicle.addOns ?? []).map(addOnMoney),
    pricingUnit: vehicle.pricingUnit ?? null,
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonical(item)]),
    )
  return value
}

function sameSnapshot(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

function assertApprovedMoney(approved) {
  if (
    !Number.isSafeInteger(approved?.dailyRate) ||
    approved.dailyRate < 100 ||
    approved.dailyRate > 5_000_000
  ) {
    throw new Error("Approved daily rate must be integer cents between 100 and 5000000")
  }
  if (!Array.isArray(approved.addOns)) throw new Error("Approved add-ons must be an array")
  const names = new Set()
  for (const addOn of approved.addOns) {
    if (typeof addOn.name !== "string" || !addOn.name.trim() || names.has(addOn.name)) {
      throw new Error("Approved add-ons require unique nonempty names")
    }
    names.add(addOn.name)
    if (!Number.isSafeInteger(addOn.price) || addOn.price < 0 || addOn.price > 100_000) {
      throw new Error("Approved add-on prices must be integer cents between 0 and 100000")
    }
  }
}

function dollars(cents) {
  return typeof cents === "number" && Number.isFinite(cents) ? (cents / 100).toFixed(2) : null
}

function isSyntheticHoldFixture(vehicle) {
  const title = vehicle.title ?? `${vehicle.make ?? ""} ${vehicle.model ?? ""}`
  return vehicle.syntheticHoldFixture === true || title.includes("Synthetic REN-HOLDS-")
}

function paymentProjection(payment) {
  return {
    id: idOf(payment, "payment"),
    reservationId: payment.reservationId ?? null,
    status: payment.status ?? "unknown",
    amount: payment.amount ?? null,
    processingFee: payment.processingFee ?? null,
    capturedAmount: payment.capturedAmount ?? null,
    refundAmount: payment.refundAmount ?? null,
    settlementReviewStatus: payment.settlementReviewStatus ?? null,
    hasPaymentIntent: Boolean(payment.stripePaymentIntentId),
    hasCheckoutSession: Boolean(payment.stripeCheckoutSessionId),
  }
}

/** Pure audit: never guesses units, changes a quote, or contacts a provider. */
export function buildPricingInventory(raw, environment) {
  if (!ENVIRONMENTS.has(environment)) throw new Error("Select staging or production explicitly")
  const selected = raw.environment ? raw : raw[environment]
  if (!selected) throw new Error(`No ${environment} input provided`)
  const input = Array.isArray(selected) ? { vehicles: selected } : selected
  if (input.environment && input.environment !== environment)
    throw new Error("Input environment mismatch")
  const vehicles = indexed(input.vehicles, "vehicle")
  const reservations = indexed(input.reservations ?? [], "reservation")
  const payments = indexed(input.payments ?? [], "payment")
  const approvals = indexed(
    (input.approvals ?? []).map((approval) => ({ ...approval, id: approval.vehicleId })),
    "approval",
  )
  if (approvals.size > 25) throw new Error("A reviewed batch may contain at most 25 corrections")
  const corrections = []
  const listings = []

  for (const [id, vehicle] of vehicles) {
    const expected = pricingSnapshot(vehicle)
    const synthetic = isSyntheticHoldFixture(vehicle)
    const approval = approvals.get(id)
    let approved = null
    if (approval) {
      if (typeof expected.ownerId !== "string" || !expected.ownerId.trim())
        throw new Error(`Owner binding is required for correction: ${id}`)
      if (synthetic) throw new Error(`Synthetic hold fixture is protected: ${id}`)
      if (!approval.evidenceRef?.trim() || !approval.reason?.trim())
        throw new Error(`Approval evidence and reason required: ${id}`)
      if (!sameSnapshot(expected, approval.expected))
        throw new Error(`Stale expected pricing snapshot: ${id}`)
      assertApprovedMoney(approval.approved)
      approved = {
        dailyRate: approval.approved.dailyRate,
        addOns: approval.approved.addOns.map(addOnMoney),
      }
      // Corrections change prices only, never add-on identity/cadence/requirements.
      const beforeTerms = expected.addOns.map(({ price: _price, ...terms }) => terms)
      const afterTerms = approved.addOns.map(({ price: _price, ...terms }) => terms)
      if (JSON.stringify(beforeTerms) !== JSON.stringify(afterTerms))
        throw new Error(`Add-on terms changed: ${id}`)
      corrections.push({
        vehicleId: id,
        expected,
        approved,
        evidenceRef: approval.evidenceRef,
        reason: approval.reason,
      })
    }
    listings.push({
      id,
      title:
        vehicle.title ??
        `${vehicle.year ?? ""} ${vehicle.make ?? ""} ${vehicle.model ?? ""}`.trim(),
      recorded: expected,
      displayedUsd: {
        dailyRate: dollars(expected.dailyRate),
        addOns: expected.addOns.map((addOn) => ({ name: addOn.name, price: dollars(addOn.price) })),
      },
      classification: synthetic
        ? "protected_synthetic_hold_fixture"
        : expected.pricingUnit === PRICING_UNIT
          ? "explicit_cents_marker"
          : "unit_evidence_required",
      proposedDollar: approved
        ? {
            dailyRate: dollars(approved.dailyRate),
            addOns: approved.addOns.map((addOn) => ({
              name: addOn.name,
              price: dollars(addOn.price),
            })),
          }
        : null,
      targetCents: approved,
      evidenceRef: approval?.evidenceRef ?? null,
      disposition: approval ? "reviewed_correction_proposed" : "preserve_pending_review",
    })
  }
  for (const id of approvals.keys())
    if (!vehicles.has(id)) throw new Error(`Approval references missing vehicle: ${id}`)

  const bookingSnapshots = []
  for (const [id, reservation] of reservations) {
    const attempts = [...payments.values()].filter((payment) => payment.reservationId === id)
    const paid =
      PAID.has(reservation.paymentStatus) ||
      attempts.some(
        (payment) =>
          PAID.has(payment.status) || payment.capturedAmount > 0 || payment.refundAmount > 0,
      )
    const activeAttempt = attempts.some((payment) => ACTIVE_ATTEMPT.has(payment.status))
    const open = OPEN.has(reservation.status)
    bookingSnapshots.push({
      id,
      vehicleId: reservation.vehicleId,
      status: reservation.status ?? "unknown",
      paymentStatus: reservation.paymentStatus ?? null,
      quoteVersion: reservation.quoteVersion ?? null,
      savedQuote: {
        dailyRate: reservation.dailyRate,
        totalDays: reservation.totalDays,
        totalAmount: reservation.totalAmount,
        addOns: (reservation.addOns ?? []).map(addOnMoney),
      },
      displayedSubtotalUsd: dollars(reservation.totalAmount),
      listingCorrectionProposed: corrections.some(
        (correction) => correction.vehicleId === reservation.vehicleId,
      ),
      paymentAttempts: attempts.map(paymentProjection),
      review: paid
        ? "paid_history_preserve"
        : activeAttempt
          ? "payment_attempt_review_do_not_reprice"
          : open
            ? "unpaid_quote_review_do_not_reprice"
            : "historical_unpaid_preserve",
      hasTerminalAttempt: attempts.some((payment) => TERMINAL_ATTEMPT.has(payment.status)),
      action: "evidence_only_no_booking_or_payment_write",
    })
  }
  return {
    formatVersion: 1,
    environment,
    coverage: {
      vehicles: true,
      reservations: Object.hasOwn(input, "reservations"),
      payments: Object.hasOwn(input, "payments"),
    },
    listings,
    bookingSnapshots,
    orphanPaymentAttempts: [...payments.values()]
      .filter((payment) => !reservations.has(payment.reservationId))
      .map(paymentProjection),
    reviewedBatch: { environment, corrections },
    safety: {
      automaticUnitInference: false,
      writesPerformed: false,
      reservationAmountsChanged: false,
      payoutHoldsChanged: false,
    },
  }
}

function main(args) {
  const flags = new Map()
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--input", "--output", "--environment"].includes(args[i]) ||
      !args[i + 1] ||
      flags.has(args[i])
    )
      throw new Error("Use --input FILE --environment staging|production --output FILE")
    flags.set(args[i], args[i + 1])
  }
  if (flags.size !== 3)
    throw new Error("Use --input FILE --environment staging|production --output FILE")
  const inventory = buildPricingInventory(
    JSON.parse(readFileSync(flags.get("--input"), "utf8")),
    flags.get("--environment"),
  )
  writeFileSync(flags.get("--output"), `${JSON.stringify(inventory, null, 2)}\n`, { flag: "wx" })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
