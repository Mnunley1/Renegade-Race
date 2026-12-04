"use client"

import { Button } from "@workspace/ui/components/button"
import { useAction, useQuery } from "convex/react"
import { useEffect, useRef, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"

type Props = { offerId: Id<"paidSeatOffers">; expectedRevision: number }
type CheckoutLink = { url: string; expiresAt: number; attemptId: string }
const STRIPE_CHECKOUT_URL = /^https:\/\/checkout\.stripe\.com\//
const payableStates = new Set(["ready", "open", "expired"])
function requestAllowed(
  mode: "start" | "recover",
  data: { status: string; canStart: boolean; canRecover: boolean; attemptId: string | null }
) {
  if (mode === "recover") return Boolean(data.canRecover && data.attemptId)
  return data.canStart && payableStates.has(data.status)
}
const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)

function checkoutLink(value: string, expiresAt: number | null | undefined) {
  if (!(expiresAt && Number.isFinite(expiresAt)) || expiresAt <= Date.now()) return null
  if (!STRIPE_CHECKOUT_URL.test(value)) return null
  try {
    const url = new URL(value)
    if (
      url.protocol !== "https:" ||
      url.hostname !== "checkout.stripe.com" ||
      url.port ||
      url.username ||
      url.password
    )
      return null
    return { url: url.href, expiresAt }
  } catch {
    return null
  }
}

/** A server status is authoritative. A return URL or action completion never establishes payment. */
export function PaidSeatCheckout(props: Props) {
  const auth = useAccountAuth()
  const [retry, setRetry] = useState(0)
  if (!auth.isReady) {
    return (
      <section aria-label="Seat payment" className="min-w-0 rounded-xl border p-4 sm:p-5">
        <p className="text-muted-foreground text-sm">
          {auth.isLoading
            ? "Connecting to seat payment status…"
            : "Sign in with the driver account to review seat payment status."}
        </p>
      </section>
    )
  }
  return (
    <ErrorBoundary
      fallback={
        <section
          aria-label="Seat payment"
          className="min-w-0 space-y-3 rounded-xl border p-4 sm:p-5"
        >
          <p role="alert">Seat payment status is unavailable. No payment is confirmed here.</p>
          <Button onClick={() => setRetry((value) => value + 1)} variant="outline">
            Try payment status again
          </Button>
        </section>
      }
      key={`${auth.accountKey}:${props.offerId}:${props.expectedRevision}:${retry}`}
    >
      <CheckoutSession {...props} />
    </ErrorBoundary>
  )
}

function CheckoutSession({ offerId, expectedRevision }: Props) {
  const data = useQuery(api.paidSeatPayments.status, { offerId })
  const start = useAction(api.paidSeatCheckout.start)
  const recover = useAction(api.paidSeatCheckout.recover)
  const active = useAccountActivity()
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [link, setLink] = useState<CheckoutLink | null>(null)

  useEffect(() => {
    if (!link) return
    const timer = window.setTimeout(
      () => {
        setLink(null)
        setNotice("The Checkout link has expired. Check payment status before trying again.")
      },
      Math.max(0, link.expiresAt - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [link])

  const run = async (mode: "start" | "recover") => {
    if (!data || inFlight.current || !requestAllowed(mode, data)) return
    inFlight.current = true
    setBusy(true)
    setError("")
    setNotice("")
    setLink(null)
    try {
      const result =
        mode === "start"
          ? await start({ offerId, expectedRevision })
          : await recover({ offerId, attemptId: data.attemptId as Id<"paidSeatPaymentAttempts"> })
      if (!active()) return
      if (result.checkoutUrl) {
        const validated = checkoutLink(result.checkoutUrl, result.expiresAt ?? data.expiresAt)
        if (!validated) {
          setError(
            "A valid Checkout link is unavailable. Check payment status before trying again."
          )
          return
        }
        setLink({ ...validated, attemptId: result.attemptId })
      } else {
        setNotice("Payment status checked. The current server status is shown below.")
      }
    } catch {
      if (active())
        setError(
          "Unable to check or open Checkout. Check payment status before trying again; do not create another payment elsewhere."
        )
    } finally {
      if (active()) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }

  if (data === undefined)
    return <output className="text-muted-foreground text-sm">Loading seat payment status…</output>

  const canStart = data.canStart && payableStates.has(data.status)
  let startLabel =
    data.status === "open" ? "Resume secure Checkout" : "Continue to full-payment Checkout"
  if (busy) startLabel = "Checking Checkout…"
  const visibleLink =
    link &&
    data.canStart &&
    link.expiresAt > Date.now() &&
    link.attemptId === data.attemptId &&
    (data.status === "ready" || data.status === "open")
      ? link
      : null
  return (
    <section
      aria-label="Seat payment"
      className="w-full min-w-0 space-y-4 rounded-xl border p-4 sm:p-5"
    >
      <h2 className="font-semibold text-lg">Seat payment</h2>
      {data.quote && (
        <dl className="space-y-2 text-sm">
          <div className="flex min-w-0 flex-wrap justify-between gap-x-4">
            <dt>Seat price</dt>
            <dd className="tabular-nums">{money(data.quote.priceCents)}</dd>
          </div>
          <div className="flex min-w-0 flex-wrap justify-between gap-x-4">
            <dt>Card processing fee</dt>
            <dd className="tabular-nums">{money(data.quote.cardFeeCents)}</dd>
          </div>
          <div className="flex min-w-0 flex-wrap justify-between gap-x-4 border-t pt-2 font-semibold">
            <dt>Full total · USD</dt>
            <dd className="tabular-nums">{money(data.quote.totalCents)}</dd>
          </div>
        </dl>
      )}
      {data.quote && (
        <p className="text-muted-foreground text-xs">
          US card schedule: grossed-up 2.9% + $0.30. International card surcharges are not included.
        </p>
      )}
      <div aria-live="polite" className="space-y-2 text-sm">
        {data.status === "paid" && <p className="font-medium">Payment confirmed by the server</p>}
        <p className="break-words">{data.message}</p>
        {notice && <p>{notice}</p>}
      </div>
      <p className="text-muted-foreground text-xs">
        Returning from Checkout does not confirm payment or reserve a seat. We verify the payment
        and booking on the server.
      </p>
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {visibleLink && (
          <Button asChild className="min-h-11 w-full sm:w-auto">
            <a href={visibleLink.url}>Continue to secure Checkout</a>
          </Button>
        )}
        {canStart && !visibleLink && (
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={busy}
            onClick={() => run("start")}
          >
            {startLabel}
          </Button>
        )}
        {data.canRecover && data.attemptId && (
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={busy}
            onClick={() => run("recover")}
            variant="outline"
          >
            {busy ? "Checking payment…" : "Check payment status"}
          </Button>
        )}
        {!(canStart || visibleLink) && data.status !== "paid" && (
          <Button className="min-h-11 w-full sm:w-auto" disabled variant="outline">
            Checkout unavailable
          </Button>
        )}
      </div>
    </section>
  )
}
