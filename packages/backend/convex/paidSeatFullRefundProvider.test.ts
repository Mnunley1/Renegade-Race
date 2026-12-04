// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import type { ActionCtx } from "./_generated/server"
import { api, internal } from "./_generated/api"
import { fullRefundFixture } from "../tests/fullRefundFixture"
import { attemptMetadata } from "./paidSeatPaymentRules"
import { readFullSeatCapture, syncFullSeatRefunds } from "./paidSeatFullRefundProvider"
import type { SettlementEvidence } from "./rentalSettlementValidators"
const runtime = vi.hoisted(() => ({
  stripe: {} as unknown,
  evidenceDifference: 0,
  evidenceFails: false,
}))
vi.mock("stripe", () => ({
  default: vi.fn(function StripeMock() {
    return runtime.stripe
  }),
}))
vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
vi.mock("./rentalSettlementProvider", async (importOriginal) => {
  const original = await importOriginal<typeof import("./rentalSettlementProvider")>()
  return {
    ...original,
    readChargeSettlementEvidence: vi.fn(
      async (stripe: Stripe, p: { stripeAccountId: string }, charge: Stripe.Charge) => {
        if (runtime.evidenceFails) throw new Error("Allocation provider temporarily unavailable")
        const rows: Stripe.Refund[] = []
        for await (const r of stripe.refunds.list({ charge: charge.id })) rows.push(r)
        const refunds = original.refundObservations(rows, charge),
          successful = refunds
            .filter((r) => r.status === "succeeded")
            .reduce((n, r) => n + r.amount, 0),
          allocation = Math.round(9500 * (1 - successful / 10330))
        return {
          observedAt: Date.now(),
          stripeChargeId: charge.id,
          stripePaymentIntentId:
            typeof charge.payment_intent === "string" ? charge.payment_intent : "",
          destinationAccountId: p.stripeAccountId,
          currency: "usd",
          capturedAmount: 10330,
          refundAmount: refunds[0]?.amount ?? 0,
          transferReversalIds: [],
          feeRefundIds: [],
          bindingVerified: true,
          allocationVerifiable: refunds.every((r) =>
            ["succeeded", "failed", "canceled"].includes(r.status)
          ),
          expectedHostAllocation: allocation,
          currentHostAllocation: allocation + runtime.evidenceDifference,
          differenceCents: runtime.evidenceDifference,
          references: [],
          compensatingTransferIds: [],
          refunds,
        } satisfies SettlementEvidence
      }
    ),
  }
})
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const fixtures: Awaited<ReturnType<typeof fullRefundFixture>>[] = []
beforeEach(() => {
  vi.useFakeTimers()
  runtime.evidenceDifference = 0
  runtime.evidenceFails = false
})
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
async function fixture() {
  const f = await fullRefundFixture(modules)
  fixtures.push(f)
  const planId = await f.plan()
  const data = await f.t.query(internal.paidSeatFullRefunds.load, { planId })
  if (!data?.paymentAttempt) throw new Error("fixture")
  const a = data.paymentAttempt,
    m = attemptMetadata(a)
  const refunds: Record<string, unknown>[] = []
  const session = {
    id: a.sessionId,
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    livemode: false,
    payment_intent: a.intentId,
    customer: a.customerId,
    amount_total: 10330,
    currency: "usd",
    client_reference_id: a._id,
    metadata: { ...m },
  }
  const pi = {
    id: a.intentId,
    status: "succeeded",
    livemode: false,
    amount: 10330,
    amount_received: 10330,
    currency: "usd",
    customer: a.customerId,
    transfer_data: { destination: a.destination },
    application_fee_amount: 830,
    capture_method: "automatic",
    latest_charge: "ch_fullLocal",
    metadata: { ...m },
  }
  const charge = {
    id: "ch_fullLocal",
    payment_intent: a.intentId,
    livemode: false,
    paid: true,
    captured: true,
    disputed: false,
    amount: 10330,
    amount_captured: 10330,
    amount_refunded: 0,
    currency: "usd",
    customer: a.customerId,
    transfer_data: { destination: a.destination },
    application_fee_amount: 830,
    metadata: { ...m },
    transfer: "tr_fullLocal",
  }
  const provider = {
    checkout: { sessions: { retrieve: vi.fn(() => Promise.resolve(session)) } },
    paymentIntents: { retrieve: vi.fn(() => Promise.resolve(pi)) },
    charges: { retrieve: vi.fn(() => Promise.resolve(charge)) },
    refunds: {
      list: vi.fn(() => refunds),
      retrieve: vi.fn((refundId: string) => {
        const row = refunds.find((x) => x.id === refundId)
        return row ? Promise.resolve(row) : Promise.reject(new Error("Refund absent"))
      }),
      create: vi.fn((params: Stripe.RefundCreateParams, _options: Stripe.RequestOptions) => {
        const r = {
          id: `re_full${refunds.length}`,
          charge: charge.id,
          payment_intent: pi.id,
          status: "pending",
          amount: params.amount,
          currency: "usd",
          metadata: params.metadata,
        }
        refunds.push(r)
        return Promise.resolve(r)
      }),
    },
  }
  runtime.stripe = provider
  const ctx = {
    runQuery: (fn: Parameters<typeof f.op.query>[0], args: unknown) =>
      f.op.query(fn, args as never),
    runMutation: (fn: Parameters<typeof f.op.mutation>[0], args: unknown) =>
      f.op.mutation(fn, args as never),
  } as unknown as ActionCtx
  const args = async () => {
    const r = (await f.snapshot()).reviews[0]
    return { viewerId: "full_operator", reviewId: r._id, expectedRevision: r.revision }
  }
  return {
    ...f,
    data,
    a,
    planId,
    session,
    pi,
    charge,
    refunds,
    provider,
    stripe: provider as unknown as Stripe,
    ctx,
    args,
  }
}
it("public operator execution freezes original amount/recipient, reserves before POST and reports pending only", async () => {
  const f = await fixture()
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
  const [params, options] = f.provider.refunds.create.mock.calls[0]
  const s = await f.snapshot()
  expect(params).toMatchObject({
    payment_intent: "pi_fullLocal",
    amount: 10330,
    reverse_transfer: true,
    refund_application_fee: true,
  })
  expect(params).not.toHaveProperty("destination")
  expect(options.idempotencyKey).toBe(s.refunds[0].idempotencyKey)
  expect(s.refunds[0]).toMatchObject({
    status: "pending",
    settledAmountCents: 0,
    refundId: "re_full0",
  })
  expect(s.refunds[0].dispatchedAt).toBeDefined()
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
})
it("unknown POST response is recovered by original refund metadata without another POST", async () => {
  const f = await fixture()
  f.provider.refunds.create.mockImplementationOnce((params) => {
    f.refunds.push({
      id: "re_lost",
      charge: "ch_fullLocal",
      payment_intent: "pi_fullLocal",
      amount: params.amount,
      currency: "usd",
      status: "pending",
      metadata: params.metadata,
    })
    return Promise.reject(new Error("Lost provider response"))
  })
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  const s = await f.snapshot()
  expect(s.refunds).toHaveLength(1)
  expect(s.refunds[0]).toMatchObject({
    refundId: "re_lost",
    status: "pending",
    source: "application",
  })
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
})
it("an empty provider list after uncertain POST never permits replacement, even long afterward", async () => {
  const f = await fixture()
  f.provider.refunds.create.mockRejectedValueOnce(new Error("Request outcome unknown"))
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 86400000)
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
  expect((await f.snapshot()).refunds[0].status).toBe("requested")
})
it("canonical pending -> success -> failed updates customer cents without compensating transfers or hold release", async () => {
  const f = await fixture()
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  f.refunds[0].status = "succeeded"
  f.charge.amount_refunded = 10330
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  expect((await f.snapshot()).refunds[0].settledAmountCents).toBe(10330)
  f.refunds[0].status = "failed"
  f.charge.amount_refunded = 0
  runtime.evidenceDifference = -9500
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  const s = await f.snapshot()
  expect(s.refunds[0]).toMatchObject({ status: "failed", settledAmountCents: 0 })
  expect(s.reviews[0].evidence?.differenceCents).toBe(-9500)
  expect(s.holds[0].status).toBe("review")
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
})
it("failed allocation resolution and fresh operator retry have no refresh dead end or over-refund", async () => {
  const f = await fixture()
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  f.refunds[0].status = "failed"
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  await f.op.mutation(api.paidSeatFullRefunds.resolveReview, {
    ...(await f.args()),
    disposition: "allocation_verified",
    evidenceRef: "provider:zero-difference",
    notes: "Verified failed original refund and balanced seller",
  })
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  const s = await f.snapshot()
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(2)
  expect(s.refunds).toHaveLength(2)
  expect(s.refunds[1].requestedAmountCents).toBe(10330)
  expect(s.refunds[1].idempotencyKey).not.toBe(s.refunds[0].idempotencyKey)
  f.refunds[1].status = "succeeded"
  f.charge.amount_refunded = 10330
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  expect((await f.snapshot()).refunds.reduce((n, r) => n + r.settledAmountCents, 0)).toBe(10330)
})
it.each([
  "sessionCustomer",
  "intentDestination",
  "chargeDestination",
  "grossAmount",
  "appFee",
  "liveMode",
  "metadata",
  "disputed",
])("rejects %s capture tampering before any refund reservation/POST", async (field) => {
  const f = await fixture()
  if (field === "sessionCustomer") f.session.customer = "cus_other"
  if (field === "intentDestination") f.pi.transfer_data.destination = "acct_other"
  if (field === "chargeDestination") f.charge.transfer_data.destination = "acct_other"
  if (field === "grossAmount") f.charge.amount_captured--
  if (field === "appFee") f.pi.application_fee_amount--
  if (field === "liveMode") f.pi.livemode = true
  if (field === "metadata") f.session.metadata.driverId = "other"
  if (field === "disputed") f.charge.disputed = true
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  expect(f.provider.refunds.create).not.toHaveBeenCalled()
  expect((await f.snapshot()).refunds).toEqual([])
})
it("validates original capture without current destination ownership/signature readiness", async () => {
  const f = await fixture()
  await f.t.run(({ db }) =>
    db.patch(f.ids.users[f.SELLER], {
      stripeAccountId: "acct_replaced",
      stripeAccountStatus: "restricted",
    })
  )
  await expect(readFullSeatCapture(f.stripe, f.a, f.data.purchase)).resolves.toBeDefined()
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  expect(f.provider.refunds.create).toHaveBeenCalledTimes(1)
})
it("does not bind poisoned refund metadata before verifying canonical charge/PI", async () => {
  const f = await fixture()
  await syncFullSeatRefunds(f.ctx, f.planId, f.stripe)
  const reserved = await f.op.mutation(internal.paidSeatFullRefunds.reserve, {
    planId: f.planId,
    viewerId: "full_operator",
  })
  f.refunds.push({
    id: "re_wrong",
    charge: "ch_other",
    payment_intent: "pi_other",
    amount: 10330,
    currency: "usd",
    status: "pending",
    metadata: { fullSeatRefundAttemptId: reserved._id },
  })
  await expect(syncFullSeatRefunds(f.ctx, f.planId, f.stripe)).rejects.toThrow()
  expect((await f.snapshot()).refunds[0].refundId).toBeUndefined()
})
it("reconciles all yielded refund pages before deciding the remaining refundable amount", async () => {
  const f = await fixture()
  for (let i = 0; i < 101; i++)
    f.refunds.push({
      id: `re_page${i}`,
      charge: "ch_fullLocal",
      payment_intent: "pi_fullLocal",
      amount: 1,
      currency: "usd",
      status: "succeeded",
      metadata: {},
    })
  f.charge.amount_refunded = 101
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  expect(f.provider.refunds.retrieve.mock.calls.length).toBeGreaterThanOrEqual(101)
  expect(f.provider.refunds.create.mock.calls[0][0].amount).toBe(10229)
})
it("failed refresh cannot leave prior closing proof usable", async () => {
  const f = await fixture()
  await f.op.action(api.paidSeatFullRefundProvider.refreshReview, await f.args())
  expect((await f.snapshot()).reviews[0].evidence).toBeDefined()
  f.provider.checkout.sessions.retrieve.mockRejectedValueOnce(new Error("Unavailable"))
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.refreshReview, await f.args())
  ).rejects.toThrow()
  const s = await f.snapshot()
  expect(s.reviews[0].evidence).toBeUndefined()
  expect(s.reviews[0].status).toBe("held")
})
it("requires explicit confirmation and current operator before execution", async () => {
  const f = await fixture()
  await expect(
    f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: false,
    })
  ).rejects.toThrow()
  await expect(
    f.actor(f.SELLER).action(api.paidSeatFullRefundProvider.requestRefund, {
      ...(await f.args()),
      confirmed: true,
    })
  ).rejects.toThrow()
  expect(f.provider.refunds.create).not.toHaveBeenCalled()
})

it("ignores an unexpected create response object and binds only the independently retrieved rightful refund", async () => {
  const f = await fixture()
  f.provider.refunds.create.mockImplementationOnce((params) => {
    f.refunds.push({
      id: "re_actual",
      charge: "ch_fullLocal",
      payment_intent: "pi_fullLocal",
      amount: params.amount,
      currency: "usd",
      status: "pending",
      metadata: params.metadata,
    })
    return Promise.resolve({
      id: "re_wrong_response",
      charge: "ch_other",
      payment_intent: "pi_other",
      amount: 1,
      currency: "eur",
      status: "pending",
      metadata: {},
    })
  })
  await f.op.action(api.paidSeatFullRefundProvider.requestRefund, {
    ...(await f.args()),
    confirmed: true,
  })
  expect((await f.snapshot()).refunds[0].refundId).toBe("re_actual")
})
