"use client"

import { Button } from "@workspace/ui/components/button"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import { useRef, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"

const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)
const outcomes: Record<string, string> = {
  none: "No full-payment refund is recorded.",
  no_refund_due:
    "No refund is due under the frozen cancellation policy. This does not mean money was returned.",
  requested: "A refund was requested; money has not yet been verified as returned.",
  pending: "The refund is pending with the provider.",
  succeeded: "The provider confirmed the returned amount shown below. Bank posting times may vary.",
  refunded: "The provider confirmed the returned amount shown below. Bank posting times may vary.",
  partial: "Only the returned amount shown below has been verified.",
  failed: "The refund failed. The customer has not received the requested amount.",
  canceled: "The refund was canceled. This does not mean money was returned.",
  review: "The refund requires operator review. Do not request or make another payment.",
}

export function PaidSeatRefundStatus({ offerId }: { offerId: Id<"paidSeatOffers"> }) {
  const auth = useAccountAuth()
  if (!auth.isReady) return null
  return (
    <ErrorBoundary
      fallback={
        <p className="rounded-lg border p-4 text-sm" role="alert">
          Full-payment refund status is unavailable. A refund or payment is not confirmed here.
        </p>
      }
      key={`${auth.accountKey}:${offerId}`}
    >
      <RefundSession offerId={offerId} />
    </ErrorBoundary>
  )
}

function RefundSession({ offerId }: { offerId: Id<"paidSeatOffers"> }) {
  const data = useQuery(api.paidSeatFullRefunds.participantStatus, { offerId })
  const cancel = useMutation(api.paidSeatFullRefunds.cancelPurchase)
  const active = useAccountActivity()
  const inFlight = useRef(false)
  const [reason, setReason] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [selectedKind, setSelectedKind] = useState<"driver" | "team">("driver")
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  if (data === undefined) return <output className="text-sm">Loading refund status…</output>
  if (!data) return null
  const canCancel = !data.plan && !!data.purchaseId && (data.canCancelDriver || data.canCancelTeam)
  if (!data.plan && data.attempts.length === 0 && !canCancel) return null
  let kind = selectedKind
  if (!data.canCancelDriver) kind = "team"
  else if (!data.canCancelTeam) kind = "driver"
  const valid =
    canCancel && confirmed && !!reason.trim() && reason.length <= 2000 && !submitted && !uncertain
  async function requestCancellation() {
    if (inFlight.current || !valid || !data?.purchaseId) return
    if ((kind === "driver" && !data.canCancelDriver) || (kind === "team" && !data.canCancelTeam))
      return
    inFlight.current = true
    setBusy(true)
    setError("")
    setMessage("")
    try {
      await cancel({ purchaseId: data.purchaseId, kind, reason: reason.trim() })
      if (!active()) return
      setSubmitted(true)
      setConfirmed(false)
      setMessage(
        "Cancellation recorded. The server will show the frozen refund entitlement and verified returned money separately. No refund was issued by this request."
      )
    } catch {
      if (active()) {
        setUncertain(true)
        setConfirmed(false)
        setError(
          "Cancellation could not be confirmed. Refresh this page before trying again; a refund is not confirmed here."
        )
      }
    } finally {
      if (active()) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }
  return (
    <section
      aria-label="Full-payment seat refund"
      className="w-full min-w-0 space-y-4 rounded-xl border p-4 text-sm sm:p-5"
    >
      <h2 className="font-semibold text-lg">Seat refund</h2>
      <output>{outcomes[data.status] ?? "The refund outcome has not been established."}</output>
      <dl className="space-y-3">
        {data.plan && (
          <div className="flex min-w-0 flex-wrap justify-between gap-3">
            <dt>Policy refund entitlement</dt>
            <dd className="tabular-nums">{money(data.plan.entitlementCents)}</dd>
          </div>
        )}
        <div className="flex min-w-0 flex-wrap justify-between gap-3">
          <dt>Requested across attempts</dt>
          <dd className="tabular-nums">{money(data.requestedCents)}</dd>
        </div>
        <div className="flex min-w-0 flex-wrap justify-between gap-3 border-t pt-3 font-semibold">
          <dt>Verified returned · USD</dt>
          <dd className="tabular-nums">{money(data.settledCents)}</dd>
        </div>
      </dl>
      {data.plan && (
        <p className="break-words">
          Cancellation plan: {data.plan.kind.replaceAll("_", " ")} · {data.plan.percentage}% of the
          original full payment, including its disclosed card fee.
        </p>
      )}
      {canCancel && (
        <section aria-label="Request seat cancellation" className="min-w-0 space-y-3 border-t pt-4">
          <h3 className="font-medium">Request cancellation</h3>
          <p>
            Driver cancellation uses the original check-in: 100% at least 14 days before, 50% at
            least 7 days before, and 0% within 7 days. Team cancellation before check-in uses 100%.
            The server freezes the policy entitlement, including its share of the original card fee.
          </p>
          {data.canCancelDriver && data.canCancelTeam && (
            <div className="space-y-1">
              <Label htmlFor={`cancel-kind-${offerId}`}>Cancellation role</Label>
              <select
                className="min-h-11 w-full rounded-md border bg-background p-2"
                disabled={busy || submitted || uncertain}
                id={`cancel-kind-${offerId}`}
                onChange={(e) => setSelectedKind(e.target.value === "team" ? "team" : "driver")}
                value={selectedKind}
              >
                <option value="driver">As the driver</option>
                <option value="team">On behalf of the team</option>
              </select>
            </div>
          )}
          <p className="font-medium">
            {kind === "driver" ? "Driver cancellation" : "Team cancellation"}
          </p>
          <div className="space-y-1">
            <Label htmlFor={`cancel-reason-${offerId}`}>Reason for cancellation</Label>
            <Textarea
              disabled={busy || submitted || uncertain}
              id={`cancel-reason-${offerId}`}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
              value={reason}
            />
          </div>
          <label className="flex min-h-11 items-start gap-3 py-2">
            <input
              checked={confirmed}
              className="mt-0.5 size-4 shrink-0"
              disabled={busy || submitted || uncertain}
              onChange={(e) => setConfirmed(e.target.checked)}
              type="checkbox"
            />
            I understand this cancels this seat and records a policy refund review. It does not
            issue a refund or release any payment, inventory or payout hold.
          </label>
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={busy || !valid}
            onClick={requestCancellation}
            type="button"
          >
            {busy ? "Recording cancellation…" : "Request cancellation"}
          </Button>
          <div aria-live="polite">{message && <p>{message}</p>}</div>
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <p className="text-muted-foreground text-xs">
        A cancellation, refund request or operator settlement decision is not proof of returned
        money. Payment, capture and payout holds remain separate. Refund status never enables
        another Checkout.
      </p>
    </section>
  )
}
