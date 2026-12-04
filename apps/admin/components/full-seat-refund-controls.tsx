"use client"

import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { useAction, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { fullRefundEvidenceReady } from "./full-seat-refund-summary"
import { seatRefundAmount } from "./seat-refund-outcome"

type Review = FunctionReturnType<typeof api.paidSeatFullRefunds.listReviews>[number]

export function FullSeatRefundControls({ review, viewerId }: { review: Review; viewerId: string }) {
  const refresh = useAction(api.paidSeatFullRefundProvider.refreshReview)
  const request = useAction(api.paidSeatFullRefundProvider.requestRefund)
  const resolve = useMutation(api.paidSeatFullRefunds.resolveReview)
  const [now, setNow] = useState(Date.now)
  const [evidenceRef, setEvidenceRef] = useState("")
  const [notes, setNotes] = useState("")
  const [refundConfirmed, setRefundConfirmed] = useState(false)
  const [dispositionConfirmed, setDispositionConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [requestUncertain, setRequestUncertain] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const active = useRef(true)
  const inFlight = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const pending = review.refunds.some((r) => ["requested", "pending", "review"].includes(r.status))
  const failed = review.refunds.some((r) => ["failed", "canceled"].includes(r.status))
  const settled = review.refunds.reduce((sum, r) => sum + r.settledAmountCents, 0)
  const remainingEntitlement = Math.max(0, review.plan.entitlementCents - settled)
  const currentSnapshot =
    review.plan.syncVersion === review.plan.observationVersion &&
    review.evidenceVersion === review.plan.observationVersion
  const fresh = currentSnapshot && fullRefundEvidenceReady(review.evidence, now)
  const canRequest =
    fresh &&
    !requestUncertain &&
    !pending &&
    (!failed || review.status === "resolved") &&
    remainingEntitlement > 0
  const canResolve = fresh && !pending && review.status === "held"
  const validNotes =
    evidenceRef.trim().length > 0 &&
    notes.trim().length > 0 &&
    evidenceRef.length <= 2000 &&
    notes.length <= 2000
  const closingDisposition = review.refunds.length ? "allocation_verified" : "preparation_verified"
  async function run(kind: "refresh" | "request" | "keep_held" | "resolve") {
    const allowed = {
      refresh: true,
      request: canRequest && refundConfirmed,
      keep_held: validNotes,
      resolve: validNotes && canResolve && dispositionConfirmed,
    }
    if (inFlight.current || !allowed[kind]) return
    inFlight.current = true
    setBusy(true)
    setMessage("")
    setError("")
    try {
      const base = { viewerId, reviewId: review._id, expectedRevision: review.revision }
      const operations = {
        refresh: () => refresh(base),
        request: () => request({ ...base, confirmed: true }),
        keep_held: () =>
          resolve({
            ...base,
            disposition: "keep_held",
            evidenceRef: evidenceRef.trim(),
            notes: notes.trim(),
          }),
        resolve: () =>
          resolve({
            ...base,
            disposition: closingDisposition,
            evidenceRef: evidenceRef.trim(),
            notes: notes.trim(),
          }),
      }
      await operations[kind]()
      if (!active.current) return
      setRefundConfirmed(false)
      setDispositionConfirmed(false)
      if (kind === "refresh") setRequestUncertain(false)
      const messages = {
        refresh:
          "Provider evidence refreshed. Review the current server result before taking another action.",
        request:
          "Refund request processed. Only the verified returned amount establishes reimbursement.",
        keep_held: "Operator note recorded; review remains held.",
        resolve:
          "Settlement disposition recorded. Customer reimbursement and all other holds remain separate.",
      }
      setMessage(messages[kind])
    } catch {
      if (active.current && kind === "request") {
        setRequestUncertain(true)
        setRefundConfirmed(false)
      }
      if (active.current)
        setError(
          kind === "request"
            ? "Refund outcome is unconfirmed. Refresh this same case before any retry; do not submit a second request elsewhere."
            : "The review changed or provider evidence could not be verified. Refresh and reread this case; holds remain in place."
        )
    } finally {
      if (active.current) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }
  return (
    <div className="min-w-0 space-y-5 border-t pt-4 text-sm">
      <div className="space-y-2">
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={busy}
          onClick={() => run("refresh")}
          type="button"
          variant="outline"
        >
          {busy ? "Working…" : "Refresh provider evidence"}
        </Button>
        <p className="text-muted-foreground text-xs">
          Refresh performs provider reads only and invalidates previous closing evidence. Decisions
          require this revision and evidence no older than 60 seconds.
        </p>
      </div>
      <section aria-label="Request the policy refund" className="space-y-3">
        <h3 className="font-medium">Request the policy refund</h3>
        <p className="font-medium tabular-nums">
          Policy entitlement less verified returned: {seatRefundAmount(remainingEntitlement, "usd")}
        </p>
        <p className="text-muted-foreground text-xs">
          This is not a new refund authorization. Unconfirmed attempts and the current provider
          state can still block submission.
        </p>
        <p>
          The server chooses the remaining frozen entitlement and original captured payment. No
          amount or destination can be entered here. Failed or unknown attempts require
          reconciliation before another request.
        </p>
        <label className="flex min-h-11 items-start gap-3 py-2">
          <input
            checked={refundConfirmed}
            className="mt-0.5 size-4 shrink-0"
            disabled={busy || !canRequest}
            onChange={(e) => setRefundConfirmed(e.target.checked)}
            type="checkbox"
          />
          I reviewed the current evidence and approve requesting only the remaining policy refund
          from the original payment.
        </label>
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={busy || !canRequest || !refundConfirmed}
          onClick={() => run("request")}
          type="button"
        >
          Submit policy refund request
        </Button>
        {!canRequest && (
          <p className="text-muted-foreground text-xs">
            A current verified capture, available entitlement and no unresolved attempt are
            required. Refresh and resolve any failed-settlement review first.
          </p>
        )}
      </section>
      <section aria-label="Record settlement disposition" className="space-y-3 border-t pt-4">
        <h3 className="font-medium">Record settlement disposition</h3>
        <p>
          This records the seller allocation evidence only. It does not complete a failed customer
          refund or release payout, capture or inventory holds.
        </p>
        <div className="space-y-1">
          <Label htmlFor={`full-ref-${review._id}`}>Evidence reference</Label>
          <Input
            disabled={busy}
            id={`full-ref-${review._id}`}
            maxLength={2000}
            onChange={(e) => setEvidenceRef(e.target.value)}
            value={evidenceRef}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`full-notes-${review._id}`}>Operator notes</Label>
          <Textarea
            disabled={busy}
            id={`full-notes-${review._id}`}
            maxLength={2000}
            onChange={(e) => setNotes(e.target.value)}
            value={notes}
          />
        </div>
        <label className="flex min-h-11 items-start gap-3 py-2">
          <input
            checked={dispositionConfirmed}
            className="mt-0.5 size-4 shrink-0"
            disabled={busy || !canResolve}
            onChange={(e) => setDispositionConfirmed(e.target.checked)}
            type="checkbox"
          />
          I verified complete current provider evidence and am recording a settlement disposition,
          not returned money or a hold release.
        </label>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={busy || !validNotes}
            onClick={() => run("keep_held")}
            type="button"
            variant="outline"
          >
            Record note and keep held
          </Button>
          <Button
            className="min-h-11 w-full sm:w-auto"
            disabled={busy || !validNotes || !canResolve || !dispositionConfirmed}
            onClick={() => run("resolve")}
            type="button"
          >
            {review.refunds.length ? "Record verified allocation" : "Clear preparation review"}
          </Button>
        </div>
      </section>
      <div aria-live="polite">{message && <p>{message}</p>}</div>
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
