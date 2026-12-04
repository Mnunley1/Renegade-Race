import Stripe from "stripe"
import { v } from "convex/values"
import { action, internalAction, type ActionCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { getWebUrl } from "./helpers"
import { billingCustomerId, verifiedPaymentDestination } from "./stripeOwnership"
import {
  attemptMetadata,
  checkoutBindingMatches,
  isFullSeatMetadata,
  stripeCheckoutUrl,
  type CheckoutObservation,
} from "./paidSeatPaymentRules"

const STRIPE_KEY_RE = /^sk_(test|live)_/

type Attempt = Doc<"paidSeatPaymentAttempts">
function stripeMode() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!(key && STRIPE_KEY_RE.test(key))) throw new Error("Seat payment provider is unavailable")
  return key.startsWith("sk_live_")
}
function stripeClient() {
  stripeMode()
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2025-08-27.basil" })
}
const objectId = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? "")
async function readSession(
  stripe: Stripe,
  sessionId: string
): Promise<{ observation: CheckoutObservation; url: string | null }> {
  const s = await stripe.checkout.sessions.retrieve(sessionId)
  const pi = s.payment_intent
    ? await stripe.paymentIntents.retrieve(objectId(s.payment_intent))
    : null
  const c = pi?.latest_charge ? await stripe.charges.retrieve(objectId(pi.latest_charge)) : null
  return {
    url: stripeCheckoutUrl(s.url),
    observation: {
      sessionId: s.id,
      sessionStatus: s.status ?? "",
      paymentStatus: s.payment_status,
      sessionMode: s.mode,
      livemode: s.livemode,
      customerId: objectId(s.customer),
      amountCents: s.amount_total ?? -1,
      currency: s.currency ?? "",
      expiresAt: s.expires_at * 1000,
      clientReferenceId: s.client_reference_id ?? "",
      metadata: s.metadata ?? {},
      ...(pi
        ? {
            intent: {
              id: pi.id,
              status: pi.status,
              livemode: pi.livemode,
              amountCents: pi.amount,
              receivedCents: pi.amount_received,
              currency: pi.currency,
              customerId: objectId(pi.customer),
              destination: objectId(pi.transfer_data?.destination),
              applicationFeeCents: pi.application_fee_amount ?? -1,
              captureMethod: pi.capture_method,
              metadata: pi.metadata ?? {},
              ...(c
                ? {
                    charge: {
                      id: c.id,
                      intentId: objectId(c.payment_intent),
                      livemode: c.livemode,
                      amountCents: c.amount,
                      capturedCents: c.amount_captured,
                      refundedCents: c.amount_refunded,
                      currency: c.currency,
                      paid: c.paid,
                      captured: c.captured,
                      disputed: c.disputed,
                      chargeCreatedAt: c.created * 1000,
                      destination: objectId(c.transfer_data?.destination),
                      applicationFeeCents: c.application_fee_amount ?? -1,
                      customerId: objectId(c.customer),
                      metadata: c.metadata ?? {},
                    },
                  }
                : {}),
            },
          }
        : {}),
    },
  }
}
async function destination(ctx: ActionCtx, stripe: Stripe, a: Attempt) {
  const account = await verifiedPaymentDestination(ctx, stripe, a.destination, a.sellerId)
  if (
    !(
      account.details_submitted &&
      account.charges_enabled &&
      account.capabilities?.transfers === "active"
    )
  )
    throw new Error("Seller destination is not ready for payments")
  await ctx.runQuery(internal.paidSeatPayments.assertProviderContext, { attemptId: a._id })
}
async function result(ctx: ActionCtx, stripe: Stripe, a: Attempt, url?: string | null) {
  const row = await ctx.runQuery(internal.paidSeatPayments.load, { attemptId: a._id })
  if (!row) throw new Error("Payment attempt unavailable")
  if (row.status === "open" && url && Date.now() < row.expiresAt) {
    // Do not return a payable link after ownership/authority changes in-flight.
    try {
      await destination(ctx, stripe, row)
      await ctx.runQuery(internal.paidSeatPayments.checkDispatch, { attemptId: row._id })
      return { attemptId: row._id, status: row.status, checkoutUrl: url, expiresAt: row.expiresAt }
    } catch {
      // Reconciliation will expire a bound unpaid session when its context is invalid.
      await reconcile(ctx, stripe, row)
    }
  }
  const current = await ctx.runQuery(internal.paidSeatPayments.load, { attemptId: a._id })
  return { attemptId: a._id, status: current?.status ?? "review", expiresAt: a.expiresAt }
}
export async function reconcile(ctx: ActionCtx, stripe: Stripe, a: Attempt) {
  if (!a.sessionId) return null
  const { revision } = await ctx.runMutation(internal.paidSeatPayments.beginObservation, {
    attemptId: a._id,
  })
  let data = await readSession(stripe, a.sessionId)
  if (data.observation.livemode !== stripeMode())
    throw new Error("Provider deployment mode mismatch")
  let eligible = true
  try {
    await destination(ctx, stripe, a)
  } catch {
    eligible = false
  }
  const o = data.observation
  if (
    checkoutBindingMatches(a, o) &&
    o.sessionStatus === "open" &&
    o.paymentStatus === "unpaid" &&
    o.intent?.status !== "processing" &&
    (!eligible || Date.now() >= a.expiresAt || o.intent?.status === "canceled")
  ) {
    await stripe.checkout.sessions.expire(o.sessionId)
    // Expiring Checkout, not blindly canceling its managed PaymentIntent, is Stripe's API contract.
    data = await readSession(stripe, o.sessionId)
  }
  await ctx.runMutation(internal.paidSeatPayments.observe, {
    attemptId: a._id,
    revision,
    observation: data.observation,
    providerEligible: eligible,
  })
  return data.url
}
export async function createOrReuse(
  ctx: ActionCtx,
  stripe: Stripe,
  id: Id<"paidSeatPaymentAttempts">
) {
  let a = await ctx.runQuery(internal.paidSeatPayments.load, { attemptId: id })
  if (!a) throw new Error("Payment attempt unavailable")
  if (a.livemode !== stripeMode()) throw new Error("Payment attempt provider mode mismatch")
  if (a.sessionId) return result(ctx, stripe, a, await reconcile(ctx, stripe, a))
  if (a.status !== "creating") return result(ctx, stripe, a)
  try {
    a = await ctx.runQuery(internal.paidSeatPayments.checkDispatch, { attemptId: id })
    await destination(ctx, stripe, a)
    const identity = await ctx.auth.getUserIdentity()
    if (!identity || identity.subject !== a.driverId)
      throw new Error("Driver authentication required")
    const webUrl = new URL(a.returnOrigin ?? getWebUrl())
    if (webUrl.protocol !== "https:" || webUrl.username || webUrl.password)
      throw new Error("Invalid checkout return origin")
    const customerId = await billingCustomerId(ctx, stripe, identity)
    await ctx.runMutation(internal.paidSeatPayments.bindCustomer, {
      attemptId: id,
      customerId,
      returnOrigin: webUrl.origin,
    })
    a = await ctx.runQuery(internal.paidSeatPayments.checkDispatch, { attemptId: id })
    if (!a.returnOrigin) throw new Error("Durable checkout return origin required")
    const returnUrl = new URL(`/motorsports/offers/${a.offerId}`, a.returnOrigin)
    returnUrl.searchParams.set("paymentAttempt", a._id)
    const metadata = attemptMetadata(a)
    await destination(ctx, stripe, a)
    await ctx.runMutation(internal.paidSeatPayments.dispatch, { attemptId: id })
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        customer: customerId,
        client_reference_id: a._id,
        metadata,
        expires_at: a.expiresAt / 1000,
        success_url: returnUrl.href,
        cancel_url: returnUrl.href,
        line_items: [
          {
            price_data: {
              currency: "usd",
              unit_amount: a.quote.priceCents,
              product_data: { name: a.title },
            },
            quantity: 1,
          },
          {
            price_data: {
              currency: "usd",
              unit_amount: a.quote.cardFeeCents,
              product_data: { name: "Card processing fee — US 2.9% + $0.30 gross-up" },
            },
            quantity: 1,
          },
        ],
        payment_intent_data: {
          metadata,
          capture_method: "automatic",
          application_fee_amount: a.quote.platformFeeCents + a.quote.cardFeeCents,
          transfer_data: { destination: a.destination },
        },
      },
      { idempotencyKey: `paid-seat-full-v1:${a._id}` }
    )
    const { revision } = await ctx.runMutation(internal.paidSeatPayments.beginObservation, {
      attemptId: a._id,
    })
    const data = await readSession(stripe, session.id)
    let providerEligible = true
    try {
      await destination(ctx, stripe, a)
    } catch {
      providerEligible = false
    }
    await ctx.runMutation(internal.paidSeatPayments.observe, {
      attemptId: a._id,
      revision,
      observation: data.observation,
      providerEligible,
    })
    return result(ctx, stripe, a, data.url)
  } catch {
    await ctx.runMutation(internal.paidSeatPayments.abortUndispatched, { attemptId: id })
    throw new Error(
      "Checkout could not be confirmed. Recover this attempt before trying another payment."
    )
  }
}
export const start = action({
  args: { offerId: v.id("paidSeatOffers"), expectedRevision: v.number() },
  handler: async (
    ctx,
    a
  ): Promise<{
    attemptId: Id<"paidSeatPaymentAttempts">
    status: string
    checkoutUrl?: string
    expiresAt?: number
  }> => {
    if (!(await ctx.auth.getUserIdentity())) throw new Error("Not authenticated")
    const id = await ctx.runMutation(internal.paidSeatPayments.prepare, {
      ...a,
      livemode: stripeMode(),
    })
    const stripe = stripeClient()
    const old = await ctx.runQuery(internal.paidSeatPayments.load, { attemptId: id })
    if (!old) throw new Error("Attempt unavailable")
    if (old.sessionId) {
      const url = await reconcile(ctx, stripe, old)
      const updated = await ctx.runQuery(internal.paidSeatPayments.load, { attemptId: id })
      if (updated?.status !== "expired") return result(ctx, stripe, old, url)
      const next = await ctx.runMutation(internal.paidSeatPayments.prepare, {
        ...a,
        livemode: stripeMode(),
      })
      return createOrReuse(ctx, stripe, next)
    }
    return createOrReuse(ctx, stripe, id)
  },
})
export const recover = action({
  args: { offerId: v.id("paidSeatOffers"), attemptId: v.id("paidSeatPaymentAttempts") },
  handler: async (
    ctx,
    a
  ): Promise<{
    attemptId: Id<"paidSeatPaymentAttempts">
    status: string
    checkoutUrl?: string
    expiresAt?: number
  }> => {
    const row = await ctx.runQuery(internal.paidSeatPayments.forDriver, a)
    return createOrReuse(ctx, stripeClient(), row._id)
  },
})
export async function ingestSeatEvent(
  ctx: ActionCtx,
  a: { eventId: string; objectId: string; kind: "session" | "intent" },
  stripe: Stripe = stripeClient()
) {
  const object =
    a.kind === "session"
      ? await stripe.checkout.sessions.retrieve(a.objectId)
      : await stripe.paymentIntents.retrieve(a.objectId)
  if (object.livemode !== stripeMode()) throw new Error("Provider deployment mode mismatch")
  const row = await ctx.runQuery(internal.paidSeatPayments.find, {
    ...(a.kind === "session" ? { sessionId: object.id } : { intentId: object.id }),
    metadataAttemptId: object.metadata?.paymentAttemptId,
  })
  const intentId =
    a.kind === "intent" ? object.id : objectId((object as Stripe.Checkout.Session).payment_intent)
  const pi = intentId
    ? a.kind === "intent"
      ? (object as Stripe.PaymentIntent)
      : await stripe.paymentIntents.retrieve(intentId)
    : null
  if (pi && pi.livemode !== stripeMode()) throw new Error("Provider deployment mode mismatch")
  const preserveUnmatched = async () => {
    if (pi?.status === "succeeded" && pi.amount_received > 0)
      await ctx.runMutation(internal.paidSeatPayments.recordUnmatched, {
        paymentIntentId: pi.id,
        eventId: a.eventId,
        amountCents: pi.amount_received,
        currency: pi.currency,
      })
  }
  if (row) {
    const boundSession = row.sessionId
      ? await stripe.checkout.sessions.retrieve(row.sessionId)
      : null
    if (boundSession && boundSession.livemode !== stripeMode())
      throw new Error("Provider deployment mode mismatch")
    const boundIntentId = boundSession ? objectId(boundSession.payment_intent) : ""
    const conflicting =
      (a.kind === "session" && !!row.sessionId && row.sessionId !== object.id) ||
      (!!intentId && !!row.intentId && row.intentId !== intentId) ||
      (!!intentId && !!boundIntentId && boundIntentId !== intentId)
    if (conflicting) {
      // Copied metadata cannot redirect a distinct capture into reconciliation of
      // an older, legitimate session. Preserve the new money and freeze the link.
      await preserveUnmatched()
      await ctx.runMutation(internal.paidSeatPayments.markReview, {
        attemptId: row._id,
        reason:
          "A distinct provider payment/session references this attempt; operator review required",
      })
    } else {
      let sessionId = row.sessionId
      if (!sessionId && a.kind === "session") sessionId = object.id
      if (!sessionId && a.kind === "intent") {
        const sessions = await stripe.checkout.sessions.list({
          payment_intent: object.id,
          limit: 2,
        })
        if (sessions.has_more || sessions.data.length !== 1)
          throw new Error("Unique Checkout session required")
        sessionId = sessions.data[0]!.id
      }
      if (!sessionId) throw new Error("Checkout session missing")
      await reconcile(ctx, stripe, { ...row, sessionId })
    }
  } else if (isFullSeatMetadata(object.metadata)) {
    await preserveUnmatched()
  }
  await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
    eventId: a.eventId,
    source: "stripe",
    eventType: `paid_seat_v1.${a.kind}`,
  })
}
export const ingest = internalAction({
  args: {
    eventId: v.string(),
    objectId: v.string(),
    kind: v.union(v.literal("session"), v.literal("intent")),
  },
  handler: (ctx, a) => ingestSeatEvent(ctx, a),
})
/** Bounded recovery, including browser-close and missed callback cases. Never creates Checkout. */
export const sweep = internalAction({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.runQuery(internal.paidSeatPayments.unresolved, {})
    if (!rows.length) return
    const stripe = stripeClient()
    for (const a of rows) {
      try {
        if (a.sessionId) await reconcile(ctx, stripe, a)
        else if (!a.dispatchedAt)
          await ctx.runMutation(internal.paidSeatPayments.abortUndispatched, { attemptId: a._id })
        else if (Date.now() >= a.creationRetryUntil)
          await ctx.runMutation(internal.paidSeatPayments.markReview, {
            attemptId: a._id,
            expectedStatus: "creating",
            expectedObservationVersion: a.observationVersion,
            reason:
              "Checkout creation outcome remains unknown beyond its safe idempotency retry window",
          })
      } catch {
        /* Keep the durable attempt/operation; a later sweep or explicit recovery retries. */
      }
    }
  },
})
