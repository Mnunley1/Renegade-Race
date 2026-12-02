// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import Stripe from "stripe"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import stripeSchema from "../node_modules/@convex-dev/stripe/dist/component/schema.js"
import { api, internal } from "./_generated/api"
import schema from "./schema"

const { stripeFetch, providerEvents } = vi.hoisted(() => ({
  stripeFetch: vi.fn<typeof fetch>(),
  providerEvents: new Map<string, unknown>(),
}))
vi.mock("stripe", async (original) => {
  const { default: RealStripe } = await original<typeof import("stripe")>()
  return {
    default: class TestStripe extends RealStripe {
      constructor(key: string, config?: Stripe.StripeConfig) {
        super(key, {
          ...config,
          httpClient: RealStripe.createFetchHttpClient((input, init) => {
            const path = new URL(String(input)).pathname
            if (path.startsWith("/v1/events/")) {
              const event = providerEvents.get(decodeURIComponent(path.slice("/v1/events/".length)))
              return Promise.resolve(
                Response.json(
                  event ?? { error: { message: "No such event", type: "invalid_request_error" } },
                  { status: event ? 200 : 404 }
                )
              )
            }
            return stripeFetch(input, init)
          }),
        })
      }
    },
  }
})
vi.mock("./r2", () => ({ r2: {} }))
const modules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
const stripeModules = (
  import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }
).glob("../node_modules/@convex-dev/stripe/src/component/**/*.ts")
const secret = "whsec_seat_refund_synthetic"
const stripe = new Stripe("sk_test_seat_refunds")
beforeEach(() => {
  vi.useFakeTimers()
  stripeFetch.mockReset()
  providerEvents.clear()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_seat_refunds")
  vi.stubEnv("STRIPE_PLATFORM_WEBHOOK_SECRET", secret)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

async function fixture() {
  const t = convexTest(schema, modules)
  t.registerComponent("stripe", stripeSchema, stripeModules)
  const ids = await t.run(async ({ db }) => {
    for (const subject of ["driver", "seller"])
      await db.insert("users", { externalId: subject, name: `Synthetic ${subject}` })
    const teamId = await db.insert("teams", {
      ownerId: "seller",
      name: "Synthetic",
      description: "Synthetic",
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
      name: "Synthetic",
      createdByUserId: "seller",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const eventId = await db.insert("raceEvents", {
      seriesId,
      name: "Synthetic",
      startDate: "2099-01-01",
      endDate: "2099-01-02",
      trackName: "Synthetic",
      createdByUserId: "seller",
      isActive: true,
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
      teamCarId: carId,
      raceEventId: eventId,
      hostUserId: "seller",
      title: "Synthetic",
      spotCount: 1,
      priceCents: 5000,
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
      hostUserId: "seller",
      driverId: "driver",
      status: "cancelled",
      priceCents: 5000,
      depositCents: 5000,
      balanceCents: 0,
      platformFeePercentage: 5,
      availableStartDate: "2099-01-01",
      availableEndDate: "2099-01-02",
      driverExperience: "advanced",
      budgetBand: "Synthetic",
      seriesClass: "Synthetic",
      whyBuying: "Synthetic",
      depositPaymentStatus: "paid",
      balancePaymentStatus: "paid",
      stripeDepositPaymentIntentId: "pi_deposit",
      createdAt: 1,
      updatedAt: 1,
    })
    const holdId = await db.insert("payoutRecoveryCases", {
      caseKey: "REN85-WEBHOOK-HOLD",
      subject: "seller",
      legacyAccountId: "acct_seller",
      currentAccountId: "acct_seller",
      held: true,
      state: "held",
      version: 2,
      evidenceRef: "synthetic",
      createdAt: 1,
      updatedAt: 1,
    })
    return { teamId, bookingId, holdId }
  })
  const metadata = {
    bookingType: "seat",
    phase: "deposit",
    seatBookingId: ids.bookingId,
    driverId: "driver",
    hostUserId: "seller",
    platformFee: "250",
    processingFee: "181",
  }
  const intent = {
    object: "payment_intent",
    id: "pi_deposit",
    amount: 5181,
    amount_received: 5181,
    currency: "usd",
    status: "succeeded",
    latest_charge: "ch_deposit",
    transfer_data: { destination: "acct_seller" },
    metadata,
    livemode: false,
  }
  const charge = {
    object: "charge",
    id: "ch_deposit",
    payment_intent: "pi_deposit",
    amount: 5181,
    amount_captured: 5181,
    currency: "usd",
    paid: true,
    status: "succeeded",
    livemode: false,
    metadata,
    transfer_data: { destination: "acct_seller" },
    transfer: "tr_seat",
    application_fee: "fee_seat",
    application_fee_amount: 431,
  }
  let refunds = [
    {
      object: "refund",
      id: "re_deposit",
      payment_intent: "pi_deposit",
      charge: "ch_deposit",
      amount: 5181,
      currency: "usd",
      status: "pending",
      metadata,
      livemode: false,
      created: 1,
      transfer_reversal: "trr_seat",
      balance_transaction: "bt_refund",
      failure_balance_transaction: undefined as string | undefined,
    },
  ]
  stripeFetch.mockImplementation(async (input, init) => {
    await Promise.resolve()
    const url = new URL(String(input))
    const method = init?.method ?? "GET"
    if (method !== "GET") throw new Error("Webhook reconciliation attempted a money mutation")
    const path = url.pathname
    const list = (data: unknown[]) => ({ object: "list", data, has_more: false, url: path })
    if (path === "/v1/payment_intents/pi_deposit") return Response.json(intent)
    if (path === "/v1/charges/ch_deposit") return Response.json(charge)
    if (path === "/v1/refunds") {
      if (refunds.length > 1 && !url.searchParams.has("starting_after"))
        return Response.json({ ...list(refunds.slice(0, 1)), has_more: true })
      return Response.json(
        list(url.searchParams.has("starting_after") ? refunds.slice(1) : refunds)
      )
    }
    if (path.startsWith("/v1/refunds/"))
      return Response.json(refunds.find((r) => r.id === path.split("/").at(-1)))
    if (path === "/v1/transfers/tr_seat")
      return Response.json({
        object: "transfer",
        id: "tr_seat",
        amount: 5181,
        amount_reversed: 5181,
        currency: "usd",
        source_transaction: "ch_deposit",
        destination: "acct_seller",
      })
    if (path === "/v1/transfers/tr_seat/reversals")
      return Response.json(
        list([
          {
            object: "transfer_reversal",
            id: "trr_seat",
            amount: 5181,
            currency: "usd",
            transfer: "tr_seat",
            source_refund: "re_deposit",
          },
        ])
      )
    if (path === "/v1/application_fees/fee_seat")
      return Response.json({
        object: "application_fee",
        id: "fee_seat",
        amount: 431,
        amount_refunded: 431,
        currency: "usd",
        account: "acct_seller",
        originating_transaction: "ch_deposit",
      })
    if (path === "/v1/application_fees/fee_seat/refunds")
      return Response.json(
        list([
          { object: "fee_refund", id: "fr_seat", amount: 431, currency: "usd", fee: "fee_seat" },
        ])
      )
    return Response.json(
      {
        error: {
          message: `Unexpected synthetic provider path ${path}`,
          type: "invalid_request_error",
        },
      },
      { status: 404 }
    )
  })
  async function post(
    type: string,
    eventId: string,
    object: object,
    {
      account,
      livemode = false,
      signingSecret = secret,
    }: { account?: string; livemode?: boolean; signingSecret?: string } = {}
  ) {
    const payload = JSON.stringify({
      object: "event",
      id: eventId,
      type,
      data: { object },
      account,
      livemode,
      api_version: "2025-08-27.basil",
      created: Math.floor(Date.now() / 1000),
    })
    providerEvents.set(eventId, JSON.parse(payload))
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({
      payload,
      secret: signingSecret,
      cryptoProvider: Stripe.createSubtleCryptoProvider(),
    })
    return t.fetch("/stripe/platform-webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    })
  }
  return {
    t,
    ids,
    intent,
    charge,
    post,
    get refund() {
      return refunds[0]
    },
    setRefunds: (next: typeof refunds) => {
      refunds = next
    },
    reserve: async () => {
      const r = await t.mutation(internal.seatRefunds.reserveRefund, {
        bookingId: ids.bookingId,
        phase: "deposit",
        paymentIntentId: "pi_deposit",
        chargeId: "ch_deposit",
        destinationAccountId: "acct_seller",
        capturedAmountCents: 5181,
        currency: "usd",
        entitlementCents: 5181,
        reason: "Synthetic cancellation",
      })
      if (!r.attempt) throw new Error("Expected reserved attempt")
      Object.assign(refunds[0].metadata, { seatRefundAttemptId: r.attempt._id })
      return { ...r, attempt: r.attempt }
    },
  }
}

describe("signed seat refund webhook reconciliation", () => {
  it("reconciles pending-to-success from current provider state and ignores replayed stale payload status", async () => {
    const f = await fixture()
    const reserved = await f.reserve()
    const holdBefore = await f.t.run(({ db }) => db.get(f.ids.holdId))
    expect((await f.post("refund.created", "evt_seat_pending", f.refund)).status).toBe(200)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
    f.refund.status = "succeeded"
    expect((await f.post("refund.updated", "evt_seat_success", f.refund)).status).toBe(200)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
      "refunded"
    )
    expect(
      (await f.post("refund.created", "evt_seat_pending", { ...f.refund, status: "pending" }))
        .status
    ).toBe(200)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
      "refunded"
    )
    if (!reserved.attempt) throw new Error("Expected reserved attempt")
    expect((await f.t.run(({ db }) => db.get(reserved.attempt._id)))?.status).toBe("succeeded")
    expect(await f.t.run(({ db }) => db.get(f.ids.holdId))).toEqual(holdBefore)
    expect(stripeFetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true)
  })

  it("routes a genuine later failure into durable review without another refund or transfer", async () => {
    const f = await fixture()
    await f.reserve()
    f.refund.status = "succeeded"
    expect((await f.post("refund.updated", "evt_seat_first_success", f.refund)).status).toBe(200)
    f.refund.status = "failed"
    f.refund.failure_balance_transaction = "bt_refund_returned"
    expect((await f.post("refund.failed", "evt_seat_later_failure", f.refund)).status).toBe(200)
    const state = await f.t.run(async ({ db }) => ({
      booking: await db.get(f.ids.bookingId),
      reviews: await db.query("seatSettlementReviews").collect(),
    }))
    expect(state.booking).toMatchObject({
      depositPaymentStatus: "paid",
      seatRefundedCents: 0,
      seatRefundStatus: "review",
    })
    expect(state.reviews).toHaveLength(1)
    expect(state.reviews[0]).toMatchObject({ status: "held", refundStatus: "failed" })
    expect(stripeFetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true)
  })

  it("adopts a legacy external refund into review using the stored payment binding", async () => {
    const f = await fixture()
    f.refund.status = "succeeded"
    expect((await f.post("refund.updated", "evt_external_seat_refund", f.refund)).status).toBe(200)
    const state = await f.t.run(async ({ db }) => ({
      attempts: await db.query("seatRefundAttempts").collect(),
      reviews: await db.query("seatSettlementReviews").collect(),
    }))
    expect(state.attempts).toHaveLength(1)
    expect(state.attempts[0]).toMatchObject({
      source: "external",
      refundId: "re_deposit",
      settledAmountCents: 5181,
    })
    expect(state.reviews[0]).toMatchObject({ status: "held" })
  })

  it("rejects invalid signature, live-mode mismatch and connected-account scope before any seat mutation", async () => {
    const f = await fixture()
    await f.reserve()
    stripeFetch.mockClear()
    expect(
      (
        await f.post("refund.updated", "evt_bad_signature", f.refund, {
          signingSecret: "whsec_wrong",
        })
      ).status
    ).toBe(400)
    expect(
      (
        await f.post(
          "refund.updated",
          "evt_live_mismatch",
          { ...f.refund, livemode: true },
          { livemode: true }
        )
      ).status
    ).toBe(400)
    expect(
      (await f.post("refund.updated", "evt_connect_scope", f.refund, { account: "acct_foreign" }))
        .status
    ).toBe(400)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
    expect(await f.t.run(({ db }) => db.query("seatRefundObservations").collect())).toHaveLength(0)
    expect(stripeFetch).not.toHaveBeenCalled()
  })

  it("does not accept a charge with another destination or another payment intent", async () => {
    const f = await fixture()
    await f.reserve()
    f.charge.transfer_data.destination = "acct_other"
    expect(
      (await f.post("refund.updated", "evt_wrong_destination", f.refund)).status
    ).toBeGreaterThanOrEqual(400)
    expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
    f.charge.transfer_data.destination = "acct_seller"
    f.charge.payment_intent = "pi_other"
    expect(
      (await f.post("refund.updated", "evt_wrong_intent", f.refund)).status
    ).toBeGreaterThanOrEqual(400)
    expect(await f.t.run(({ db }) => db.query("seatRefundObservations").collect())).toHaveLength(0)
  })
})

it("reads all provider refund pages and reconciles separate external partial amounts without overcounting", async () => {
  const f = await fixture()
  const first = { ...f.refund, status: "succeeded", amount: 2591 }
  const second = { ...f.refund, id: "re_second", status: "succeeded", amount: 2590 }
  f.setRefunds([first, second])
  expect((await f.post("refund.updated", "evt_partial_refund_pages", first)).status).toBe(200)
  const attempts = await f.t.run(({ db }) => db.query("seatRefundAttempts").collect())
  expect(attempts).toHaveLength(2)
  expect(attempts.reduce((n, row) => n + row.settledAmountCents, 0)).toBe(5181)
  expect(
    stripeFetch.mock.calls.some(
      ([input]) => new URL(String(input)).searchParams.get("starting_after") === "re_deposit"
    )
  ).toBe(true)
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe(
    "refunded"
  )
})

it("uses verified provider refund identity and mode rather than an authenticated event's claims alone", async () => {
  const f = await fixture()
  await f.reserve()
  f.charge.livemode = true
  expect(
    (await f.post("refund.updated", "evt_provider_wrong_mode", { ...f.refund, livemode: false }))
      .status
  ).toBeGreaterThanOrEqual(400)
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  f.charge.livemode = false
  f.refund.charge = "ch_other"
  expect(
    (
      await f.post("refund.updated", "evt_provider_wrong_charge", {
        ...f.refund,
        charge: "ch_deposit",
      })
    ).status
  ).toBeGreaterThanOrEqual(400)
  expect(await f.t.run(({ db }) => db.query("seatRefundObservations").collect())).toHaveLength(0)
})

it("does not let a refund claiming another payment fall through into this seat booking", async () => {
  const f = await fixture()
  await f.reserve()
  stripeFetch.mockClear()
  expect(
    (
      await f.post("refund.updated", "evt_unlinked_payment", {
        ...f.refund,
        payment_intent: "pi_unlinked",
      })
    ).status
  ).toBe(200)
  expect(await f.t.run(({ db }) => db.query("seatRefundObservations").collect())).toHaveLength(0)
  expect((await f.t.run(({ db }) => db.get(f.ids.bookingId)))?.depositPaymentStatus).toBe("paid")
  expect(stripeFetch).not.toHaveBeenCalled()
})

it("denies ordinary and organization-admin refresh attempts before any provider read", async () => {
  const f = await fixture()
  await f.reserve()
  f.refund.status = "failed"
  expect((await f.post("refund.failed", "evt_refresh_access", f.refund)).status).toBe(200)
  const review = await f.t.run(({ db }) => db.query("seatSettlementReviews").first())
  if (!review) throw new Error("Expected review")
  await f.t.run(async ({ db }) => {
    for (const externalId of ["operator", "ordinary", "org_admin"])
      await db.insert("users", { externalId, name: `Synthetic ${externalId}` })
  })
  stripeFetch.mockClear()
  const args = { viewerId: "operator", reviewId: review._id, expectedRevision: review.revision }
  for (const identity of [
    { subject: "ordinary" },
    { subject: "org_admin", orgRole: "admin", org_role: "org:admin" },
    { subject: "operator", publicMetadata: { role: "admin" } },
  ]) {
    const actor = f.t.withIdentity(identity)
    await expect(
      actor.action(api.seatRefundProvider.refreshReview, {
        ...args,
        viewerId: identity.subject === "operator" ? "other" : "operator",
      })
    ).rejects.toThrow()
  }
  await expect(f.t.action(api.seatRefundProvider.refreshReview, args)).rejects.toThrow()
  expect(stripeFetch).not.toHaveBeenCalled()
})
