// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { additionalDeletionBlockers } from "./accountDeletionChecks"

vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const tests: ReturnType<typeof convexTest>[] = []
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  try {
    for (const t of tests) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    tests.length = 0
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})

async function fixture() {
  const t = convexTest(schema, modules)
  tests.push(t)
  const ids = await t.run(async ({ db }) => {
    for (const subject of ["seller", "driver", "operator", "org_admin", "other"])
      await db.insert("users", { externalId: subject, name: `Synthetic ${subject}` })
    const teamId = await db.insert("teams", {
      ownerId: "seller",
      name: "Synthetic refund team",
      description: "Test only",
      location: "Test",
      specialties: [],
      availableSeats: 1,
      requirements: [],
      contactInfo: {},
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const seriesId = await db.insert("raceSeries", {
      name: "Synthetic series",
      isActive: true,
      createdByUserId: "seller",
      createdByTeamId: teamId,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("raceEvents", {
      seriesId,
      name: "Synthetic event",
      startDate: "2099-01-01",
      endDate: "2099-01-02",
      trackName: "Synthetic",
      isActive: true,
      createdByUserId: "seller",
      createdByTeamId: teamId,
      createdAt: 1,
      updatedAt: 1,
    })
    const carId = await db.insert("teamCars", {
      teamId,
      raceEventId: eventId,
      hostUserId: "seller",
      make: "Synthetic",
      model: "Test",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const offeringId = await db.insert("seatOfferings", {
      teamId,
      raceEventId: eventId,
      teamCarId: carId,
      hostUserId: "seller",
      title: "Synthetic",
      spotCount: 1,
      priceCents: 10000,
      depositCents: 5000,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const bookingId = await db.insert("seatBookings", {
      teamId,
      teamCarId: carId,
      raceEventId: eventId,
      seatOfferingId: offeringId,
      driverId: "driver",
      hostUserId: "seller",
      status: "cancelled",
      priceCents: 10000,
      depositCents: 5000,
      balanceCents: 5000,
      platformFeePercentage: 5,
      availableStartDate: "2099-01-01",
      availableEndDate: "2099-01-02",
      driverExperience: "advanced",
      budgetBand: "Synthetic",
      seriesClass: "Synthetic",
      whyBuying: "Synthetic refund evidence",
      depositPaymentStatus: "paid",
      balancePaymentStatus: "paid",
      stripeDepositPaymentIntentId: "pi_deposit",
      stripeBalancePaymentIntentId: "pi_balance",
      createdAt: 1,
      updatedAt: 1,
    })
    const holdId = await db.insert("payoutRecoveryCases", {
      caseKey: "REN85-HOLD",
      subject: "seller",
      legacyAccountId: "acct_seller",
      currentAccountId: "acct_seller",
      held: true,
      state: "held",
      version: 4,
      evidenceRef: "synthetic:existing-hold",
      createdAt: 1,
      updatedAt: 1,
    })
    return { teamId, seriesId, eventId, carId, offeringId, bookingId, holdId }
  })
  return {
    t,
    ids,
    driver: t.withIdentity({ subject: "driver" }),
    seller: t.withIdentity({ subject: "seller" }),
    operator: t.withIdentity({ subject: "operator", publicMetadata: { role: "admin" } }),
    orgAdmin: t.withIdentity({ subject: "org_admin", orgRole: "admin", org_role: "org:admin" }),
    other: t.withIdentity({ subject: "other" }),
  }
}

const reserveFields = {
  phase: "deposit" as const,
  paymentIntentId: "pi_deposit",
  chargeId: "ch_deposit",
  destinationAccountId: "acct_seller",
  capturedAmountCents: 5181,
  currency: "usd" as const,
  entitlementCents: 5181,
  reason: "Synthetic cancellation",
}

async function reserve(f: Awaited<ReturnType<typeof fixture>>, extra = {}) {
  const result = await f.t.mutation(internal.seatRefunds.reserveRefund, {
    bookingId: f.ids.bookingId,
    ...reserveFields,
    ...extra,
  })
  if (!result.attempt) throw new Error("Expected an existing or reserved attempt")
  return { ...result, attempt: result.attempt }
}

function observation(
  status: "pending" | "succeeded" | "failed" | "canceled" | "requires_action",
  extra = {}
) {
  return {
    refundId: "re_deposit",
    status,
    amount: 5181,
    currency: "usd",
    chargeId: "ch_deposit",
    paymentIntentId: "pi_deposit",
    destinationAccountId: "acct_seller",
    ...extra,
  }
}

describe("durable seat refund reconciliation", () => {
  it("records an idempotent reservation before any provider submission", async () => {
    const f = await fixture()
    const first = await reserve(f)
    expect(first.shouldSubmit).toBe(true)
    const persisted = await f.t.run(({ db }) => db.get(first.attempt._id))
    expect(persisted).toMatchObject({ bookingId: f.ids.bookingId, status: "requested" })
    expect(first.attempt.idempotencyKey).toBeTruthy()
    const duplicate = await reserve(f)
    expect(duplicate.attempt._id).toBe(first.attempt._id)
    expect(duplicate.attempt.idempotencyKey).toBe(first.attempt.idempotencyKey)
    expect(duplicate.shouldSubmit).toBe(false) // Repeated jobs cannot issue another provider POST.
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  })

  it("serializes concurrent requests for one refund entitlement", async () => {
    const f = await fixture()
    const results = await Promise.all([reserve(f), reserve(f), reserve(f)])
    expect(new Set(results.map((r) => r.attempt._id)).size).toBe(1)
    expect(new Set(results.map((r) => r.attempt.idempotencyKey)).size).toBe(1)
    expect(results.filter((r) => r.shouldSubmit)).toHaveLength(1)
  })

  it("reserves pending partial amounts when a larger entitlement is requested", async () => {
    const f = await fixture()
    const partial = await reserve(f, { entitlementCents: 2591 })
    const run = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: partial.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: partial.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation("pending", { amount: 2591 }),
    })
    const blocked = await reserve(f)
    expect(blocked.shouldSubmit).toBe(false)
    expect(blocked.attempt._id).toBe(partial.attempt._id)
    const settled = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: partial.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: partial.attempt._id,
      expectedVersion: settled.expectedVersion,
      observation: observation("succeeded", { amount: 2591 }),
    })
    const remainder = await reserve(f)
    expect(remainder.attempt._id).not.toBe(partial.attempt._id)
    const amounts = [partial.attempt, remainder.attempt]
    expect(amounts.reduce((sum, a) => sum + a.requestedAmountCents, 0)).toBe(5181)
    const repeated = await reserve(f)
    expect(repeated.attempt._id).toBe(remainder.attempt._id)
    expect(repeated.attempt.idempotencyKey).toBe(remainder.attempt.idempotencyKey)
    expect(repeated.shouldSubmit).toBe(false)
  })

  it("rejects invalid entitlement and immutable payment rebinding", async () => {
    const f = await fixture()
    await expect(reserve(f, { entitlementCents: 5182 })).rejects.toThrow()
    await expect(reserve(f, { entitlementCents: -1 })).rejects.toThrow()
    await expect(reserve(f, { entitlementCents: 1.1 })).rejects.toThrow()
    await reserve(f)
    await expect(reserve(f, { chargeId: "ch_other" })).rejects.toThrow()
    await expect(reserve(f, { destinationAccountId: "acct_other" })).rejects.toThrow()
    await expect(reserve(f, { paymentIntentId: "pi_other" })).rejects.toThrow()
  })

  it("keeps pending refunds separate from refunded customer funds", async () => {
    const f = await fixture()
    const request = await reserve(f)
    const first = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: request.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: request.attempt._id,
      expectedVersion: first.expectedVersion,
      observation: observation("pending"),
    })
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
    const second = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: request.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: request.attempt._id,
      expectedVersion: second.expectedVersion,
      observation: observation("succeeded"),
    })
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
      "refunded"
    )
  })

  it("ignores a stale in-flight pending read after a newer success read", async () => {
    const f = await fixture()
    const request = await reserve(f)
    const stale = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: request.attempt._id,
    })
    const fresh = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: request.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: request.attempt._id,
      expectedVersion: fresh.expectedVersion,
      observation: observation("succeeded"),
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: request.attempt._id,
      expectedVersion: stale.expectedVersion,
      observation: observation("pending"),
    })
    expect((await f.t.run(({ db }) => db.get(request.attempt._id)))?.status).toBe("succeeded")
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
      "refunded"
    )
  })

  it("rejects refund observations for another amount, charge, intent or destination", async () => {
    const f = await fixture()
    const request = await reserve(f)
    for (const change of [
      { amount: 5182 },
      { chargeId: "ch_other" },
      { paymentIntentId: "pi_other" },
      { destinationAccountId: "acct_other" },
      { currency: "eur" },
    ]) {
      const run = await f.t.mutation(internal.seatRefunds.beginSync, {
        attemptId: request.attempt._id,
      })
      await expect(
        f.t.mutation(internal.seatRefunds.observeRefund, {
          attemptId: request.attempt._id,
          expectedVersion: run.expectedVersion,
          observation: observation("succeeded", change),
        })
      ).rejects.toThrow()
    }
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  })

  it("keeps deposit and balance refunds bound to separate captured payments", async () => {
    const f = await fixture()
    const deposit = await reserve(f)
    const balance = await reserve(f, {
      phase: "balance",
      paymentIntentId: "pi_balance",
      chargeId: "ch_balance",
    })
    expect(balance.attempt._id).not.toBe(deposit.attempt._id)
    const run = await f.t.mutation(internal.seatRefunds.beginSync, {
      attemptId: balance.attempt._id,
    })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: balance.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation("succeeded", {
        refundId: "re_balance",
        chargeId: "ch_balance",
        paymentIntentId: "pi_balance",
      }),
    })
    const booking = await f.t.run(({ db }) => db.get(f.ids.bookingId))
    expect(booking?.depositPaymentStatus).toBe("paid")
    expect(booking?.balancePaymentStatus).toBe("refunded")
  })
})

async function failedRefund(f: Awaited<ReturnType<typeof fixture>>) {
  const r = await reserve(f)
  const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
  await f.t.mutation(internal.seatRefunds.observeRefund, {
    attemptId: r.attempt._id,
    expectedVersion: run.expectedVersion,
    observation: observation("failed", {
      failureBalanceTransactionId: "bt_returned_to_platform",
      transferReversalId: "trr_already_reversed",
      failureReason: "expired_or_canceled_card",
    }),
  })
  const reviews = await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
  if (!reviews[0]) throw new Error("Expected held review")
  return { attempt: r.attempt, review: reviews[0] }
}

describe("seat settlement operator review", () => {
  it("restores customer-paid truth after a successful refund later fails without changing payout holds", async () => {
    const f = await fixture()
    const holdBefore = await f.t.run(({ db }) => db.get(f.ids.holdId))
    const r = await reserve(f)
    for (const status of ["succeeded", "failed"] as const) {
      const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
      await f.t.mutation(internal.seatRefunds.observeRefund, {
        attemptId: r.attempt._id,
        expectedVersion: run.expectedVersion,
        observation: observation(
          status,
          status === "failed"
            ? {
                failureBalanceTransactionId: "bt_returned_to_platform",
                transferReversalId: "trr_already_reversed",
              }
            : {}
        ),
      })
    }
    const row = await f.t.run(({ db }) => db.get(r.attempt._id))
    expect(row).toMatchObject({ status: "failed", settledAmountCents: 0 })
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
    const reviews = await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({ status: "held", refundStatus: "failed" })
    const summary = await f.driver.query(api.seatRefunds.participantStatus, {
      bookingId: f.ids.bookingId,
    })
    expect(summary).toMatchObject({ requiresReview: true, settledAmountCents: 0 })
    expect(summary).not.toHaveProperty("evidence")
    expect(summary).not.toHaveProperty("failureBalanceTransactionId")
    expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(holdBefore)
    expect((await reserve(f)).shouldSubmit).toBe(false)
  })

  it("does not reverse succeeded funds back to pending after a later stale provider snapshot", async () => {
    const f = await fixture()
    const r = await reserve(f)
    for (const status of ["succeeded", "pending"] as const) {
      const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
      await f.t.mutation(internal.seatRefunds.observeRefund, {
        attemptId: r.attempt._id,
        expectedVersion: run.expectedVersion,
        observation: observation(status),
      })
    }
    expect((await f.t.run(({ db }) => db.get(r.attempt._id)))?.status).toBe("succeeded")
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
      "refunded"
    )
  })

  it("makes an unknown provider submission durable and blocks unsafe retries", async () => {
    const f = await fixture()
    const r = await reserve(f)
    await f.t.mutation(internal.seatRefunds.markSubmissionError, {
      attemptId: r.attempt._id,
      message: "Synthetic timeout after provider submission",
    })
    const row = await f.t.run(({ db }) => db.get(r.attempt._id))
    expect(row).toMatchObject({
      status: "review",
      providerError: "Synthetic timeout after provider submission",
      settledAmountCents: 0,
    })
    const repeated = await reserve(f)
    expect(repeated.attempt.idempotencyKey).toBe(r.attempt.idempotencyKey)
    expect(repeated.shouldSubmit).toBe(false)
    expect(
      await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
    ).toHaveLength(1)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  })

  it("does not duplicate a review or observation on replay", async () => {
    const f = await fixture()
    const { attempt } = await failedRefund(f)
    const before = await f.t.run(({ db }) => db.query("seatRefundObservations").collect())
    const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation("failed", {
        failureBalanceTransactionId: "bt_returned_to_platform",
        transferReversalId: "trr_already_reversed",
        failureReason: "expired_or_canceled_card",
      }),
    })
    expect(
      await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
    ).toHaveLength(1)
    expect(await f.t.run(({ db }) => db.query("seatRefundObservations").collect())).toHaveLength(
      before.length
    )
  })

  it("keeps operator evidence private and rejects org-admin or forged-operator access", async () => {
    const f = await fixture()
    await failedRefund(f)
    for (const actor of [f.driver, f.seller, f.orgAdmin, f.other]) {
      await expect(
        actor.query(api.seatRefunds.listReviews, { viewerId: "operator" })
      ).rejects.toThrow()
      expect(await actor.query(api.seatRefunds.operatorAccess, { viewerId: "operator" })).toBe(
        false
      )
    }
    await expect(f.t.query(api.seatRefunds.listReviews, { viewerId: "operator" })).rejects.toThrow()
    await expect(
      f.other.query(api.seatRefunds.participantStatus, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
    await expect(
      f.t.query(api.seatRefunds.participantStatus, { bookingId: f.ids.bookingId })
    ).rejects.toThrow()
    expect(
      await f.seller.query(api.seatRefunds.participantStatus, { bookingId: f.ids.bookingId })
    ).toMatchObject({ requiresReview: true })
  })

  it("requires a matching revision and evidence before operator resolution", async () => {
    const f = await fixture()
    const { review } = await failedRefund(f)
    const args = {
      viewerId: "operator",
      reviewId: review._id,
      expectedRevision: review.revision,
      evidenceRef: "synthetic:case",
      notes: "Synthetic operator review",
      disposition: "allocation_verified" as const,
    }
    await expect(f.operator.mutation(api.seatRefunds.resolveReview, args)).rejects.toThrow()
    await expect(f.orgAdmin.mutation(api.seatRefunds.resolveReview, args)).rejects.toThrow()
    await expect(
      f.operator.mutation(api.seatRefunds.resolveReview, {
        ...args,
        expectedRevision: review.revision + 1,
        disposition: "keep_held",
      })
    ).rejects.toThrow()
    await expect(
      f.operator.mutation(api.seatRefunds.resolveReview, {
        ...args,
        evidenceRef: "",
        disposition: "keep_held",
      })
    ).rejects.toThrow()
    await f.operator.mutation(api.seatRefunds.resolveReview, { ...args, disposition: "keep_held" })
    const updated = await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
    expect(updated[0]).toMatchObject({ status: "held", revision: review.revision + 1 })
    await expect(
      f.operator.mutation(api.seatRefunds.resolveReview, { ...args, disposition: "keep_held" })
    ).rejects.toThrow()
    const audit = await f.t.run(({ db }) => db.query("auditLogs").collect())
    expect(
      audit.some(
        (a) => a.action === "seat_settlement_review_disposition" && a.userId === "operator"
      )
    ).toBe(true)
  })
})

it("only resolves allocation against fresh matching evidence and never changes customer outcome or payout holds", async () => {
  const f = await fixture()
  const { attempt, review } = await failedRefund(f)
  const holdBefore = await f.t.run(({ db }) => db.get(f.ids.holdId))
  const row = await f.t.run(({ db }) => db.get(attempt._id))
  if (!row?.observation) throw new Error("Expected reconciled observation")
  const evidence = {
    observedAt: Date.now(),
    stripeChargeId: "ch_deposit",
    stripePaymentIntentId: "pi_deposit",
    destinationAccountId: "acct_seller",
    currency: "usd",
    capturedAmount: 5181,
    refundAmount: 5181,
    transferReversalIds: ["trr_already_reversed"],
    feeRefundIds: [],
    bindingVerified: true,
    allocationVerifiable: true,
    expectedHostAllocation: 4750,
    currentHostAllocation: 4750,
    differenceCents: 0,
    references: [],
    compensatingTransferIds: [],
    refunds: [row.observation],
  }
  await f.t.mutation(internal.seatRefunds.recordSettlementEvidence, {
    reviewId: review._id,
    expectedRevision: review.revision,
    expectedRefundVersion: row.observationVersion,
    evidence,
  })
  vi.advanceTimersByTime(60001)
  let current = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!current) throw new Error("Expected review")
  const args = {
    viewerId: "operator",
    reviewId: review._id,
    expectedRevision: current.revision,
    evidenceRef: "synthetic:verified-allocation",
    notes: "Read-only settlement verified; no transfer",
    disposition: "allocation_verified" as const,
  }
  await expect(f.operator.mutation(api.seatRefunds.resolveReview, args)).rejects.toThrow()
  await f.t.mutation(internal.seatRefunds.recordSettlementEvidence, {
    reviewId: review._id,
    expectedRevision: current.revision,
    expectedRefundVersion: row.observationVersion,
    evidence: { ...evidence, observedAt: Date.now() },
  })
  current = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!current) throw new Error("Expected review")
  await f.operator.mutation(api.seatRefunds.resolveReview, {
    ...args,
    expectedRevision: current.revision,
  })
  const all = await f.operator.query(api.seatRefunds.listReviews, {
    viewerId: "operator",
    includeResolved: true,
  })
  expect(all[0]).toMatchObject({ status: "resolved", resolvedBy: "operator" })
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  expect((await f.t.run(({ db }) => db.get(attempt._id)))?.settledAmountCents).toBe(0)
  expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(holdBefore)
})

it("records preparation failures as an operator case even before a refund attempt can be bound", async () => {
  const f = await fixture()
  await f.t.mutation(internal.seatRefunds.recordPreparationError, {
    bookingId: f.ids.bookingId,
    phase: "deposit",
    paymentIntentId: "pi_deposit",
    message: "Synthetic provider lookup unavailable",
  })
  const reviews = await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
  expect(reviews).toHaveLength(1)
  const review = reviews[0]
  if (!review) throw new Error("Expected preparation review")
  expect(review).toMatchObject({ status: "held", refundStatus: "unverified" })
  expect(review.attempt).toBeNull()
  await f.operator.mutation(api.seatRefunds.resolveReview, {
    viewerId: "operator",
    reviewId: review._id,
    expectedRevision: review.revision,
    evidenceRef: "synthetic:outage",
    notes: "Provider read required before any refund",
    disposition: "keep_held",
  })
  expect(
    (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]?.status
  ).toBe("held")
})

it("adopts a verified external refund once and requires operator review instead of automatic resubmission", async () => {
  const f = await fixture()
  const args = {
    bookingId: f.ids.bookingId,
    phase: "deposit" as const,
    paymentIntentId: "pi_deposit",
    chargeId: "ch_deposit",
    destinationAccountId: "acct_seller",
    capturedAmountCents: 5181,
    currency: "usd",
    refundId: "re_external",
    amountCents: 5181,
    reason: "Verified external refund",
  }
  const first = await f.t.mutation(internal.seatRefunds.adoptRefund, args)
  const duplicate = await f.t.mutation(internal.seatRefunds.adoptRefund, args)
  expect(duplicate._id).toBe(first._id)
  expect(first).toMatchObject({ source: "external", status: "review", settledAmountCents: 0 })
  const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: first._id })
  await f.t.mutation(internal.seatRefunds.observeRefund, {
    attemptId: first._id,
    expectedVersion: run.expectedVersion,
    observation: observation("succeeded", { refundId: "re_external" }),
  })
  expect(
    await f.driver.query(api.seatRefunds.participantStatus, { bookingId: f.ids.bookingId })
  ).toMatchObject({ requiresReview: true, settledAmountCents: 5181 })
  expect((await reserve(f)).shouldSubmit).toBe(false)
})

it("blocks payment while a seat review is held without rewriting the original payout case", async () => {
  const f = await fixture()
  await f.t.run(async ({ db }) => {
    await db.patch(f.ids.holdId, { held: false, state: "released" })
    const user = await db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", "seller"))
      .unique()
    if (!user) throw new Error("Missing seller")
    await db.patch(user._id, { stripeAccountId: "acct_seller" })
  })
  const before = await f.t.run(({ db }) => db.get(f.ids.holdId))
  await f.t.query(internal.payoutRecovery.assertPaymentAllowed, { subject: "seller" })
  await failedRefund(f)
  await expect(
    f.t.query(internal.payoutRecovery.assertPaymentAllowed, { subject: "seller" })
  ).rejects.toThrow("Seat refund")
  expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(before)
})

it.each([
  "requested",
  "pending",
  "failed",
] as const)("blocks seller and driver deletion for a %s refund obligation", async (status) => {
  const f = await fixture()
  const r = await reserve(f)
  if (status !== "requested") {
    const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: r.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation(status),
    })
    if (status === "failed")
      await f.t.run(async ({ db }) => {
        const review = await db
          .query("seatSettlementReviews")
          .withIndex("by_attempt", (q) => q.eq("attemptId", r.attempt._id))
          .unique()
        if (!review) throw new Error("Expected review")
        await db.patch(review._id, { status: "resolved" }) // Allocation closure does not repay the customer.
      })
  }
  for (const subject of ["seller", "driver"]) {
    const reasons = await f.t.run((ctx) => additionalDeletionBlockers(ctx, subject))
    expect(reasons.some((reason) => reason.includes("Seat refund"))).toBe(true)
  }
})

it.each([
  "requested",
  "pending",
  "failed",
] as const)("refuses seller retirement for a %s refund obligation", async (status) => {
  const f = await fixture()
  await f.t.run(async ({ db }) => {
    await db.patch(f.ids.offeringId, { isActive: false })
    const seller = await db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", "seller"))
      .unique()
    if (!seller) throw new Error("Missing seller")
    await db.patch(seller._id, { stripeAccountId: "acct_seller" })
  })
  await f.t.mutation(internal.seatAuthorization.bootstrapSeller, {
    teamId: f.ids.teamId,
    sellerId: "seller",
    stripeAccountId: "acct_seller",
    operatorId: "synthetic_operator",
    verifiedStripeOwnerId: "seller",
    legalSellerName: "Synthetic Seller",
    evidenceRef: "synthetic:owner",
    consentRef: "synthetic:consent",
  })
  const r = await reserve(f)
  if (status !== "requested") {
    const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: r.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation(status),
    })
    if (status === "failed")
      await f.t.run(async ({ db }) => {
        const review = await db
          .query("seatSettlementReviews")
          .withIndex("by_attempt", (q) => q.eq("attemptId", r.attempt._id))
          .unique()
        if (!review) throw new Error("Expected review")
        await db.patch(review._id, { status: "resolved" })
      })
  }
  await expect(
    f.t.mutation(internal.seatAuthorization.retireSeller, {
      teamId: f.ids.teamId,
      operatorId: "synthetic_operator",
      evidenceRef: "synthetic:retirement",
      settlementEvidenceRef: "synthetic:allocation-only",
    })
  ).rejects.toThrow("refund")
})

it("completes only refund-operation locks on verified success and keeps pending/review locks active", async () => {
  const f = await fixture()
  await f.t.run(({ db }) =>
    db.patch(f.ids.bookingId, {
      priceCents: 5000,
      balanceCents: 0,
      stripeBalancePaymentIntentId: undefined,
    })
  )
  await f.t.mutation(internal.seatRefunds.planRefund, {
    bookingId: f.ids.bookingId,
    percentage: 100,
    reason: "Synthetic full refund",
  })
  const keys = [
    `seat-cancellation-refund:${f.ids.bookingId}`,
    `seat-refund:${f.ids.bookingId}`,
    "unrelated-operation",
  ]
  for (const key of keys)
    await f.t.mutation(internal.accountOperations.begin, { key, subjects: ["driver", "seller"] })
  const r = await reserve(f)
  const read = () => f.t.run(({ db }) => db.query("accountOperations").collect())
  for (const status of ["pending", "succeeded"] as const) {
    const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: r.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation(status),
    })
    const rows = await read()
    expect(
      rows
        .filter((row) => row.key !== "unrelated-operation")
        .every((row) => row.status === (status === "pending" ? "active" : "completed"))
    ).toBe(true)
    expect(
      rows
        .filter((row) => row.key === "unrelated-operation")
        .every((row) => row.status === "active")
    ).toBe(true)
  }
  const other = await fixture()
  await other.t.mutation(internal.accountOperations.begin, {
    key: `seat-refund:${other.ids.bookingId}`,
    subjects: ["driver", "seller"],
  })
  const unknown = await reserve(other)
  await other.t.mutation(internal.seatRefunds.markSubmissionError, {
    attemptId: unknown.attempt._id,
    message: "Synthetic unknown provider result",
  })
  expect(
    (await other.t.run(({ db }) => db.query("accountOperations").collect())).every(
      (row) => row.status === "active"
    )
  ).toBe(true)
})

it("notifies pending, success and review truth once without optimistic refunded or duplicate replay messages", async () => {
  const f = await fixture()
  const r = await reserve(f)
  expect(await f.t.run(({ db }) => db.query("notifications").collect())).toHaveLength(0)
  for (const status of [
    "pending",
    "pending",
    "succeeded",
    "succeeded",
    "failed",
    "failed",
  ] as const) {
    const run = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: r.attempt._id,
      expectedVersion: run.expectedVersion,
      observation: observation(status),
    })
  }
  await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  const notifications = await f.t.run(({ db }) => db.query("notifications").collect())
  expect(notifications).toHaveLength(3)
  expect(notifications.map((n) => n.title)).toEqual([
    "Seat refund pending",
    "Seat refund processed",
    "Seat refund needs review",
  ])
  expect(notifications.every((n) => n.userId === "driver")).toBe(true)
  expect(notifications[0]?.message).toContain("pending")
  expect(notifications[2]?.message).toContain("did not complete")
})

it("plans both captured refund phases before any provider call and keeps locks/deletion blocked until both targets settle", async () => {
  const f = await fixture()
  const key = `seat-refund:${f.ids.bookingId}`
  await f.t.mutation(internal.accountOperations.begin, { key, subjects: ["seller", "driver"] })
  const plan = await f.t.mutation(internal.seatRefunds.planRefund, {
    bookingId: f.ids.bookingId,
    percentage: 50,
    reason: "Synthetic partial cancellation",
  })
  expect(plan.phases).toEqual([
    {
      phase: "deposit",
      paymentIntentId: "pi_deposit",
      capturedAmountCents: 5181,
      entitlementCents: 2591,
    },
    {
      phase: "balance",
      paymentIntentId: "pi_balance",
      capturedAmountCents: 5181,
      entitlementCents: 2591,
    },
  ])
  for (const phase of ["deposit", "balance"] as const) {
    const r = await reserve(f, {
      phase,
      paymentIntentId: `pi_${phase}`,
      chargeId: `ch_${phase}`,
      entitlementCents: 2591,
    })
    const sync = await f.t.mutation(internal.seatRefunds.beginSync, { attemptId: r.attempt._id })
    await f.t.mutation(internal.seatRefunds.observeRefund, {
      attemptId: r.attempt._id,
      expectedVersion: sync.expectedVersion,
      observation: observation("succeeded", {
        refundId: `re_${phase}`,
        paymentIntentId: `pi_${phase}`,
        chargeId: `ch_${phase}`,
        amount: 2591,
      }),
    })
    const ops = await f.t.run(({ db }) => db.query("accountOperations").collect())
    expect(ops.every((op) => op.status === (phase === "deposit" ? "active" : "completed"))).toBe(
      true
    )
    const reasons = await f.t.run((ctx) => additionalDeletionBlockers(ctx, "driver"))
    expect(reasons.some((reason) => reason.includes("Seat refund"))).toBe(phase === "deposit")
  }
  const booking = await f.t.run(({ db }) => db.get(f.ids.bookingId))
  expect(booking).toMatchObject({ seatRefundedCents: 5182, seatRefundStatus: "partial" })
})

it("requires fresh verified no-refund evidence and explicit operator action before clearing a preparation failure", async () => {
  const f = await fixture()
  const reviewId = await f.t.mutation(internal.seatRefunds.recordPreparationError, {
    bookingId: f.ids.bookingId,
    phase: "deposit",
    paymentIntentId: "pi_deposit",
    message: "Synthetic temporary read failure",
  })
  if (!reviewId) throw new Error("Expected preparation review")
  let review = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!review) throw new Error("Expected held preparation review")
  const evidence = {
    observedAt: Date.now(),
    chargeId: "ch_deposit",
    paymentIntentId: "pi_deposit",
    destinationAccountId: "acct_seller",
    capturedAmountCents: 5181,
    currency: "usd",
    refundIds: [],
    bindingVerified: true,
  }
  await f.t.mutation(internal.seatRefunds.recordPreparationEvidence, {
    reviewId,
    expectedRevision: review.revision,
    evidence,
  })
  review = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!review) throw new Error("Expected review after refresh")
  const blocked = await f.t.mutation(internal.seatRefunds.reserveRefund, {
    bookingId: f.ids.bookingId,
    ...reserveFields,
  })
  expect(blocked.shouldSubmit).toBe(false)
  vi.advanceTimersByTime(60001)
  const resolution = {
    viewerId: "operator",
    reviewId,
    expectedRevision: review.revision,
    evidenceRef: "synthetic:verified-empty-list",
    notes: "Provider confirms no refund; allow the original policy request",
    disposition: "preparation_verified" as const,
  }
  await expect(f.operator.mutation(api.seatRefunds.resolveReview, resolution)).rejects.toThrow()
  await f.t.mutation(internal.seatRefunds.recordPreparationEvidence, {
    reviewId,
    expectedRevision: review.revision,
    evidence: { ...evidence, observedAt: Date.now() },
  })
  review = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!review) throw new Error("Expected refreshed preparation review")
  await f.operator.mutation(api.seatRefunds.resolveReview, {
    ...resolution,
    expectedRevision: review.revision,
  })
  expect((await reserve(f)).shouldSubmit).toBe(true)
})

it("cannot use an empty provider refund list to clear an unknown submitted attempt", async () => {
  const f = await fixture()
  const r = await reserve(f)
  await f.t.mutation(internal.seatRefunds.markSubmissionError, {
    attemptId: r.attempt._id,
    message: "Synthetic response lost after POST",
  })
  const reviewId = await f.t.mutation(internal.seatRefunds.recordPreparationError, {
    bookingId: f.ids.bookingId,
    phase: "deposit",
    paymentIntentId: "pi_deposit",
    message: "Cannot find provider refund yet",
  })
  if (!reviewId) throw new Error("Expected preparation review")
  const reviews = await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" })
  const prep = reviews.find((review) => review._id === reviewId)
  if (!prep) throw new Error("Expected preparation case")
  const evidence = {
    observedAt: Date.now(),
    chargeId: "ch_deposit",
    paymentIntentId: "pi_deposit",
    destinationAccountId: "acct_seller",
    capturedAmountCents: 5181,
    currency: "usd",
    refundIds: [],
    bindingVerified: true,
  }
  await expect(
    f.t.mutation(internal.seatRefunds.recordPreparationEvidence, {
      reviewId,
      expectedRevision: prep.revision,
      evidence,
    })
  ).rejects.toThrow("Unknown or pending")
  await expect(
    f.operator.mutation(api.seatRefunds.resolveReview, {
      viewerId: "operator",
      reviewId,
      expectedRevision: prep.revision,
      evidenceRef: "synthetic:empty-list",
      notes: "An empty list cannot disprove an uncertain POST",
      disposition: "preparation_verified",
    })
  ).rejects.toThrow()
  expect((await reserve(f)).shouldSubmit).toBe(false)
  expect((await f.t.run(({ db }) => db.get(r.attempt._id)))?.status).toBe("review")
})

it("invalidates a previously resolvable allocation proof before a refresh that may fail or remain pending", async () => {
  const f = await fixture()
  const { attempt, review } = await failedRefund(f)
  const row = await f.t.run(({ db }) => db.get(attempt._id))
  if (!row?.observation) throw new Error("Expected observed refund")
  const evidence = {
    observedAt: Date.now(),
    stripeChargeId: "ch_deposit",
    stripePaymentIntentId: "pi_deposit",
    destinationAccountId: "acct_seller",
    currency: "usd",
    capturedAmount: 5181,
    refundAmount: 5181,
    transferReversalIds: [],
    feeRefundIds: [],
    bindingVerified: true,
    allocationVerifiable: true,
    expectedHostAllocation: 4750,
    currentHostAllocation: 4750,
    differenceCents: 0,
    references: [],
    compensatingTransferIds: [],
    refunds: [row.observation],
  }
  await f.t.mutation(internal.seatRefunds.recordSettlementEvidence, {
    reviewId: review._id,
    expectedRevision: review.revision,
    expectedRefundVersion: row.observationVersion,
    evidence,
  })
  const before = (await f.operator.query(api.seatRefunds.listReviews, { viewerId: "operator" }))[0]
  if (!before) throw new Error("Expected evidence-backed review")
  expect(before.evidence?.bindingVerified).toBe(true)
  const refresh = await f.operator.mutation(internal.seatRefunds.beginReviewRefresh, {
    viewerId: "operator",
    reviewId: review._id,
    expectedRevision: before.revision,
  })
  const invalidated = await f.t.run(({ db }) => db.get(review._id))
  expect(invalidated).toMatchObject({ status: "held", revision: before.revision + 1 })
  expect(invalidated?.evidence).toBeUndefined()
  expect(invalidated?.preparationEvidence).toBeUndefined()
  expect(invalidated?.evidenceRefundVersion).toBeUndefined()
  await expect(
    f.operator.mutation(api.seatRefunds.resolveReview, {
      viewerId: "operator",
      reviewId: review._id,
      expectedRevision: refresh.revision,
      evidenceRef: "synthetic:old-proof",
      notes: "Provider refresh failed; old proof is unusable",
      disposition: "allocation_verified",
    })
  ).rejects.toThrow()
  await expect(
    f.operator.mutation(internal.seatRefunds.beginReviewRefresh, {
      viewerId: "operator",
      reviewId: review._id,
      expectedRevision: before.revision,
    })
  ).rejects.toThrow()
  const audit = await f.t.run(({ db }) => db.query("auditLogs").collect())
  expect(
    audit.some((a) => a.action === "seat_settlement_refresh_started" && a.userId === "operator")
  ).toBe(true)
})

it("checks operator identity before starting a review refresh or invalidating another operator's proof", async () => {
  const f = await fixture()
  const { review } = await failedRefund(f)
  const before = await f.t.run(({ db }) => db.get(review._id))
  for (const actor of [f.driver, f.seller, f.orgAdmin, f.other])
    await expect(
      actor.mutation(internal.seatRefunds.beginReviewRefresh, {
        viewerId: "operator",
        reviewId: review._id,
        expectedRevision: review.revision,
      })
    ).rejects.toThrow()
  await expect(
    f.operator.mutation(internal.seatRefunds.beginReviewRefresh, {
      viewerId: "other",
      reviewId: review._id,
      expectedRevision: review.revision,
    })
  ).rejects.toThrow()
  expect(await f.t.run(({ db }) => db.get(review._id))).toEqual(before)
})

async function eventCancellationFixture() {
  const f = await fixture()
  vi.stubEnv("TEAM_ORGANIZATIONS_ENABLED", "true")
  const organizationId = "org_synthetic_event_cancellation"
  await f.t.run(async ({ db }) => {
    const seller = await db
      .query("users")
      .withIndex("by_external_id", (q) => q.eq("externalId", "seller"))
      .unique()
    if (!seller) throw new Error("Expected seller")
    await db.patch(seller._id, { stripeAccountId: "acct_seller" })
    await db.patch(f.ids.teamId, { clerkOrganizationId: organizationId })
    await db.insert("teamOrganizations", { organizationId, deleted: false, providerUpdatedAt: 1 })
    for (const externalId of ["seller", "event_manager", "event_signer"]) {
      if (externalId !== "seller")
        await db.insert("users", { externalId, name: `Synthetic ${externalId}` })
      await db.insert("teamOrganizationMembers", {
        organizationId,
        userId: externalId,
        membershipId: `membership_${externalId}`,
        role: "org:member",
        active: true,
        providerUpdatedAt: 1,
      })
    }
    await db.patch(f.ids.bookingId, {
      status: "pending",
      depositPaymentStatus: undefined,
      balancePaymentStatus: undefined,
      stripeDepositPaymentIntentId: undefined,
      stripeBalancePaymentIntentId: undefined,
    })
  })
  await f.t.mutation(internal.seatAuthorization.bootstrapSeller, {
    teamId: f.ids.teamId,
    sellerId: "seller",
    stripeAccountId: "acct_seller",
    verifiedStripeOwnerId: "seller",
    operatorId: "synthetic_operator",
    legalSellerName: "Synthetic Seller",
    evidenceRef: "synthetic:owner",
    consentRef: "synthetic:consent",
  })
  const seller = f.t.withIdentity({ subject: "seller", org_id: organizationId })
  for (const [userId, manage, sign] of [
    ["event_manager", true, false],
    ["event_signer", false, true],
  ] as const)
    await seller.mutation(api.seatAuthorization.grantCapabilities, {
      teamId: f.ids.teamId,
      userId,
      manage,
      sign,
      evidenceRef: "Synthetic event delegation",
    })
  return {
    ...f,
    manager: f.t.withIdentity({ subject: "event_manager", org_id: organizationId }),
    signer: f.t.withIdentity({ subject: "event_signer", org_id: organizationId }),
  }
}

it("cancels only a financial manager's own future-event seats, preserves history and retries without duplicate jobs", async () => {
  const f = await eventCancellationFixture()
  const holdBefore = await f.t.run(({ db }) => db.get(f.ids.holdId))
  const extra = await f.t.run(async ({ db }) => {
    const booking = await db.get(f.ids.bookingId),
      team = await db.get(f.ids.teamId),
      car = await db.get(f.ids.carId),
      offering = await db.get(f.ids.offeringId),
      event = await db.get(f.ids.eventId)
    if (!(booking && team && car && offering && event)) throw new Error("Expected event fixtures")
    const { _id: _b, _creationTime: _bc, ...base } = booking
    const waitlisted = await db.insert("seatBookings", {
      ...base,
      driverId: "other",
      status: "waitlisted",
    })
    const completed = await db.insert("seatBookings", { ...base, status: "completed" })
    const { _id: _t, _creationTime: _tc, ...teamFields } = team
    const otherTeam = await db.insert("teams", {
      ...teamFields,
      ownerId: "other",
      clerkOrganizationId: undefined,
      name: "Other team",
    })
    const { _id: _c, _creationTime: _cc, ...carFields } = car
    const otherCar = await db.insert("teamCars", {
      ...carFields,
      teamId: otherTeam,
      hostUserId: "other",
    })
    const { _id: _o, _creationTime: _oc, ...offerFields } = offering
    const otherOffering = await db.insert("seatOfferings", {
      ...offerFields,
      teamId: otherTeam,
      teamCarId: otherCar,
      hostUserId: "other",
    })
    const otherBooking = await db.insert("seatBookings", {
      ...base,
      teamId: otherTeam,
      teamCarId: otherCar,
      seatOfferingId: otherOffering,
      hostUserId: "other",
    })
    const { _id: _e, _creationTime: _ec, ...eventFields } = event
    const laterEvent = await db.insert("raceEvents", { ...eventFields, name: "Other event" })
    const laterCar = await db.insert("teamCars", { ...carFields, raceEventId: laterEvent })
    const laterOffering = await db.insert("seatOfferings", {
      ...offerFields,
      raceEventId: laterEvent,
      teamCarId: laterCar,
    })
    const laterBooking = await db.insert("seatBookings", {
      ...base,
      raceEventId: laterEvent,
      teamCarId: laterCar,
      seatOfferingId: laterOffering,
    })
    return {
      waitlisted,
      completed,
      otherTeam,
      otherOffering,
      otherBooking,
      laterEvent,
      laterOffering,
      laterBooking,
    }
  })
  const preserve = await f.t.run(async ({ db }) => ({
    completed: await db.get(extra.completed),
    otherBooking: await db.get(extra.otherBooking),
    otherOffering: await db.get(extra.otherOffering),
    laterBooking: await db.get(extra.laterBooking),
    laterOffering: await db.get(extra.laterOffering),
    event: await db.get(f.ids.eventId),
  }))
  const result = await f.manager.mutation(api.seatRefunds.cancelTeamEvent, {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    reason: "Synthetic team withdrawal",
  })
  expect(new Set(result.canceledBookingIds)).toEqual(new Set([f.ids.bookingId, extra.waitlisted]))
  expect(result.refundRequestedBookingIds).toHaveLength(0)
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.status).toBe("cancelled")
  expect((await f.t.run(({ db }) => db.get(extra.waitlisted)))?.status).toBe("cancelled")
  expect((await f.t.run(({ db }) => db.get(f.ids.offeringId)))?.isActive).toBe(false)
  expect(
    await f.t.run(async ({ db }) => ({
      completed: await db.get(extra.completed),
      otherBooking: await db.get(extra.otherBooking),
      otherOffering: await db.get(extra.otherOffering),
      laterBooking: await db.get(extra.laterBooking),
      laterOffering: await db.get(extra.laterOffering),
      event: await db.get(f.ids.eventId),
    }))
  ).toEqual(preserve)
  const jobsBefore = await f.t.run(({ db }) => db.system.query("_scheduled_functions").collect())
  const auditsBefore = await f.t.run(({ db }) => db.query("auditLogs").collect())
  const repeat = await f.manager.mutation(api.seatRefunds.cancelTeamEvent, {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    reason: "Synthetic retry",
  })
  expect(repeat.canceledBookingIds).toHaveLength(0)
  expect(await f.t.run(({ db }) => db.system.query("_scheduled_functions").collect())).toHaveLength(
    jobsBefore.length
  )
  expect(await f.t.run(({ db }) => db.query("auditLogs").collect())).toHaveLength(
    auditsBefore.length
  )
  expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(holdBefore)
})

it("rejects ordinary, sign-only, organization-admin and anonymous event cancellation while permitting a platform operator", async () => {
  const f = await eventCancellationFixture()
  const args = {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    reason: "Synthetic cancellation",
  }
  for (const actor of [f.driver, f.signer, f.orgAdmin, f.other])
    await expect(actor.mutation(api.seatRefunds.cancelTeamEvent, args)).rejects.toThrow()
  await expect(f.t.mutation(api.seatRefunds.cancelTeamEvent, args)).rejects.toThrow()
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.status).toBe("pending")
  await f.operator.mutation(api.seatRefunds.cancelTeamEvent, args)
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.status).toBe("cancelled")
})

it("refuses past-event cancellation and oversized enumeration before changing any bookings or listings", async () => {
  const f = await eventCancellationFixture()
  const args = {
    teamId: f.ids.teamId,
    raceEventId: f.ids.eventId,
    reason: "Synthetic cancellation",
  }
  await f.t.run(({ db }) =>
    db.patch(f.ids.eventId, { startDate: "2020-01-01", endDate: "2020-01-02" })
  )
  await expect(f.manager.mutation(api.seatRefunds.cancelTeamEvent, args)).rejects.toThrow()
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.status).toBe("pending")
  expect((await f.t.run(({ db }) => db.get(f.ids.offeringId)))?.isActive).toBe(true)
  await f.t.run(async ({ db }) => {
    await db.patch(f.ids.eventId, { startDate: "2099-01-01", endDate: "2099-01-02" })
    const booking = await db.get(f.ids.bookingId)
    if (!booking) throw new Error("Expected booking")
    const { _id, _creationTime, ...fields } = booking
    for (let i = 0; i < 200; i++)
      await db.insert("seatBookings", { ...fields, status: "waitlisted" })
  })
  await expect(f.manager.mutation(api.seatRefunds.cancelTeamEvent, args)).rejects.toThrow()
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.status).toBe("pending")
  expect((await f.t.run(({ db }) => db.get(f.ids.offeringId)))?.isActive).toBe(true)
  expect(await f.t.run(({ db }) => db.system.query("_scheduled_functions").collect())).toHaveLength(
    0
  )
})
