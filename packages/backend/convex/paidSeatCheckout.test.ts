import { getFunctionName } from "convex/server"
import type Stripe from "stripe"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Doc } from "./_generated/dataModel"
import type { ActionCtx } from "./_generated/server"
import { createOrReuse, ingestSeatEvent, reconcile } from "./paidSeatCheckout"
import { attemptMetadata, evaluateCheckout } from "./paidSeatPaymentRules"

const ownership = vi.hoisted(() => ({ destination: vi.fn(), customer: vi.fn() }))
vi.mock("./stripeOwnership", () => ({
  verifiedPaymentDestination: ownership.destination,
  billingCustomerId: ownership.customer,
}))
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_unit_fake_never_sent")
  vi.stubEnv("WEB_URL", "https://staging.example.test")
  ownership.destination.mockResolvedValue({
    details_submitted: true,
    charges_enabled: true,
    capabilities: { transfers: "active" },
  })
  ownership.customer.mockResolvedValue("cus_unit84")
})
afterEach(() => vi.unstubAllEnvs())
function fixture() {
  let row = {
    _id: "attempt84",
    _creationTime: Date.now(),
    offerId: "offer84",
    offerVersionId: "version84",
    holdId: "hold84",
    teamId: "team84",
    driverId: "driver84",
    sellerId: "seller84",
    destination: "acct_unit84",
    agreementRef: "unit-only-agreement",
    agreementEvidenceVersion: "unit-evidence-v1",
    quote: {
      currency: "usd",
      priceCents: 10000,
      cardFeeCents: 330,
      totalCents: 10330,
      platformFeeCents: 500,
      sellerNetCents: 9500,
      platformFeePercentage: 5,
      cardFeeSchedule: "us-card-2.9pct-30c-gross-up-v1",
      cancellationPolicy: "seat-v1-14d100-7d50-team100-gross",
      holdHours: 48,
    },
    title: "Race seat — full payment",
    livemode: false,
    status: "creating",
    expiresAt: Math.floor((Date.now() + 3600000) / 1000) * 1000,
    holdExpiresAt: Date.now() + 7200000,
    creationRetryUntil: Date.now() + 20 * 3600000,
    observationVersion: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  } as Doc<"paidSeatPaymentAttempts">
  let valid = true
  let findRow = true
  const session: Record<string, unknown> = {
    id: "cs_test_unit84",
    status: "open",
    payment_status: "unpaid",
    mode: "payment",
    livemode: false,
    customer: "cus_unit84",
    amount_total: 10330,
    currency: "usd",
    expires_at: row.expiresAt / 1000,
    client_reference_id: row._id,
    metadata: attemptMetadata(row),
    payment_intent: null,
    url: "https://checkout.stripe.com/c/pay/unit84",
  }
  const pi: Record<string, unknown> = {
    id: "pi_unit84",
    status: "succeeded",
    livemode: false,
    amount: 10330,
    amount_received: 10330,
    currency: "usd",
    customer: "cus_unit84",
    transfer_data: { destination: "acct_unit84" },
    application_fee_amount: 830,
    capture_method: "automatic",
    metadata: attemptMetadata(row),
    latest_charge: "ch_unit84",
  }
  const charge = {
    id: "ch_unit84",
    payment_intent: pi.id,
    livemode: false,
    amount: 10330,
    amount_captured: 10330,
    amount_refunded: 0,
    currency: "usd",
    paid: true,
    captured: true,
    disputed: false,
    created: Math.floor(Date.now() / 1000),
    transfer_data: { destination: "acct_unit84" },
    application_fee_amount: 830,
    customer: "cus_unit84",
    metadata: attemptMetadata(row),
  }
  const provider = {
    checkout: {
      sessions: {
        create: vi.fn(async () => session),
        retrieve: vi.fn(async () => session),
        expire: vi.fn(() => {
          session.status = "expired"
          return session
        }),
        list: vi.fn(async () => ({ data: [session], has_more: false })),
      },
    },
    paymentIntents: { retrieve: vi.fn(async () => pi) },
    charges: { retrieve: vi.fn(async () => charge) },
  }
  const runQuery = vi.fn((fn, _a) => {
    const name = getFunctionName(fn)
    if (name.endsWith(":load")) return { ...row }
    if (name.endsWith(":checkDispatch") || name.endsWith(":assertProviderContext")) {
      if (!valid) throw new Error("Authority revoked")
      return name.endsWith(":checkDispatch") ? { ...row } : true
    }
    if (name.endsWith(":find")) return findRow ? { ...row } : null
    throw new Error(`Unexpected query ${name}`)
  })
  const runMutation = vi.fn((fn, args) => {
    const name = getFunctionName(fn)
    if (name.endsWith(":bindCustomer")) {
      row.customerId = args.customerId
      row.returnOrigin = args.returnOrigin
    } else if (name.endsWith(":dispatch")) row.dispatchedAt = Date.now()
    else if (name.endsWith(":beginObservation")) {
      row.observationVersion++
      return { attempt: { ...row }, revision: row.observationVersion }
    } else if (name.endsWith(":observe")) {
      if (row.observationVersion === args.revision) {
        row.status = evaluateCheckout(row, args.observation).status
        row.sessionId = args.observation.sessionId
      }
    } else if (name.endsWith(":markReview")) row.status = "review"
    else if (name.endsWith(":abortUndispatched")) {
      if (!row.dispatchedAt) row.status = "expired"
    } else if (!(name.endsWith(":recordWebhookEvent") || name.endsWith(":recordUnmatched")))
      throw new Error(`Unexpected mutation ${name}`)
    return
  })
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject: "driver84" }) },
    runQuery,
    runMutation,
  } as unknown as ActionCtx
  return {
    ctx,
    stripe: provider as unknown as Stripe,
    provider,
    session,
    pi,
    charge,
    runQuery,
    runMutation,
    get row() {
      return row
    },
    replace: (a: Partial<typeof row>) => {
      row = { ...row, ...a }
    },
    revoke: () => {
      valid = false
    },
    unmatched: () => {
      findRow = false
    },
  }
}
it("creates one stable card-only full-payment request with the immutable quote and recipient", async () => {
  const f = fixture()
  const result = await createOrReuse(f.ctx, f.stripe, f.row._id)
  expect(result).toMatchObject({
    status: "open",
    checkoutUrl: "https://checkout.stripe.com/c/pay/unit84",
  })
  const [params, options] = f.provider.checkout.sessions.create.mock.calls[0] as unknown as [
    Stripe.Checkout.SessionCreateParams,
    Stripe.RequestOptions,
  ]
  expect(params.payment_method_types).toEqual(["card"])
  expect(params.line_items?.map((x) => x.price_data?.unit_amount)).toEqual([10000, 330])
  expect(params.payment_intent_data).toMatchObject({
    capture_method: "automatic",
    application_fee_amount: 830,
    transfer_data: { destination: "acct_unit84" },
    metadata: attemptMetadata(f.row),
  })
  expect(options.idempotencyKey).toBe("paid-seat-full-v1:attempt84")
  expect(params.expires_at).toBe(f.row.expiresAt / 1000)
  expect(params.success_url).toBe(
    "https://staging.example.test/motorsports/offers/offer84?paymentAttempt=attempt84"
  )
})
it("reuses the canonical open session without another create request", async () => {
  const f = fixture()
  f.replace({ status: "open", sessionId: "cs_test_unit84", customerId: "cus_unit84" })
  await createOrReuse(f.ctx, f.stripe, f.row._id)
  expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled()
  expect(f.provider.checkout.sessions.retrieve).toHaveBeenCalledWith("cs_test_unit84")
})
it("retries an unknown create response with the same stable key and request parameters", async () => {
  const f = fixture()
  f.provider.checkout.sessions.create.mockRejectedValueOnce(new Error("Network failure"))
  await expect(createOrReuse(f.ctx, f.stripe, f.row._id)).rejects.toThrow("Recover this attempt")
  expect(f.row.status).toBe("creating")
  await createOrReuse(f.ctx, f.stripe, f.row._id)
  expect(f.provider.checkout.sessions.create.mock.calls[0]).toEqual(
    f.provider.checkout.sessions.create.mock.calls[1]
  )
})
it("retains the attempt if persisting a provider response fails", async () => {
  const f = fixture()
  const original = f.runMutation.getMockImplementation()!
  f.runMutation.mockImplementation((fn, args) => {
    if (getFunctionName(fn).endsWith(":observe")) throw new Error("Database unavailable")
    return original(fn, args)
  })
  await expect(createOrReuse(f.ctx, f.stripe, f.row._id)).rejects.toThrow("Recover this attempt")
  expect(f.row.status).toBe("creating")
  expect(f.row.dispatchedAt).toBeDefined()
})
it("refuses provider mutation before authorization and ownership are verified", async () => {
  const f = fixture()
  ownership.destination.mockRejectedValueOnce(new Error("Held destination"))
  await expect(createOrReuse(f.ctx, f.stripe, f.row._id)).rejects.toThrow()
  expect(ownership.customer).not.toHaveBeenCalled()
  expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled()
})
it("cannot create with a key from a different provider mode", async () => {
  const f = fixture()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_unit_fake_never_sent")
  await expect(createOrReuse(f.ctx, f.stripe, f.row._id)).rejects.toThrow("mode mismatch")
  expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled()
})
it("expires a strictly bound unpaid session after authority revocation and returns no payment link", async () => {
  const f = fixture()
  f.replace({ status: "open", sessionId: "cs_test_unit84", customerId: "cus_unit84" })
  f.revoke()
  const result = await createOrReuse(f.ctx, f.stripe, f.row._id)
  expect(f.provider.checkout.sessions.expire).toHaveBeenCalledWith("cs_test_unit84")
  expect(result).not.toHaveProperty("checkoutUrl")
  expect(f.row.status).toBe("expired")
})
it("never expires an unrelated session whose authoritative binding mismatches", async () => {
  const f = fixture()
  f.replace({ status: "open", sessionId: "cs_test_unit84", customerId: "cus_unit84" })
  f.session.customer = "cus_other"
  f.revoke()
  await reconcile(f.ctx, f.stripe, f.row)
  expect(f.provider.checkout.sessions.expire).not.toHaveBeenCalled()
  expect(f.row.status).toBe("review")
})
it("keeps a processing intent unresolved even when Checkout expired", async () => {
  const f = fixture()
  f.replace({ status: "open", sessionId: "cs_test_unit84", customerId: "cus_unit84" })
  f.session.payment_intent = "pi_unit84"
  f.session.status = "expired"
  f.pi.status = "processing"
  f.pi.amount_received = 0
  f.pi.latest_charge = null
  await reconcile(f.ctx, f.stripe, f.row)
  expect(f.row.status).toBe("processing")
  expect(f.provider.checkout.sessions.expire).not.toHaveBeenCalled()
})
it("records a canonically paid unmatched completed session even without a PI callback", async () => {
  const f = fixture()
  f.unmatched()
  f.session.payment_intent = "pi_unit84"
  f.session.status = "complete"
  f.session.payment_status = "paid"
  await ingestSeatEvent(
    f.ctx,
    { eventId: "evt_sessionOnly84", objectId: "cs_test_unit84", kind: "session" },
    f.stripe
  )
  const writes = f.runMutation.mock.calls.map(([fn, args]) => ({ name: getFunctionName(fn), args }))
  expect(writes).toContainEqual({
    name: "paidSeatPayments:recordUnmatched",
    args: {
      paymentIntentId: "pi_unit84",
      eventId: "evt_sessionOnly84",
      amountCents: 10330,
      currency: "usd",
    },
  })
  expect(writes.at(-1)?.name).toBe("webhookIdempotency:recordWebhookEvent")
})
it("does not record a webhook as processed after a transient canonical provider failure", async () => {
  const f = fixture()
  f.provider.checkout.sessions.retrieve.mockRejectedValueOnce(
    new Error("Temporary provider failure")
  )
  await expect(
    ingestSeatEvent(
      f.ctx,
      { eventId: "evt_retry84", objectId: "cs_test_unit84", kind: "session" },
      f.stripe
    )
  ).rejects.toThrow()
  expect(f.runMutation).not.toHaveBeenCalled()
})

it.each([
  "intent",
  "session",
] as const)("preserves a separate paid %s with copied attempt metadata instead of acknowledging the old payment", async (kind) => {
  const f = fixture()
  f.replace({
    status: "paid",
    sessionId: "cs_test_old84",
    intentId: "pi_old84",
    customerId: "cus_unit84",
  })
  f.session.payment_intent = "pi_unit84"
  f.session.status = "complete"
  f.session.payment_status = "paid"
  const oldSession = { ...f.session, id: "cs_test_old84", payment_intent: "pi_old84" }
  f.provider.checkout.sessions.retrieve.mockImplementation(async (...args: unknown[]) =>
    args[0] === "cs_test_old84" ? oldSession : f.session
  )
  await ingestSeatEvent(
    f.ctx,
    {
      eventId: `evt_copied_${kind}`,
      objectId: kind === "intent" ? "pi_unit84" : "cs_test_unit84",
      kind,
    },
    f.stripe
  )
  const writes = f.runMutation.mock.calls.map(([fn, args]) => ({ name: getFunctionName(fn), args }))
  expect(writes).toContainEqual({
    name: "paidSeatPayments:recordUnmatched",
    args: {
      paymentIntentId: "pi_unit84",
      eventId: `evt_copied_${kind}`,
      amountCents: 10330,
      currency: "usd",
    },
  })
  expect(f.row.status).toBe("review")
  expect(writes.some((w) => w.name === "paidSeatPayments:observe")).toBe(false)
  expect(writes.at(-1)?.name).toBe("webhookIdempotency:recordWebhookEvent")
  expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled()
})
