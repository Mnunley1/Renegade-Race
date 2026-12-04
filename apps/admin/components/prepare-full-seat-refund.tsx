"use client"

import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useLayoutEffect, useRef, useState } from "react"

type Capture = FunctionReturnType<typeof api.paidSeatPayments.reviewQueue>[number]

export function PrepareFullSeatRefund({
  capture,
  viewerId,
}: {
  capture: Capture
  viewerId: string
}) {
  const prepare = useMutation(api.paidSeatFullRefunds.prepareInvalidCapture)
  const [reason, setReason] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const active = useRef(true),
    inFlight = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  if (!(capture.attemptId && capture.paymentIntentId))
    return (
      <p className="rounded-lg border p-4 text-sm">
        This capture has no complete original attempt binding. It remains read-only and held; a
        refund cannot be prepared from unverified metadata.
      </p>
    )
  async function run() {
    if (inFlight.current || !confirmed || !reason.trim() || reason.length > 2000) return
    inFlight.current = true
    setBusy(true)
    setError("")
    setMessage("")
    try {
      await prepare({ viewerId, paymentReviewId: capture._id, reason: reason.trim() })
      if (active.current) {
        setMessage(
          "Full-refund review prepared. Refresh and inspect its original provider evidence above; no refund has been issued."
        )
        setConfirmed(false)
      }
    } catch {
      if (active.current)
        setError(
          "The original capture could not be bound to a refundable attempt. Keep the case held; no refund was issued by this preparation step."
        )
    } finally {
      if (active.current) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }
  return (
    <section
      aria-label="Prepare known capture refund review"
      className="min-w-0 space-y-3 rounded-lg border p-4 text-sm"
    >
      <p className="break-words">Capture review: {capture.reason}</p>
      <dl className="space-y-2 break-all font-mono text-xs">
        <div>
          <dt>Payment attempt</dt>
          <dd>{capture.attemptId}</dd>
        </div>
        <div>
          <dt>Payment intent</dt>
          <dd>{capture.paymentIntentId}</dd>
        </div>
      </dl>
      <p>
        This prepares a frozen 100% refund review for a known invalid capture. The server must prove
        the exact original binding. It does not send money or clear any hold.
      </p>
      <div className="space-y-1">
        <Label htmlFor={`capture-reason-${capture._id}`}>Reason for full-refund review</Label>
        <Textarea
          disabled={busy}
          id={`capture-reason-${capture._id}`}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
          value={reason}
        />
      </div>
      <label className="flex min-h-11 items-start gap-3 py-2">
        <input
          checked={confirmed}
          className="mt-0.5 size-4 shrink-0"
          disabled={busy}
          onChange={(e) => setConfirmed(e.target.checked)}
          type="checkbox"
        />
        I am preparing a review for the original known capture, not approving a refund or releasing
        a hold.
      </label>
      <Button
        className="min-h-11 w-full sm:w-auto"
        disabled={busy || !confirmed || !reason.trim() || reason.length > 2000}
        onClick={run}
        type="button"
        variant="outline"
      >
        {busy ? "Preparing review…" : "Prepare full-refund review"}
      </Button>
      <div aria-live="polite">{message && <p>{message}</p>}</div>
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
