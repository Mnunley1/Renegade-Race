import type { Infer } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import type { seatCheckoutObservation } from "./paidSeatPaymentValidators"

const CHECKOUT_ORIGIN_RE = /^https:\/\/checkout\.stripe\.com\//
const SESSION_ID_RE = /^cs_(test_|live_)?[A-Za-z0-9]+$/
const INTENT_ID_RE = /^pi_[A-Za-z0-9]+$/
const CHARGE_ID_RE = /^ch_[A-Za-z0-9]+$/

export type CheckoutObservation = Infer<typeof seatCheckoutObservation>
export const PAID_SEAT_KIND = "paid_seat_v1"
export const MIN_CHECKOUT_WINDOW_MS = 31 * 60 * 1000
export const CREATE_RETRY_WINDOW_MS = 20 * 60 * 60 * 1000
export function checkoutExpiry(holdExpiresAt: number, now = Date.now()) {
  const expiresAt = Math.floor(Math.min(holdExpiresAt, now + 23 * 60 * 60 * 1000) / 1000) * 1000
  if (expiresAt - now < MIN_CHECKOUT_WINDOW_MS)
    throw new Error("Not enough time remains for Checkout. Request a fresh approved offer.")
  return expiresAt
}
export function attemptMetadata(a: Doc<"paidSeatPaymentAttempts">) {
  return {
    bookingType: PAID_SEAT_KIND,
    phase: "full",
    paymentAttemptId: a._id,
    offerId: a.offerId,
    offerVersionId: a.offerVersionId,
    holdId: a.holdId,
    driverId: a.driverId,
    sellerId: a.sellerId,
    agreementRef: a.agreementRef,
  }
}
export function isFullSeatMetadata(metadata?: Record<string, string> | null) {
  return metadata?.bookingType === PAID_SEAT_KIND
}
export function stripeCheckoutUrl(value: string | null | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    return CHECKOUT_ORIGIN_RE.test(value) &&
      url.protocol === "https:" &&
      url.hostname === "checkout.stripe.com" &&
      !url.username &&
      !url.password &&
      !url.port
      ? url.href
      : null
  } catch {
    return null
  }
}
/** Canonical provider evidence, never redirect parameters or event arrival order. */
export function checkoutBindingMatches(a: Doc<"paidSeatPaymentAttempts">, o: CheckoutObservation) {
  const expected = attemptMetadata(a)
  const boundMetadata = (m: Record<string, string>) =>
    Object.entries(expected).every(([key, value]) => m[key] === value)
  if (
    !boundMetadata(o.metadata) ||
    o.clientReferenceId !== a._id ||
    (a.sessionId && o.sessionId !== a.sessionId) ||
    !SESSION_ID_RE.test(o.sessionId) ||
    o.sessionMode !== "payment" ||
    o.livemode !== a.livemode ||
    o.customerId !== a.customerId ||
    o.amountCents !== a.quote.totalCents ||
    o.currency !== "usd" ||
    o.expiresAt !== a.expiresAt
  )
    return false
  const pi = o.intent
  if (
    pi &&
    (!boundMetadata(pi.metadata) ||
      (a.intentId && a.intentId !== pi.id) ||
      !INTENT_ID_RE.test(pi.id) ||
      pi.livemode !== a.livemode ||
      pi.amountCents !== a.quote.totalCents ||
      pi.currency !== "usd" ||
      pi.customerId !== a.customerId ||
      pi.destination !== a.destination ||
      pi.applicationFeeCents !== a.quote.platformFeeCents + a.quote.cardFeeCents ||
      pi.captureMethod !== "automatic")
  )
    return false
  return true
}
export function evaluateCheckout(a: Doc<"paidSeatPaymentAttempts">, o: CheckoutObservation) {
  if (!checkoutBindingMatches(a, o))
    return { status: "review" as const, reason: "Checkout/payment binding mismatch" }
  const pi = o.intent
  if (pi?.status === "succeeded") {
    const c = pi.charge
    if (
      o.sessionStatus !== "complete" ||
      o.paymentStatus !== "paid" ||
      pi.receivedCents !== a.quote.totalCents ||
      !c ||
      !CHARGE_ID_RE.test(c.id) ||
      c.intentId !== pi.id ||
      c.livemode !== a.livemode ||
      c.amountCents !== a.quote.totalCents ||
      c.destination !== a.destination ||
      c.applicationFeeCents !== a.quote.platformFeeCents + a.quote.cardFeeCents ||
      c.customerId !== a.customerId ||
      !Object.entries(attemptMetadata(a)).every(([key, value]) => c.metadata[key] === value) ||
      c.capturedCents !== a.quote.totalCents ||
      c.currency !== "usd" ||
      !c.paid ||
      !c.captured ||
      c.disputed ||
      c.refundedCents !== 0 ||
      !Number.isSafeInteger(c.chargeCreatedAt) ||
      c.chargeCreatedAt < a.createdAt - 1000 ||
      c.chargeCreatedAt >= a.holdExpiresAt ||
      c.chargeCreatedAt > Date.now()
    )
      return {
        status: "review" as const,
        reason: "Capture is late, incomplete, disputed or inconsistent",
      }
    return { status: "paid" as const, reason: "Verified full capture" }
  }
  if (pi && (pi.receivedCents !== 0 || pi.charge?.captured))
    return { status: "review" as const, reason: "Unresolved captured payment" }
  if (pi?.status === "processing")
    return {
      status: "processing" as const,
      reason: "Provider processing; no replacement permitted",
    }
  if (
    o.sessionStatus === "expired" &&
    o.paymentStatus === "unpaid" &&
    (!pi || pi.status === "canceled")
  )
    return {
      status: "expired" as const,
      reason: "Provider proves session expired and no payable intent remains",
    }
  if (
    o.sessionStatus === "open" &&
    o.paymentStatus === "unpaid" &&
    (!pi ||
      ["requires_payment_method", "requires_action", "requires_confirmation"].includes(pi.status))
  )
    return { status: "open" as const, reason: "Reuse the existing Checkout session" }
  return {
    status: "review" as const,
    reason: "Provider outcome is not safe for payment replacement",
  }
}
