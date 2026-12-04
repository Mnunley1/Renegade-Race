import Stripe from "stripe"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import stripeSchema from "../node_modules/@convex-dev/stripe/dist/component/schema.js"
import { fullRefundFixture } from "../tests/fullRefundFixture"
import { api } from "./_generated/api"
import { attemptMetadata } from "./paidSeatPaymentRules"
import { refundObservations } from "./rentalSettlementProvider"

const transport = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), evidence: vi.fn() }))
vi.mock("stripe", async (original) => {
  const { default: Actual } = await original<typeof import("stripe")>()
  return {
    default: class extends Actual {
      constructor(key: string, config?: Stripe.StripeConfig) {
        super(key, {
          ...config,
          maxNetworkRetries: 0,
          httpClient: Actual.createFetchHttpClient(transport.fetch),
        })
      }
    },
  }
})
vi.mock("./rentalSettlementProvider", async (original) => ({
  ...(await original<typeof import("./rentalSettlementProvider")>()),
  readChargeSettlementEvidence: transport.evidence,
}))
vi.mock("./r2", () => ({ r2: {} }))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
const modules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const stripeModules = (
  import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("../node_modules/@convex-dev/stripe/src/component/**/*.ts")
const SECRET = "whsec_full_refund_local_only"
const stripe = new Stripe("sk_test_local_refunds_only")
const fixtures: Awaited<ReturnType<typeof fullRefundFixture>>[] = []
beforeEach(() => {
  vi.useFakeTimers()
  transport.fetch.mockReset()
  transport.evidence.mockReset()
  vi.stubEnv("STRIPE_PLATFORM_WEBHOOK_SECRET", SECRET)
})
afterEach(async () => {
  for (const f of fixtures) await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  fixtures.length = 0
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
async function setup() {
  const f = await fullRefundFixture(modules)
  fixtures.push(f)
  f.t.registerComponent("stripe", stripeSchema, stripeModules)
  const planId = await f.plan()
  const a = (await f.snapshot()).payments[0]
  if (!a) throw new Error("Missing local original payment")
  const metadata = attemptMetadata(a)
  const session = {
    id: a.sessionId,
    object: "checkout.session",
    livemode: false,
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    payment_intent: a.intentId,
    customer: a.customerId,
    amount_total: 10330,
    currency: "usd",
    client_reference_id: a._id,
    metadata,
  }
  const pi = {
    id: a.intentId,
    object: "payment_intent",
    livemode: false,
    status: "succeeded",
    amount: 10330,
    amount_received: 10330,
    currency: "usd",
    customer: a.customerId,
    transfer_data: { destination: a.destination },
    application_fee_amount: 830,
    capture_method: "automatic",
    metadata,
    latest_charge: "ch_fullLocal",
  }
  const charge = {
    id: "ch_fullLocal",
    object: "charge",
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
    metadata,
  }
  const refund = {
    id: "re_fullIngress",
    object: "refund",
    charge: charge.id,
    payment_intent: a.intentId,
    amount: 10330,
    currency: "usd",
    status: "pending",
    balance_transaction: null,
    failure_balance_transaction: null,
    transfer_reversal: null,
    source_transfer_reversal: null,
    metadata: { type: "invoice_damage_deposit_refund", invoiceId: "unrelated_invoice" },
  }
  const events = new Map<string, unknown>()
  let failRead = false
  transport.fetch.mockImplementation((input, init) => {
    const u = new URL(String(input)),
      path = u.pathname
    if (init?.method && init.method !== "GET")
      throw new Error("Unexpected financial POST in ingress test")
    const headers = new Headers(init?.headers)
    if (
      headers.get("authorization") !== "Bearer sk_test_local_refunds_only" ||
      headers.has("stripe-account")
    )
      throw new Error("Wrong provider scope")
    let value: unknown
    if (path.startsWith("/v1/events/")) value = events.get(path.slice("/v1/events/".length))
    else if (failRead)
      return Promise.resolve(
        Response.json(
          { error: { type: "api_error", message: "Temporary canonical read failure" } },
          { status: 503 }
        )
      )
    else if (path === `/v1/checkout/sessions/${a.sessionId}`) value = session
    else if (path === `/v1/payment_intents/${a.intentId}`) value = pi
    else if (path === "/v1/charges/ch_fullLocal") value = charge
    else if (path === "/v1/refunds") value = { object: "list", data: [refund], has_more: false }
    else if (path === "/v1/refunds/re_fullIngress") value = refund
    else throw new Error(`Unexpected provider path ${path}`)
    return Promise.resolve(
      Response.json(value ?? { error: { type: "invalid_request_error", message: "Not found" } }, {
        status: value ? 200 : 404,
      })
    )
  })
  transport.evidence.mockImplementation(() =>
    Promise.resolve({
      observedAt: Date.now(),
      stripeChargeId: charge.id,
      stripePaymentIntentId: a.intentId,
      destinationAccountId: a.destination,
      currency: "usd",
      capturedAmount: 10330,
      refundAmount: 10330,
      transferReversalIds: [],
      feeRefundIds: [],
      bindingVerified: true,
      allocationVerifiable: false,
      expectedHostAllocation: null,
      currentHostAllocation: null,
      differenceCents: null,
      verificationError: "Local ingress test does not assert seller allocation",
      references: [],
      compensatingTransferIds: [],
      refunds: refundObservations(
        [refund as unknown as Stripe.Refund],
        charge as unknown as Stripe.Charge
      ),
    })
  )
  async function post(
    type: "refund.created" | "refund.updated" | "refund.failed" | "charge.refunded",
    id: string,
    overrides: Record<string, unknown> = {},
    secret = SECRET
  ) {
    const object = type === "charge.refunded" ? charge : refund
    const e = {
      id,
      object: "event",
      type,
      livemode: false,
      api_version: "2025-08-27.basil",
      data: { object },
      ...overrides,
    }
    events.set(id, e)
    const payload = JSON.stringify(e)
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({
      payload,
      secret,
      cryptoProvider: Stripe.createSubtleCryptoProvider(),
    })
    return f.t.fetch("/stripe/platform-webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    })
  }
  const legacy = () =>
    f.t.run(async ({ db }) => ({
      payments: await db.query("payments").collect(),
      bookings: await db.query("seatBookings").collect(),
      invoices: await db.query("invoices").collect(),
      seatRefunds: await db.query("seatRefundAttempts").collect(),
      payouts: await db.query("payoutRecoveryCases").collect(),
    }))
  return {
    ...f,
    planId,
    refund,
    charge,
    post,
    legacy,
    fail: () => {
      failRead = true
    },
    recover: () => {
      failRead = false
    },
  }
}
it.each([
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.refunded",
] as const)("routes signed %s by original full-payment binding before poisoned invoice metadata", async (type) => {
  const f = await setup(),
    before = await f.legacy()
  f.refund.status = type === "refund.failed" ? "failed" : "succeeded"
  f.charge.amount_refunded = f.refund.status === "succeeded" ? 10330 : 0
  expect((await f.post(type, `evt_full_${type}`)).status).toBe(200)
  expect((await f.post(type, `evt_full_${type}`)).status).toBe(200)
  const state = await f.snapshot()
  expect(state.refunds).toHaveLength(1)
  expect(state.refunds[0]).toMatchObject({
    refundId: "re_fullIngress",
    status: f.refund.status,
    settledAmountCents: f.refund.status === "succeeded" ? 10330 : 0,
  })
  expect(state.reviews[0]?.status).toBe("held")
  expect(state.holds[0]?.status).toBe("review")
  expect(await f.legacy()).toEqual(before)
})
it.each([
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.refunded",
] as const)("retries %s after transient canonical failure without a false settlement or legacy effects", async (type) => {
  const f = await setup(),
    before = await f.legacy()
  f.refund.status = "succeeded"
  f.charge.amount_refunded = 10330
  f.fail()
  expect((await f.post(type, `evt_retry_${type}`)).status).toBe(500)
  expect((await f.snapshot()).refunds).toEqual([])
  expect(await f.legacy()).toEqual(before)
  f.recover()
  expect((await f.post(type, `evt_retry_${type}`)).status).toBe(200)
  expect((await f.snapshot()).refunds).toHaveLength(1)
  expect((await f.snapshot()).refunds[0]?.settledAmountCents).toBe(10330)
  expect(await f.legacy()).toEqual(before)
})
it.each([
  { change: { livemode: true }, secret: SECRET },
  { change: { account: "acct_connected" }, secret: SECRET },
  { change: {}, secret: "whsec_wrong_secret" },
])("rejects wrong mode/scope/signature before domain effects", async ({ change, secret }) => {
  const f = await setup(),
    before = await f.snapshot()
  expect((await f.post("refund.updated", "evt_wrong_full", change, secret)).status).toBe(400)
  expect(await f.snapshot()).toEqual(before)
})

it("does not reopen a resolved review on exact signed replay, but a new failed outcome reopens it", async () => {
  const f = await setup()
  const original = transport.evidence.getMockImplementation()
  if (!original) throw new Error("Missing local evidence reader")
  transport.evidence.mockImplementation(async (...args: unknown[]) => ({
    ...(await original(...args)),
    allocationVerifiable: true,
    expectedHostAllocation: 0,
    currentHostAllocation: 0,
    differenceCents: 0,
    verificationError: undefined,
  }))
  f.refund.status = "succeeded"
  f.charge.amount_refunded = 10330
  expect((await f.post("refund.updated", "evt_full_resolved_replay")).status).toBe(200)
  const review = (await f.snapshot()).reviews[0]
  if (!review) throw new Error("Missing local review")
  await f.op.mutation(api.paidSeatFullRefunds.resolveReview, {
    viewerId: "full_operator",
    reviewId: review._id,
    expectedRevision: review.revision,
    disposition: "allocation_verified",
    evidenceRef: "Local provider double, never a production proof",
    notes: "Synthetic resolved replay regression",
  })
  const before = await f.snapshot()
  const audit = await f.t.run(({ db }) => db.query("auditLogs").collect())
  expect(before.reviews[0]?.status).toBe("resolved")
  expect((await f.post("refund.updated", "evt_full_resolved_replay")).status).toBe(200)
  expect(await f.snapshot()).toEqual(before)
  expect(await f.t.run(({ db }) => db.query("auditLogs").collect())).toEqual(audit)
  f.refund.status = "failed"
  f.charge.amount_refunded = 0
  expect((await f.post("refund.failed", "evt_full_failed_after_resolved")).status).toBe(200)
  const changed = await f.snapshot()
  expect(changed.refunds[0]?.settledAmountCents).toBe(0)
  expect(changed.reviews[0]?.status).toBe("held")
  expect(changed.holds[0]?.status).toBe("review")
})
