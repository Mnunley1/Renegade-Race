// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import { grossUpForStripeCardFees } from "./pricing"
import schema from "./schema"

const provider = vi.hoisted(() => ({ checkout: vi.fn(), customer: vi.fn(), account: vi.fn() }))
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create: provider.checkout } }
    customers = { create: provider.customer }
    accounts = { retrieve: provider.account }
  },
}))
vi.mock("./rateLimiter", () => ({ rateLimiter: { limit: async () => ({ ok: true }) } }))
vi.mock("./r2", () => ({ r2: {} }))
const modules = (
  import.meta as unknown as { glob: (s: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic")
  vi.stubEnv("WEB_URL", "https://web.test")
  provider.account.mockResolvedValue({
    id: "acct_synthetic",
    type: "express",
    metadata: { renegadeUserId: "coach" },
    details_submitted: true,
    charges_enabled: true,
    capabilities: { transfers: "active" },
  })
  provider.customer.mockResolvedValue({ id: "cus_synthetic" })
  provider.checkout.mockResolvedValue({
    id: "cs_synthetic",
    url: "https://checkout.stripe.test/synthetic",
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
async function setup(amount = 12345) {
  const t = convexTest(schema, modules)
  const bookingId = await t.run(async ({ db }) => {
    await db.insert("users", {
      externalId: "coach",
      name: "Coach",
      stripeAccountId: "acct_synthetic",
    })
    await db.insert("users", { externalId: "renter", name: "Renter" })
    const coachProfileId = await db.insert("coachProfiles", {
      userId: "coach",
      bio: "Coach",
      specialties: [],
      hourlyRate: amount,
      location: "Track",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return db.insert("coachingBookings", {
      coachProfileId,
      coachUserId: "coach",
      renterId: "renter",
      startDate: "2030-01-01",
      endDate: "2030-01-01",
      sessionType: "hourly",
      hours: 1,
      totalDays: 1,
      rate: amount,
      totalAmount: amount,
      status: "approved",
      approvedAt: Date.now(),
      paymentStatus: "pending",
      createdAt: 1,
      updatedAt: 1,
    })
  })
  return {
    t,
    bookingId,
    renter: t.withIdentity({ subject: "renter" }),
    other: t.withIdentity({ subject: "other" }),
  }
}
describe("coaching prepayment fee quotes", () => {
  it.each([
    100, 12345, 30000,
  ])("quotes exact integer cents and charges the same gross for subtotal %i", async (amount) => {
    const s = await setup(amount),
      gross = grossUpForStripeCardFees(amount)
    expect(
      await s.renter.action(api.coachingPayments.getBookingForCheckout, { bookingId: s.bookingId })
    ).toMatchObject({
      totalAmount: amount,
      chargeAmount: gross,
      processingFee: gross - amount,
      cardFeeQuoteVersion: 1,
    })
    await s.renter.action(api.coachingPayments.createCheckoutSession, {
      bookingId: s.bookingId,
      expectedChargeAmount: gross,
    })
    const call = provider.checkout.mock.calls[0]
    if (!call) throw new Error("Missing checkout")
    const [request, options] = call
    expect(
      request.line_items.map(
        (line: { price_data: { unit_amount: number } }) => line.price_data.unit_amount
      )
    ).toEqual([amount, gross - amount])
    expect(request.payment_intent_data.metadata).toMatchObject({
      processingFee: String(gross - amount),
      chargeAmount: String(gross),
    })
    const platformFee = Number(request.payment_intent_data.metadata.platformFee)
    expect(request.payment_intent_data.application_fee_amount).toBe(platformFee + gross - amount)
    expect(gross - request.payment_intent_data.application_fee_amount).toBe(amount - platformFee)
    expect(request.payment_intent_data.transfer_data.destination).toBe("acct_synthetic")
    expect(options).toEqual({ idempotencyKey: `cs_coaching_${s.bookingId}` })
  })
  it("rejects a stale expected total before provider calls or checkout state changes", async () => {
    const s = await setup()
    await expect(
      s.renter.action(api.coachingPayments.createCheckoutSession, {
        bookingId: s.bookingId,
        expectedChargeAmount: 12345,
      })
    ).rejects.toThrow("Refresh the booking price")
    expect(provider.account).not.toHaveBeenCalled()
    expect(provider.customer).not.toHaveBeenCalled()
    expect(provider.checkout).not.toHaveBeenCalled()
    expect(await s.t.run(({ db }) => db.get(s.bookingId))).toMatchObject({
      status: "approved",
      paymentStatus: "pending",
    })
    expect(
      (await s.t.run(({ db }) => db.get(s.bookingId)))?.stripeCheckoutSessionId
    ).toBeUndefined()
  })
  it("retains old caller compatibility while enforcing renter access", async () => {
    const s = await setup()
    await expect(
      s.other.action(api.coachingPayments.getBookingForCheckout, { bookingId: s.bookingId })
    ).rejects.toThrow()
    await expect(
      s.other.action(api.coachingPayments.createCheckoutSession, {
        bookingId: s.bookingId,
        expectedChargeAmount: 12745,
      })
    ).rejects.toThrow()
    expect(provider.checkout).not.toHaveBeenCalled()
    await s.renter.action(api.coachingPayments.createCheckoutSession, { bookingId: s.bookingId })
    expect(provider.checkout).toHaveBeenCalledTimes(1)
  })
})
