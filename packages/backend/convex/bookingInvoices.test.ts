// @vitest-environment edge-runtime
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { BOOKING_INVOICE_HISTORY_LIMIT } from "./bookingInvoices"
import schema from "./schema"

vi.mock("./r2", () => ({ r2: {} }))
const provider = vi.hoisted(() => ({ retrieve: vi.fn(), customer: vi.fn() }))
vi.mock("stripe", () => ({
  default: class {
    invoices = { retrieve: provider.retrieve }
    customers = { retrieve: provider.customer }
  },
}))
const privateFields = /cus_private|phone|private/
const modules = (
  import.meta as unknown as { glob: (s: string) => Record<string, () => Promise<unknown>> }
).glob("./**/*.ts")
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic")
  vi.useFakeTimers()
  vi.stubEnv("WEB_URL", "https://web.test")
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
async function setup() {
  const t = convexTest(schema, modules)
  const reservationId = await t.run(async ({ db }) => {
    await db.insert("users", { externalId: "host", name: "Host", phone: "private" })
    await db.insert("users", { externalId: "other", name: "Other" })
    await db.insert("users", {
      externalId: "renter",
      name: "Renter",
      phone: "private",
      stripeCustomerId: "cus_private",
    })
    const trackId = await db.insert("tracks", {
      name: "Track",
      location: "Test",
      isActive: true,
    })
    const vehicleId = await db.insert("vehicles", {
      ownerId: "host",
      trackId,
      make: "BMW",
      model: "M3",
      year: 2015,
      dailyRate: 10000,
      description: "Car",
      amenities: [],
      addOns: [],
      isActive: true,
      isApproved: true,
      createdAt: 1,
      updatedAt: 1,
    })
    return db.insert("reservations", {
      vehicleId,
      ownerId: "host",
      renterId: "renter",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      totalDays: 2,
      dailyRate: 10000,
      totalAmount: 20000,
      status: "pending",
      createdAt: 1,
      updatedAt: 1,
    })
  })
  const host = t.withIdentity({ subject: "host" }),
    renter = t.withIdentity({ subject: "renter" }),
    other = t.withIdentity({ subject: "other" })
  const payload = {
    recipientId: "renter",
    title: "Additional service",
    lineItems: [{ description: " Fuel ", quantity: 1, unitAmount: 1234, amount: 1234 }],
    paymentMethods: ["stripe_card" as const],
    bookingLink: { type: "rental" as const, id: reservationId, purpose: "additional" as const },
    clientRequestKey: "attempt-0001",
  }
  const create = (overrides: Partial<typeof payload> = {}) =>
    host.mutation(api.invoices.createDraft, { ...payload, ...overrides })
  const pay = () =>
    t.run(({ db }) => db.patch(reservationId, { status: "confirmed", paymentStatus: "paid" }))
  return { t, host, renter, other, reservationId, payload, create, pay }
}
describe("booking additional invoices", () => {
  it("scopes booking discovery and context, projects public recipient only", async () => {
    const s = await setup()
    expect(await s.t.query(api.invoices.listBookingOptions, {})).toEqual([])
    expect(await s.other.query(api.invoices.listBookingOptions, {})).toEqual([])
    const options = await s.host.query(api.invoices.listBookingOptions, { search: "m3" })
    expect(options).toHaveLength(1)
    expect(options[0]).toMatchObject({
      baseAmount: 20000,
      canDraft: true,
      canSendAdditional: false,
      recipientName: "Renter",
    })
    expect(JSON.stringify(options)).not.toMatch(privateFields)
    expect(await s.host.query(api.invoices.listBookingOptions, { search: "no-match" })).toEqual([])
    await expect(
      s.other.query(api.invoices.getBookingContext, { type: "rental", id: s.reservationId })
    ).rejects.toThrow("authorized")
    expect(
      await s.renter.query(api.invoices.getBookingContext, { type: "rental", id: s.reservationId })
    ).toMatchObject({ canDraft: false })
  })
  it("permits pending drafts but cannot send until paid and confirmed", async () => {
    const s = await setup(),
      id = await s.create()
    await expect(s.host.mutation(api.invoices.send, { invoiceId: id })).rejects.toThrow("paid")
    expect(await s.t.run(({ db }) => db.query("auditLogs").collect())).toHaveLength(1)
    await s.pay()
    await s.host.mutation(api.invoices.send, { invoiceId: id })
    await s.host.mutation(api.invoices.send, { invoiceId: id })
    const sends = await s.t.run(({ db }) => db.query("auditLogs").collect())
    expect(sends.filter((x) => x.action === "send_invoice")).toHaveLength(1)
    expect(
      await s.t.run(({ db }) => db.system.query("_scheduled_functions").collect())
    ).toHaveLength(1)
  })
  it("requires provider and actual recipient and a stable key", async () => {
    const s = await setup()
    await expect(s.other.mutation(api.invoices.createDraft, s.payload)).rejects.toThrow("provider")
    await expect(
      s.host.mutation(api.invoices.createDraft, { ...s.payload, recipientId: "other" })
    ).rejects.toThrow("provider")
    await expect(
      s.host.mutation(api.invoices.createDraft, { ...s.payload, clientRequestKey: undefined })
    ).rejects.toThrow("request key")
    await expect(
      s.host.mutation(api.invoices.createDraft, {
        ...s.payload,
        bookingLink: { ...s.payload.bookingLink, id: "invalid" },
      })
    ).rejects.toThrow("not found")
  })
  it("rejects metadata bypass, linked deposits, and team senders", async () => {
    const s = await setup()
    await expect(
      s.host.mutation(api.invoices.createDraft, {
        ...s.payload,
        bookingLink: undefined,
        relatedEntity: { type: "rental", id: s.reservationId },
      })
    ).rejects.toThrow("Choose a booking")
    const vehicleId = await s.t.run(async ({ db }) => {
      const booking = await db.get(s.reservationId)
      if (!booking) throw new Error("Missing fixture")
      return booking.vehicleId
    })
    await expect(
      s.host.mutation(api.invoices.createDraft, { ...s.payload, depositVehicleId: vehicleId })
    ).rejects.toThrow("deposit")
    await expect(
      s.host.mutation(api.invoices.createDraft, {
        ...s.payload,
        relatedEntity: { type: "other", id: "bad" },
      })
    ).rejects.toThrow("connection")
  })
  it("deduplicates retries and cross-session cosmetic charge differences", async () => {
    const s = await setup(),
      id = await s.create()
    expect(await s.create()).toBe(id)
    expect(
      await s.create({
        clientRequestKey: "attempt-0002",
        lineItems: [{ description: "fuel", quantity: 1, unitAmount: 1234, amount: 1234 }],
      })
    ).toBe(id)
    await expect(s.create({ title: "Changed" })).rejects.toThrow("changed")
    await expect(
      s.create({
        clientRequestKey: "attempt-0003",
        lineItems: [{ description: "Different", quantity: 1, unitAmount: 1234, amount: 1234 }],
      })
    ).rejects.toThrow("active")
    expect(await s.t.run(({ db }) => db.query("invoices").collect())).toHaveLength(1)
  })
  it("serializes concurrent retries to one canonical invoice", async () => {
    const s = await setup()
    const ids = await Promise.all([
      s.create(),
      s.create(),
      s.create({ clientRequestKey: "attempt-concurrent" }),
    ])
    expect(new Set(ids).size).toBe(1)
    expect(await s.t.run(({ db }) => db.query("invoices").collect())).toHaveLength(1)
    expect(await s.t.run(({ db }) => db.query("invoiceDraftRequests").collect())).toHaveLength(2)
  })
  it("preserves immutable link during edits and rejects stale create retries", async () => {
    const s = await setup(),
      id = await s.create()
    const edit = {
      invoiceId: id,
      title: "Edited",
      lineItems: s.payload.lineItems,
      paymentMethods: s.payload.paymentMethods,
    }
    await s.host.mutation(api.invoices.updateDraft, edit)
    expect(await s.t.run(({ db }) => db.get(id))).toMatchObject({
      bookingLink: s.payload.bookingLink,
      relatedEntity: { type: "rental", id: s.reservationId },
    })
    await expect(s.create()).rejects.toThrow("changed")
    await expect(
      s.host.mutation(api.invoices.updateDraft, {
        ...edit,
        relatedEntity: { type: "other", id: "bad" },
      })
    ).rejects.toThrow("connection")
    await expect(
      s.host.mutation(api.invoices.updateDraft, {
        ...edit,
        bookingLink: { ...s.payload.bookingLink, id: "other" },
      })
    ).rejects.toThrow("connection")
  })
  it.each(["paid", "refunded"] as const)("does not repeat an already %s charge", async (status) => {
    const s = await setup(),
      id = await s.create()
    await s.t.run(({ db }) => db.patch(id, { status }))
    expect(await s.create({ clientRequestKey: "attempt-0002" })).toBe(id)
    const different = await s.create({
      clientRequestKey: "attempt-0003",
      lineItems: [{ description: "Tires", quantity: 1, unitAmount: 999, amount: 999 }],
    })
    expect(different).not.toBe(id)
  })
  it.each([
    "cancelled",
    "declined",
    "approved",
  ] as const)("rechecks %s booking at payment claim", async (status) => {
    const s = await setup(),
      id = await s.create()
    await s.pay()
    await s.host.mutation(api.invoices.send, { invoiceId: id })
    await s.t.run(({ db }) => db.patch(s.reservationId, { status }))
    await expect(
      s.t.mutation(internal.invoices.claimStripePayment, {
        invoiceId: id,
        method: "stripe_card",
        amountDue: 1234,
        damageDepositAmount: 0,
        platformFee: 0,
        processingFee: 0,
        senderAmount: 1234,
      })
    ).rejects.toThrow("paid and confirmed")
    expect(await s.renter.query(api.invoices.getById, { invoiceId: id })).toMatchObject({
      bookingEligibilityError: expect.any(String),
    })
  })
  it("requires review for legacy booking metadata, without silently changing history", async () => {
    const s = await setup(),
      id = await s.create()
    await s.t.run(({ db }) =>
      db.patch(id, {
        bookingLink: undefined,
        bookingKey: undefined,
        bookingChargeFingerprint: undefined,
        status: "paid",
      })
    )
    await expect(s.create({ clientRequestKey: "attempt-0002" })).rejects.toThrow("review")
    await s.pay()
    expect(
      await s.host.query(api.invoices.getBookingContext, { type: "rental", id: s.reservationId })
    ).toMatchObject({
      canSendAdditional: false,
      eligibilityReason: expect.stringContaining("review"),
    })
  })
  it("fails closed when invoice history exceeds the bounded review window", async () => {
    const s = await setup(),
      id = await s.create()
    await s.t.run(async ({ db }) => {
      const invoice = await db.get(id)
      if (!invoice) throw new Error("missing")
      const { _id, _creationTime, ...fields } = invoice
      for (let i = 0; i < BOOKING_INVOICE_HISTORY_LIMIT; i++)
        await db.insert("invoices", { ...fields, status: "cancelled" })
    })
    await expect(s.create({ clientRequestKey: "attempt-overflow" })).rejects.toThrow(
      "history needs review"
    )
    await s.pay()
    await expect(s.host.mutation(api.invoices.send, { invoiceId: id })).rejects.toThrow(
      "history needs review"
    )
  })
  it("supports coaching discovery, drafts and the same paid-only send rule", async () => {
    const s = await setup()
    const bookingId = await s.t.run(async ({ db }) => {
      const coachProfileId = await db.insert("coachProfiles", {
        userId: "host",
        bio: "Coach",
        specialties: [],
        location: "Track",
        isActive: true,
        createdAt: 1,
        updatedAt: 1,
      })
      return db.insert("coachingBookings", {
        coachProfileId,
        coachUserId: "host",
        renterId: "renter",
        startDate: "2026-12-01",
        endDate: "2026-12-01",
        sessionType: "hourly",
        totalDays: 1,
        rate: 4567,
        totalAmount: 4567,
        status: "approved",
        paymentStatus: "pending",
        createdAt: 2,
        updatedAt: 2,
      })
    })
    const id = await s.host.mutation(api.invoices.createDraft, {
      ...s.payload,
      bookingLink: { type: "coaching", id: bookingId, purpose: "additional" },
    })
    expect(
      await s.host.query(api.invoices.listBookingOptions, { search: "Coaching" })
    ).toMatchObject([{ type: "coaching", baseAmount: 4567, canSendAdditional: false }])
    await expect(s.host.mutation(api.invoices.send, { invoiceId: id })).rejects.toThrow("paid")
    await s.t.run(({ db }) => db.patch(bookingId, { status: "completed", paymentStatus: "paid" }))
    await s.host.mutation(api.invoices.send, { invoiceId: id })
  })
  it("rejects held or mismatched original rental payments and does not call providers", async () => {
    const s = await setup(),
      id = await s.create()
    await s.pay()
    await s.t.run(async ({ db }) => {
      const paymentId = await db.insert("payments", {
        reservationId: s.reservationId,
        ownerId: "host",
        renterId: "renter",
        amount: 20000,
        platformFee: 1000,
        ownerAmount: 19000,
        currency: "usd",
        status: "succeeded",
        settlementReviewStatus: "held",
        createdAt: 1,
        updatedAt: 1,
      })
      await db.patch(s.reservationId, { paymentId })
      await db.patch(id, { status: "sent" })
    })
    await expect(
      s.renter.action(api.invoices.choosePaymentMethod, {
        invoiceId: id,
        paymentMethod: "stripe_card",
      })
    ).rejects.toThrow("needs review")
    await expect(
      s.t.query(internal.invoices.assertLinkedInvoicePayable, { invoiceId: id })
    ).rejects.toThrow("needs review")
    await s.t.run(async ({ db }) => {
      const booking = await db.get(s.reservationId)
      if (!booking?.paymentId) throw new Error("missing")
      await db.patch(booking.paymentId, { settlementReviewStatus: "resolved", ownerId: "other" })
    })
    await expect(
      s.t.query(internal.invoices.assertLinkedInvoicePayable, { invoiceId: id })
    ).rejects.toThrow("needs review")
  })
  it("blocks opening collectible hosted links after cancellation but preserves historical receipts", async () => {
    const s = await setup(),
      id = await s.create()
    await s.t.run(async ({ db }) => {
      await db.patch(id, { status: "sent", stripeInvoiceId: "in_synthetic" })
      await db.patch(s.reservationId, { status: "cancelled" })
    })
    const remote = {
      id: "in_synthetic",
      status: "open",
      hosted_invoice_url: "https://invoice.stripe.test/synthetic",
      customer: "cus_private",
      metadata: { type: "custom_invoice", invoiceId: id, senderId: "host", recipientId: "renter" },
    }
    provider.retrieve.mockResolvedValue(remote)
    await expect(
      s.renter.action(api.invoices.openHostedInvoice, { invoiceId: id })
    ).rejects.toThrow("paid and confirmed")
    provider.retrieve.mockResolvedValue({ ...remote, status: "paid" })
    provider.customer.mockResolvedValue({ id: "cus_private", metadata: { userId: "renter" } })
    expect(await s.renter.action(api.invoices.openHostedInvoice, { invoiceId: id })).toBe(
      remote.hosted_invoice_url
    )
    await expect(s.other.action(api.invoices.openHostedInvoice, { invoiceId: id })).rejects.toThrow(
      "authorized"
    )
    expect(provider.retrieve).toHaveBeenCalledTimes(2)
  })
  it("retains standalone compatibility without a request key or booking", async () => {
    const s = await setup()
    const id = await s.create({ bookingLink: undefined, clientRequestKey: undefined })
    await s.host.mutation(api.invoices.send, { invoiceId: id })
    expect(await s.renter.query(api.invoices.getById, { invoiceId: id })).toMatchObject({
      total: 1234,
      bookingContext: null,
    })
  })
})
