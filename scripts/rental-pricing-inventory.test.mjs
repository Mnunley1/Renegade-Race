import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { buildPricingInventory, pricingSnapshot } from "./rental-pricing-inventory.mjs"

const OWNER_BINDING = /Owner binding/
const STALE_EXPECTED = /Stale expected/
const EVIDENCE_REQUIRED = /evidence and reason/
const DUPLICATE_APPROVAL = /Duplicate approval/
const TERMS_CHANGED = /terms changed/
const INTEGER_CENTS = /integer cents/
const SYNTHETIC_FIXTURE = /Synthetic hold fixture/
const ENVIRONMENT_REQUIRED = /Select staging or production/
const ENVIRONMENT_MISMATCH = /environment mismatch/
const DUPLICATE_VEHICLE = /Duplicate vehicle/

const legacy = {
  id: "car-old",
  ownerId: "host-one",
  title: "Legacy car",
  dailyRate: 1000,
  addOns: [{ name: "Tires", price: 150, priceType: "one-time", isRequired: true }],
}
const modern = {
  id: "car-modern",
  ownerId: "host-two",
  title: "New car",
  dailyRate: 1000,
  addOns: [],
  pricingUnit: "usd_cents_v1",
}
const fixture = {
  id: "car-hold",
  ownerId: "host-test",
  title: "2026 Synthetic REN-HOLDS-example",
  dailyRate: 1000,
  addOns: [],
}
const input = () => structuredClone({ environment: "staging", vehicles: [legacy, modern, fixture] })
function approval(vehicle = legacy) {
  return {
    vehicleId: vehicle.id,
    expected: pricingSnapshot(vehicle),
    approved: {
      dailyRate: 100000,
      addOns: vehicle.addOns.map((addOn) => ({ ...addOn, price: 15000 })),
    },
    evidenceRef: "synthetic-owner-evidence-001",
    reason: "Confirmed test correction",
  }
}

test("same numeric value is never automatically multiplied; marker and synthetic fixture remain distinct", () => {
  const data = input()
  const result = buildPricingInventory(data, "staging")
  assert.deepEqual(
    result.listings.map((row) => row.classification),
    ["unit_evidence_required", "explicit_cents_marker", "protected_synthetic_hold_fixture"]
  )
  for (const row of result.listings) {
    assert.equal(row.displayedUsd.dailyRate, "10.00")
    assert.equal(row.targetCents, null)
    assert.equal(row.proposedDollar, null)
  }
  assert.deepEqual(result.reviewedBatch.corrections, [])
  assert.deepEqual(data, input())
})

test("public audit shape remains preliminary when private reservation/payment exports were not supplied", () => {
  const result = buildPricingInventory(
    { production: [{ id: "car", title: "Public car", dailyRate: 1399 }] },
    "production"
  )
  assert.deepEqual(result.coverage, { vehicles: true, reservations: false, payments: false })
  assert.equal(result.listings[0].recorded.ownerId, null)
  assert.equal(result.listings[0].displayedUsd.dailyRate, "13.99")
})

test("explicit evidenced correction retains exact owner/monetary comparison and environment", () => {
  const data = input()
  data.approvals = [approval()]
  // Object key order is not part of the monetary contract.
  data.approvals[0].expected = {
    pricingUnit: null,
    addOns: pricingSnapshot(legacy).addOns,
    dailyRate: 1000,
    ownerId: "host-one",
  }
  const result = buildPricingInventory(data, "staging")
  assert.equal(result.listings[0].proposedDollar.dailyRate, "1000.00")
  assert.deepEqual(result.reviewedBatch, {
    environment: "staging",
    corrections: [{ ...approval(), expected: pricingSnapshot(legacy) }],
  })
})

test("missing owner evidence, stale amount, missing evidence reference and duplicate approvals stop batch output", () => {
  const noOwner = { ...legacy, ownerId: undefined }
  const noOwnerInput = {
    environment: "staging",
    vehicles: [noOwner],
    approvals: [approval(noOwner)],
  }
  assert.throws(() => buildPricingInventory(noOwnerInput, "staging"), OWNER_BINDING)
  for (const field of ["dailyRate", "ownerId", "pricingUnit"]) {
    const data = input()
    data.approvals = [approval()]
    data.approvals[0].expected[field] = "stale"
    assert.throws(() => buildPricingInventory(data, "staging"), STALE_EXPECTED)
  }
  const data = input()
  data.approvals = [{ ...approval(), evidenceRef: "" }]
  assert.throws(() => buildPricingInventory(data, "staging"), EVIDENCE_REQUIRED)
  data.approvals = [approval(), approval()]
  assert.throws(() => buildPricingInventory(data, "staging"), DUPLICATE_APPROVAL)
})

test("corrections cannot alter add-on names, order, required status or cadence", () => {
  for (const override of [{ name: "New tires" }, { priceType: "daily" }, { isRequired: false }]) {
    const data = input()
    data.approvals = [approval()]
    Object.assign(data.approvals[0].approved.addOns[0], override)
    assert.throws(() => buildPricingInventory(data, "staging"), TERMS_CHANGED)
  }
  const data = input()
  data.approvals = [approval()]
  data.approvals[0].approved.addOns = []
  assert.throws(() => buildPricingInventory(data, "staging"), TERMS_CHANGED)
})

test("invalid target cents and protected synthetic fixture corrections are rejected", () => {
  for (const rate of [10.5, -1, 0, Number.MAX_SAFE_INTEGER]) {
    const data = input()
    data.approvals = [approval()]
    data.approvals[0].approved.dailyRate = rate
    assert.throws(() => buildPricingInventory(data, "staging"), INTEGER_CENTS)
  }
  const data = input()
  data.approvals = [approval(fixture)]
  assert.throws(() => buildPricingInventory(data, "staging"), SYNTHETIC_FIXTURE)
})

test("versioned unpaid quotes remain in review; active/terminal attempts and paid history are distinguished", () => {
  const data = input()
  data.reservations = [
    {
      id: "unpaid-v1",
      vehicleId: legacy.id,
      status: "approved",
      quoteVersion: 1,
      dailyRate: 1000,
      totalDays: 2,
      totalAmount: 2000,
    },
    {
      id: "active",
      vehicleId: legacy.id,
      status: "approved",
      dailyRate: 1000,
      totalDays: 1,
      totalAmount: 1000,
    },
    {
      id: "paid",
      vehicleId: legacy.id,
      status: "confirmed",
      paymentStatus: "paid",
      dailyRate: 1000,
      totalDays: 1,
      totalAmount: 1000,
    },
    {
      id: "refunded",
      vehicleId: legacy.id,
      status: "cancelled",
      dailyRate: 1000,
      totalDays: 1,
      totalAmount: 1000,
    },
  ]
  data.payments = [
    { id: "failed", reservationId: "unpaid-v1", status: "failed", amount: 2000 },
    {
      id: "processing",
      reservationId: "active",
      status: "processing",
      amount: 1000,
      stripePaymentIntentId: "pi_do_not_export",
      stripeCheckoutSessionId: "cs_do_not_export",
    },
    {
      id: "refund",
      reservationId: "refunded",
      status: "refunded",
      amount: 1000,
      refundAmount: 1000,
    },
  ]
  data.approvals = [approval()]
  const before = structuredClone(data)
  const result = buildPricingInventory(data, "staging")
  assert.deepEqual(
    result.bookingSnapshots.map((row) => row.review),
    [
      "unpaid_quote_review_do_not_reprice",
      "payment_attempt_review_do_not_reprice",
      "paid_history_preserve",
      "paid_history_preserve",
    ]
  )
  assert.equal(result.bookingSnapshots[0].quoteVersion, 1)
  assert.equal(result.bookingSnapshots[0].savedQuote.totalAmount, 2000)
  assert.equal(result.bookingSnapshots[0].hasTerminalAttempt, true)
  assert.equal(result.bookingSnapshots[1].paymentAttempts[0].hasPaymentIntent, true)
  assert.equal(JSON.stringify(result).includes("pi_do_not_export"), false)
  assert.equal(JSON.stringify(result).includes("cs_do_not_export"), false)
  assert.deepEqual(data, before)
})

test("unknown booking linkage is surfaced rather than silently omitted", () => {
  const data = input()
  data.reservations = []
  data.payments = [{ id: "orphan", reservationId: "missing", status: "processing", amount: 1000 }]
  const result = buildPricingInventory(data, "staging")
  assert.equal(result.orphanPaymentAttempts[0].id, "orphan")
  assert.equal(result.orphanPaymentAttempts[0].reservationId, "missing")
})

test("requires explicit matching environment and rejects duplicate listing IDs", () => {
  assert.throws(() => buildPricingInventory(input(), ""), ENVIRONMENT_REQUIRED)
  assert.throws(() => buildPricingInventory(input(), "production"), ENVIRONMENT_MISMATCH)
  const data = input()
  data.vehicles.push(legacy)
  assert.throws(() => buildPricingInventory(data, "staging"), DUPLICATE_VEHICLE)
})

test("CLI writes audit JSON once without overwriting an existing evidence file", () => {
  const root = mkdtempSync(join(tmpdir(), "rental-pricing-inventory-"))
  try {
    const source = join(root, "input.json")
    const output = join(root, "output.json")
    writeFileSync(source, JSON.stringify(input()))
    const args = [
      new URL("./rental-pricing-inventory.mjs", import.meta.url).pathname,
      "--input",
      source,
      "--environment",
      "staging",
      "--output",
      output,
    ]
    assert.equal(spawnSync(process.execPath, args).status, 0)
    const first = readFileSync(output, "utf8")
    assert.equal(JSON.parse(first).environment, "staging")
    assert.notEqual(spawnSync(process.execPath, args).status, 0)
    assert.equal(readFileSync(output, "utf8"), first)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
