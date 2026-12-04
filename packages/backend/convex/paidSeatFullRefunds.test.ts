// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { fullRefundFixture } from "../tests/fullRefundFixture"
import { cancellationPercentage } from "./paidSeatFullRefunds"
import { occupiesCapacity } from "./paidSeatInventoryRules"
import { additionalDeletionBlockers } from "./accountDeletionChecks"
import type { RefundObservation, SettlementEvidence } from "./rentalSettlementValidators"
vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const fixtures: Awaited<ReturnType<typeof fullRefundFixture>>[] = []
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  try {
    for (const f of fixtures) await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    fixtures.length = 0
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})
async function fixture(days = 14) {
  const f = await fullRefundFixture(modules, days)
  fixtures.push(f)
  return f
}
type Fixture = Awaited<ReturnType<typeof fixture>>
const OP = "full_operator"
function observation(f: Fixture, status = "succeeded", amount = 10330): RefundObservation {
  return {
    refundId: "re_fullLocal",
    chargeId: f.proof.chargeId,
    paymentIntentId: f.proof.paymentIntentId,
    amount,
    currency: "usd",
    status,
  }
}
async function sync(
  f: Fixture,
  planId: Id<"paidSeatFullRefundPlans">,
  refunds: RefundObservation[] = []
) {
  const version = await f.t.mutation(internal.paidSeatFullRefunds.beginSync, { planId })
  await f.t.mutation(internal.paidSeatFullRefunds.observe, {
    planId,
    version,
    capture: f.proof,
    refunds,
  })
  return version
}
function evidence(
  f: Fixture,
  refunds: RefundObservation[] = [],
  difference = 0
): SettlementEvidence {
  const succeeded = refunds
    .filter((r) => r.status === "succeeded")
    .reduce((n, r) => n + r.amount, 0)
  const allocation = Math.round(9500 * (1 - succeeded / 10330))
  return {
    observedAt: Date.now(),
    stripeChargeId: f.proof.chargeId,
    stripePaymentIntentId: f.proof.paymentIntentId,
    destinationAccountId: f.proof.destinationAccountId,
    currency: "usd",
    capturedAmount: 10330,
    refundAmount: refunds[0]?.amount ?? 0,
    transferReversalIds: [],
    feeRefundIds: [],
    bindingVerified: true,
    allocationVerifiable: true,
    expectedHostAllocation: allocation,
    currentHostAllocation: allocation + difference,
    differenceCents: difference,
    references: [],
    compensatingTransferIds: [],
    refunds,
  }
}
async function record(
  f: Fixture,
  planId: Id<"paidSeatFullRefundPlans">,
  refunds: RefundObservation[] = [],
  difference = 0
) {
  const version = await sync(f, planId, refunds)
  await f.t.mutation(internal.paidSeatFullRefunds.recordEvidence, {
    planId,
    version,
    evidence: evidence(f, refunds, difference),
  })
  return version
}
async function resolve(
  f: Fixture,
  disposition: "keep_held" | "allocation_verified" | "preparation_verified" = "allocation_verified",
  changes: Record<string, unknown> = {}
) {
  const r = (await f.snapshot()).reviews[0]
  return f.op.mutation(api.paidSeatFullRefunds.resolveReview, {
    viewerId: OP,
    reviewId: r._id,
    expectedRevision: r.revision,
    disposition,
    evidenceRef: "private:operator-evidence",
    notes: "Private operator explanation",
    ...changes,
  })
}

describe("full-payment immutable cancellation plans", () => {
  it.each([
    [14, 100, 10330],
    [13.999, 50, 5165],
    [7, 50, 5165],
    [6.999, 0, 0],
  ])("derives %s elapsed days as %s percent including original card fee", async (days, percentage, entitlement) => {
    const f = await fixture(days)
    await f.plan()
    const s = await f.snapshot()
    expect(s.plans[0]).toMatchObject({
      percentage,
      entitlementCents: entitlement,
      capturedAmountCents: 10330,
    })
    expect(s.holds[0].status).toBe("review")
    expect(occupiesCapacity(s.holds[0], Date.now() + 365 * 86400000)).toBe(true)
  })
  it("uses exact millisecond boundary, not date-only or local timezone", () => {
    const checkIn = Date.parse("2099-06-01T12:00:00Z")
    expect(cancellationPercentage("driver", checkIn, checkIn - 14 * 86400000)).toBe(100)
    expect(cancellationPercentage("driver", checkIn, checkIn - 14 * 86400000 + 1)).toBe(50)
    expect(cancellationPercentage("driver", checkIn, checkIn - 7 * 86400000 + 1)).toBe(0)
  })
  it("does not increase a frozen plan on retry as current time changes", async () => {
    const f = await fixture(7),
      id = await f.plan()
    vi.spyOn(Date, "now").mockReturnValue(Date.now() - 7 * 86400000)
    expect(await f.plan()).toBe(id)
    expect((await f.snapshot()).plans[0].entitlementCents).toBe(5165)
  })
  it.each([0, -1])("rejects driver cancellation at/after check-in: %s days", async (days) => {
    const f = await fixture(1)
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2099-06-01T12:00:00Z") - days * 86400000)
    await expect(f.plan()).rejects.toThrow()
    expect((await f.snapshot()).plans).toEqual([])
  })
  it("team cancellation is full rather than a client-supplied percentage", async () => {
    const f = await fixture(1)
    await f.actor(f.SELLER).mutation(api.paidSeatFullRefunds.cancelPurchase, {
      purchaseId: f.fullIds.purchaseId,
      kind: "team",
      reason: "Cannot deliver seat",
    })
    expect((await f.snapshot()).plans[0].entitlementCents).toBe(10330)
  })
  it("event cancellation records one full plan and is replay safe", async () => {
    const f = await fixture(1)
    const args = {
      teamId: f.ids.teamId,
      raceEventId: f.ids.eventId,
      reason: "Synthetic canceled event",
    }
    await f.actor(f.SELLER).mutation(api.seatRefunds.cancelTeamEvent, args)
    await f.actor(f.SELLER).mutation(api.seatRefunds.cancelTeamEvent, args)
    const s = await f.snapshot()
    expect(s.plans).toHaveLength(1)
    expect(s.plans[0]).toMatchObject({ kind: "event", entitlementCents: 10330 })
    expect(s.holds[0].status).toBe("review")
  })
  it.each([
    "ren84_other",
    "ren84_member",
    "full_operator",
  ])("denies nonparticipant cancellation %s", async (subject) => {
    const f = await fixture()
    await expect(
      f.actor(subject).mutation(api.paidSeatFullRefunds.cancelPurchase, {
        purchaseId: f.fullIds.purchaseId,
        kind: "driver",
        reason: "Not my purchase",
      })
    ).rejects.toThrow()
  })
  it("does not let operator reclassify an existing purchase as a full invalid capture", async () => {
    const f = await fixture(7)
    const reviewId = await f.t.run(({ db }) =>
      db.insert("paidSeatPaymentReviews", {
        attemptId: f.fullIds.attemptId,
        paymentIntentId: "pi_fullLocal",
        status: "held",
        reason: "Known purchase",
        createdAt: Date.now(),
      })
    )
    await f.t.run(({ db }) => db.patch(f.fullIds.attemptId, { status: "review" }))
    await expect(
      f.op.mutation(api.paidSeatFullRefunds.prepareInvalidCapture, {
        viewerId: OP,
        paymentReviewId: reviewId,
        reason: "Must not override policy",
      })
    ).rejects.toThrow()
    expect((await f.snapshot()).plans).toEqual([])
  })
  it("allows a known exact no-purchase invalid capture to enter a full-refund plan", async () => {
    const f = await fixture()
    await f.t.run(async ({ db }) => {
      await db.delete(f.fullIds.purchaseId)
      await db.patch(f.fullIds.attemptId, { status: "review" })
      await db.patch((await db.query("paidSeatHolds").first())!._id, {
        status: "review",
      })
    })
    const reviewId = await f.t.run(({ db }) =>
      db.insert("paidSeatPaymentReviews", {
        attemptId: f.fullIds.attemptId,
        paymentIntentId: "pi_fullLocal",
        status: "held",
        reason: "Late capture",
        createdAt: Date.now(),
      })
    )
    await f.op.mutation(api.paidSeatFullRefunds.prepareInvalidCapture, {
      viewerId: OP,
      paymentReviewId: reviewId,
      reason: "Private late-capture review",
    })
    expect((await f.snapshot()).plans[0]).toMatchObject({
      kind: "invalid_capture",
      entitlementCents: 10330,
    })
  })
})

describe("refund reservation and canonical reimbursement", () => {
  it("reserves one durable refund before IO and prevents concurrent duplicates", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id)
    const outcomes = await Promise.allSettled([
      f.op.mutation(internal.paidSeatFullRefunds.reserve, { planId: id, viewerId: OP }),
      f.op.mutation(internal.paidSeatFullRefunds.reserve, { planId: id, viewerId: OP }),
    ])
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    const rows = (await f.snapshot()).refunds
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      requestedAmountCents: 10330,
      settledAmountCents: 0,
      status: "requested",
    })
    expect(rows[0].idempotencyKey).toBe(`paid-seat-full-refund-v1:${rows[0]._id}`)
  })
  it("keeps unknown dispatch reserved even when provider lists no refunds", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id)
    const a = await f.op.mutation(internal.paidSeatFullRefunds.reserve, {
      planId: id,
      viewerId: OP,
    })
    await f.op.mutation(internal.paidSeatFullRefunds.dispatch, { attemptId: a._id, viewerId: OP })
    await sync(f, id)
    await expect(
      f.op.mutation(internal.paidSeatFullRefunds.reserve, { planId: id, viewerId: OP })
    ).rejects.toThrow()
    expect((await f.snapshot()).refunds).toHaveLength(1)
  })
  it("adopts a manual partial refund and reserves only remaining entitlement", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id, [observation(f, "succeeded", 5000)])
    const a = await f.op.mutation(internal.paidSeatFullRefunds.reserve, {
      planId: id,
      viewerId: OP,
    })
    expect(a.requestedAmountCents).toBe(5330)
    expect((await f.snapshot()).refunds[0].source).toBe("external")
  })
  it("does not submit when external reimbursement exceeds policy but not original capture", async () => {
    const f = await fixture(7),
      id = await f.plan()
    await sync(f, id, [observation(f, "succeeded", 6000)])
    await expect(
      f.op.mutation(internal.paidSeatFullRefunds.reserve, { planId: id, viewerId: OP })
    ).rejects.toThrow()
  })
  it("pending is not customer reimbursement; success and true later failure are distinct", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id, [observation(f, "pending")])
    expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(0)
    await sync(f, id, [observation(f)])
    expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(10330)
    await sync(f, id, [observation(f, "failed")])
    const s = await f.snapshot()
    expect(s.refunds[0]).toMatchObject({ status: "failed", settledAmountCents: 0 })
    expect(s.reviews[0].status).toBe("held")
  })
  it("cannot downgrade succeeded refund to an older nonterminal result", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id, [observation(f)])
    await expect(sync(f, id, [observation(f, "pending")])).rejects.toThrow()
    expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(10330)
  })
  it("rejects stale observation and duplicate same-version writes", async () => {
    const f = await fixture(),
      id = await f.plan()
    const old = await f.t.mutation(internal.paidSeatFullRefunds.beginSync, { planId: id })
    const version = await sync(f, id, [observation(f)])
    for (const v of [old, version])
      expect(
        await f.t.mutation(internal.paidSeatFullRefunds.observe, {
          planId: id,
          version: v,
          capture: f.proof,
          refunds: [],
        })
      ).toBe(false)
    expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(10330)
  })
  it.each([
    "chargeId",
    "paymentIntentId",
    "currency",
    "amount",
  ])("rejects tampered refund %s", async (key) => {
    const f = await fixture(),
      id = await f.plan()
    const value = key === "amount" ? 10331 : key === "currency" ? "eur" : "different"
    await expect(sync(f, id, [{ ...observation(f), [key]: value }])).rejects.toThrow()
    expect((await f.snapshot()).refunds).toEqual([])
  })
  it("rejects disappearing known refund evidence", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id, [observation(f)])
    await expect(sync(f, id, [])).rejects.toThrow()
    expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(10330)
  })
  it("allows failed refund retry only with complete fresh balanced evidence", async () => {
    const f = await fixture(),
      id = await f.plan()
    await sync(f, id, [observation(f, "failed")])
    await expect(
      f.op.mutation(internal.paidSeatFullRefunds.reserve, { planId: id, viewerId: OP })
    ).rejects.toThrow()
    await record(f, id, [observation(f, "failed")])
    const a = await f.op.mutation(internal.paidSeatFullRefunds.reserve, {
      planId: id,
      viewerId: OP,
    })
    expect(a.requestedAmountCents).toBe(10330)
  })
})

describe("operator resolution and held obligations", () => {
  it.each([
    "ren84_driver",
    "ren84_seller",
    "ren84_manager",
    "ren84_member",
    "ren84_other",
  ])("denies ordinary role %s", async (subject) => {
    const f = await fixture()
    await f.plan()
    await expect(
      f.actor(subject).query(api.paidSeatFullRefunds.listReviews, { viewerId: subject })
    ).rejects.toThrow()
    const r = (await f.snapshot()).reviews[0]
    await expect(
      f.actor(subject).mutation(api.paidSeatFullRefunds.resolveReview, {
        viewerId: subject,
        reviewId: r._id,
        expectedRevision: r.revision,
        disposition: "keep_held",
        evidenceRef: "ref",
        notes: "note",
      })
    ).rejects.toThrow()
  })
  it("checks exact viewer even for operator identity", async () => {
    const f = await fixture()
    await f.plan()
    await expect(
      f.op.query(api.paidSeatFullRefunds.listReviews, { viewerId: f.DRIVER })
    ).rejects.toThrow()
  })
  it("allows audited keep-held notes without financial proof, never changes settled cents", async () => {
    const f = await fixture()
    await f.plan()
    await resolve(f, "keep_held")
    const s = await f.snapshot()
    expect(s.reviews[0]).toMatchObject({
      status: "held",
      notes: "Private operator explanation",
      evidenceRef: "private:operator-evidence",
    })
    expect(s.refunds).toEqual([])
  })
  it("requires balanced fresh complete proof and retains all other holds after resolution", async () => {
    const f = await fixture(),
      before = await f.snapshot(),
      id = await f.plan()
    await expect(resolve(f)).rejects.toThrow()
    await record(f, id, [observation(f)], 1)
    await expect(resolve(f)).rejects.toThrow()
    await record(f, id, [observation(f)])
    await resolve(f)
    const s = await f.snapshot()
    expect(s.reviews[0].status).toBe("resolved")
    expect(s.refunds[0].settledAmountCents).toBe(10330)
    expect(s.holds[0].status).toBe("review")
    expect(s.payout).toEqual(before.payout)
    expect(s.purchases[0].status).toBe("review")
    expect(s.payments[0].status).toBe("review")
    expect(await f.t.run((ctx) => additionalDeletionBlockers(ctx, f.DRIVER))).not.toEqual([])
  })
  it("invalidates evidence before a refresh and rejects an old revision", async () => {
    const f = await fixture(),
      id = await f.plan()
    await record(f, id, [observation(f)])
    const r = (await f.snapshot()).reviews[0]
    await f.op.mutation(internal.paidSeatFullRefunds.beginReviewRefresh, {
      reviewId: r._id,
      viewerId: OP,
      expectedRevision: r.revision,
    })
    expect((await f.snapshot()).reviews[0].evidence).toBeUndefined()
    await expect(
      resolve(f, "allocation_verified", { expectedRevision: r.revision })
    ).rejects.toThrow()
  })
  it("rejects evidence after60 seconds or a newer observation in flight", async () => {
    const f = await fixture(),
      id = await f.plan()
    await record(f, id, [observation(f)])
    const at = Date.now()
    vi.spyOn(Date, "now").mockReturnValue(at + 60001)
    await expect(resolve(f)).rejects.toThrow()
  })
  it("zero refund due never asserts that money was returned", async () => {
    const f = await fixture(1),
      id = await f.plan()
    await record(f, id)
    await resolve(f, "preparation_verified")
    const status = await f
      .actor(f.DRIVER)
      .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
    expect(status).toMatchObject({ status: "no_refund_due", settledCents: 0, requestedCents: 0 })
  })
  it("sanitizes participant refund status and denies unrelated/anonymous readers", async () => {
    const f = await fixture(),
      id = await f.plan()
    await record(f, id, [observation(f)])
    await resolve(f)
    for (const role of [f.DRIVER, f.SELLER]) {
      const status = await f
        .actor(role)
        .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
      const value = JSON.stringify(status)
      for (const secret of [
        "private:operator-evidence",
        "Private operator explanation",
        "Private local cancellation reason",
        "acct_ren84Synthetic",
        "pi_fullLocal",
        "ch_fullLocal",
      ])
        expect(value).not.toContain(secret)
    }
    await expect(
      f
        .actor(f.OTHER)
        .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
    ).rejects.toThrow()
    await expect(
      f.t.query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
    ).rejects.toThrow()
  })
})

it("projects only current before-delivery cancellation capabilities and disables after the immutable plan", async () => {
  const f = await fixture()
  const args = { offerId: f.offer.offerId }
  const driver = await f.actor(f.DRIVER).query(api.paidSeatFullRefunds.participantStatus, args),
    seller = await f.actor(f.SELLER).query(api.paidSeatFullRefunds.participantStatus, args)
  expect(driver).toMatchObject({
    purchaseId: f.fullIds.purchaseId,
    canCancelDriver: true,
    canCancelTeam: false,
    plan: null,
  })
  expect(seller).toMatchObject({ canCancelDriver: false, canCancelTeam: true })
  await f.grant()
  expect(
    await f.actor(f.MANAGER).query(api.paidSeatFullRefunds.participantStatus, args)
  ).toMatchObject({ canCancelDriver: false, canCancelTeam: true })
  await f.plan()
  expect(
    await f.actor(f.DRIVER).query(api.paidSeatFullRefunds.participantStatus, args)
  ).toMatchObject({ canCancelDriver: false, canCancelTeam: false })
})
it("retains removed seller historical refund access without current team cancellation capability", async () => {
  const f = await fixture()
  await f.t.run(async ({ db }) => {
    const m = await db
      .query("teamOrganizationMembers")
      .withIndex("by_organization_user", (q) =>
        q.eq("organizationId", "org_ren84_test").eq("userId", f.SELLER)
      )
      .unique()
    await db.patch(m!._id, { active: false })
  })
  expect(
    await f
      .actor(f.SELLER)
      .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
  ).toMatchObject({ purchaseId: f.fullIds.purchaseId, canCancelTeam: false })
  await expect(
    f
      .actor(f.SELLER)
      .mutation(api.paidSeatFullRefunds.cancelPurchase, {
        purchaseId: f.fullIds.purchaseId,
        kind: "team",
        reason: "Removed seller",
      })
  ).rejects.toThrow()
})
it("suppresses ordinary cancellation for underway or already disputed purchase", async () => {
  const f = await fixture()
  await f.t.run(({ db }) => db.patch(f.fullIds.purchaseId, { status: "review" }))
  expect(
    await f
      .actor(f.DRIVER)
      .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
  ).toMatchObject({ canCancelDriver: false })
  await expect(f.plan()).rejects.toThrow()
  await f.t.run(({ db }) => db.patch(f.fullIds.purchaseId, { status: "confirmed" }))
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2099-06-01T12:00:00Z"))
  expect(
    await f
      .actor(f.DRIVER)
      .query(api.paidSeatFullRefunds.participantStatus, { offerId: f.offer.offerId })
  ).toMatchObject({ canCancelDriver: false })
})
it("does not accept a verificationError even if numeric allocation fields say zero", async () => {
  const f = await fixture(),
    id = await f.plan(),
    version = await sync(f, id, [observation(f)])
  await f.t.mutation(internal.paidSeatFullRefunds.recordEvidence, {
    planId: id,
    version,
    evidence: {
      ...evidence(f, [observation(f)]),
      verificationError: "Unexplained missing provider provenance",
    },
  })
  await expect(resolve(f)).rejects.toThrow()
})
