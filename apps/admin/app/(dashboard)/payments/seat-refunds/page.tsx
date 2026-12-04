"use client"

import { useAuth } from "@clerk/nextjs"
import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { Component, type ReactNode, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { PageHeader } from "@/components/page-header"
import { SeatRefundOutcome, seatRefundAmount } from "@/components/seat-refund-outcome"

type Review = FunctionReturnType<typeof api.seatRefunds.listReviews>[number]

class ReviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div className="space-y-3 rounded-lg border p-4" role="alert">
        <p>Seat refund reviews are unavailable. Your operator access may have changed.</p>
        <Button onClick={() => window.location.reload()} type="button" variant="outline">
          Reload access
        </Button>
      </div>
    ) : (
      this.props.children
    )
  }
}

export default function SeatRefundReviewsPage() {
  const auth = useAuth()
  const convex = useConvexAuth()
  const ready =
    auth.isLoaded &&
    auth.isSignedIn &&
    auth.userId &&
    auth.sessionId &&
    convex.isAuthenticated &&
    !convex.isLoading
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        breadcrumbs={[{ label: "Payments", href: "/payments" }, { label: "Seat refunds" }]}
        description="Review customer refund outcomes separately from team settlement."
        title="Seat refund reviews"
      />
      <p className="max-w-3xl text-muted-foreground text-sm">
        These controls record evidence and operator decisions. They do not issue refunds, send
        transfers or release payout holds.
      </p>
      <Link
        className="inline-block min-h-11 py-3 text-sm underline underline-offset-4"
        href="/payments/seat-captures"
      >
        View held seat capture reviews
      </Link>
      <Link
        className="inline-block min-h-11 py-3 text-sm underline underline-offset-4"
        href="/payments/full-seat-refunds"
      >
        Full-payment seat refunds
      </Link>
      {ready && auth.userId ? (
        <ReviewBoundary key={`${auth.userId}:${auth.sessionId}:${auth.orgId ?? "personal"}`}>
          <OperatorGate viewerId={auth.userId} />
        </ReviewBoundary>
      ) : (
        <output>Verifying operator session…</output>
      )}
    </div>
  )
}

function OperatorGate({ viewerId }: { viewerId: string }) {
  const allowed = useQuery(api.seatRefunds.operatorAccess, { viewerId })
  if (allowed === undefined) return <output>Verifying operator access…</output>
  if (!allowed) {
    return (
      <div className="rounded-lg border p-4" role="alert">
        <p>Platform operator access is required to view seat refund reviews.</p>
        <Link className="mt-2 inline-block underline underline-offset-4" href="/dashboard">
          Back to dashboard
        </Link>
      </div>
    )
  }
  return <ReviewQueue viewerId={viewerId} />
}

function ReviewQueue({ viewerId }: { viewerId: string }) {
  const [includeResolved, setIncludeResolved] = useState(false)
  const reviews = useQuery(api.seatRefunds.listReviews, { viewerId, includeResolved })
  let content: ReactNode
  if (reviews === undefined) {
    content = <output>Loading seat refund reviews…</output>
  } else if (reviews.length === 0) {
    content = (
      <Card>
        <CardContent className="py-6 text-sm">
          {includeResolved
            ? "No seat refund reviews are recorded."
            : "No seat refund reviews are on hold."}
        </CardContent>
      </Card>
    )
  } else {
    content = (
      <ul className="space-y-4">
        {reviews.map((review) => (
          <li key={review._id}>
            <ReviewDetails review={review} viewerId={viewerId} />
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className="space-y-4">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          checked={includeResolved}
          className="size-4"
          onChange={(event) => setIncludeResolved(event.target.checked)}
          type="checkbox"
        />
        Include resolved reviews
      </label>
      <p className="text-muted-foreground text-xs">
        Showing up to 200 most recent matching reviews.
      </p>
      {content}
    </div>
  )
}

function ReviewDetails({ review, viewerId }: { review: Review; viewerId: string }) {
  const attempt = review.attempt
  const evidence = review.evidence
  const preparation = review.preparationEvidence
  const reviewKind = attempt ? "Settlement review" : "Preparation review"
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="text-base">
          {reviewKind} {review.status === "held" ? "on hold" : "resolved"}
        </CardTitle>
        <p className="break-all font-mono text-xs">Booking {review.bookingId}</p>
        <p className="text-muted-foreground text-sm">Revision {review.revision}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        <RefreshEvidence review={review} viewerId={viewerId} />
        <p className="break-words text-sm">Review reason: {review.reason}</p>
        {attempt ? (
          <>
            <SeatRefundOutcome
              currency={attempt.currency}
              phase={review.phase}
              requestedAmount={attempt.requestedAmountCents}
              settledAmount={attempt.settledAmountCents}
              status={attempt.status}
            />
            <details className="text-sm">
              <summary className="cursor-pointer py-2 font-medium">
                Payment and refund provenance
              </summary>
              <dl className="mt-2 space-y-3 break-all">
                {[
                  ["Payment intent", attempt.paymentIntentId],
                  ["Charge", attempt.chargeId],
                  ["Refund", attempt.refundId],
                  ["Destination account", attempt.destinationAccountId],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-mono text-xs">{value || "Not yet recorded"}</dd>
                  </div>
                ))}
              </dl>
            </details>
            <section aria-label="Settlement evidence" className="space-y-3 border-t pt-4 text-sm">
              <h2 className="font-medium">Settlement evidence</h2>
              {evidence ? (
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Provider binding verified</dt>
                    <dd>{evidence.bindingVerified ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Allocation verifiable</dt>
                    <dd>{evidence.allocationVerifiable ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Allocation difference</dt>
                    <dd>
                      {evidence.differenceCents == null
                        ? "Unverified"
                        : seatRefundAmount(evidence.differenceCents, attempt.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Observed at</dt>
                    <dd>{new Date(evidence.observedAt).toLocaleString()}</dd>
                  </div>
                  <div className="break-all sm:col-span-2">
                    <dt className="text-muted-foreground">Failure balance transaction</dt>
                    <dd className="font-mono text-xs">
                      {evidence.failureBalanceTransactionId || "None recorded"}
                    </dd>
                  </div>
                  <div className="break-all sm:col-span-2">
                    <dt className="text-muted-foreground">Transfer reversals</dt>
                    <dd className="font-mono text-xs">
                      {evidence.transferReversalIds.join(", ") || "None recorded"}
                    </dd>
                  </div>
                  <div className="break-all sm:col-span-2">
                    <dt className="text-muted-foreground">Application fee refunds</dt>
                    <dd className="font-mono text-xs">
                      {evidence.feeRefundIds.join(", ") || "None recorded"}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p>No trusted settlement evidence is recorded. Keep this review on hold.</p>
              )}
            </section>
          </>
        ) : (
          <PreparationEvidence preparation={preparation} />
        )}
        {review.evidenceRef && (
          <section
            aria-label="Recorded operator disposition"
            className="space-y-2 border-t pt-4 text-sm"
          >
            <h2 className="font-medium">Recorded operator disposition</h2>
            <p className="break-words">Evidence reference: {review.evidenceRef}</p>
            <p className="whitespace-pre-wrap break-words">{review.notes}</p>
            {review.resolvedBy && <p className="break-all">Recorded by {review.resolvedBy}</p>}
            {review.resolvedAt && <p>{new Date(review.resolvedAt).toLocaleString()}</p>}
          </section>
        )}
        {review.status === "held" && (
          <ResolutionForm
            key={`${review._id}:${review.revision}`}
            review={review}
            viewerId={viewerId}
          />
        )}
      </CardContent>
    </Card>
  )
}

function PreparationEvidence({ preparation }: { preparation: Review["preparationEvidence"] }) {
  return (
    <section aria-label="Refund preparation evidence" className="space-y-3 text-sm">
      <p>
        No refund request is bound to this review. Clearing preparation does not refund the payment.
      </p>
      {preparation ? (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Provider binding verified</dt>
            <dd>{preparation.bindingVerified ? "Yes" : "No"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Evidence observed at</dt>
            <dd>{new Date(preparation.observedAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Captured payment</dt>
            <dd>{seatRefundAmount(preparation.capturedAmountCents, preparation.currency)}</dd>
          </div>
          {[
            ["Payment intent", preparation.paymentIntentId],
            ["Charge", preparation.chargeId],
            ["Destination", preparation.destinationAccountId],
            ["Observed refund IDs", preparation.refundIds.join(", ") || "None"],
          ].map(([label, value]) => (
            <div className="break-all sm:col-span-2" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-mono text-xs">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>Refresh provider evidence before clearing this preparation review.</p>
      )}
    </section>
  )
}

function RefreshEvidence({ review, viewerId }: { review: Review; viewerId: string }) {
  const refresh = useAction(api.seatRefundProvider.refreshReview)
  const [busy, setBusy] = useState(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  async function read() {
    if (busy) return
    setBusy(true)
    try {
      await refresh({ viewerId, reviewId: review._id, expectedRevision: review.revision })
      if (active.current) toast.success("Provider evidence refreshed")
    } catch {
      if (active.current)
        toast.error("Evidence could not be refreshed. Keep the review on hold and retry.")
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <Button disabled={busy} onClick={read} type="button" variant="outline">
      {busy ? "Reading provider evidence…" : "Refresh provider evidence"}
    </Button>
  )
}

function ResolutionForm({ review, viewerId }: { review: Review; viewerId: string }) {
  const resolve = useMutation(api.seatRefunds.resolveReview)
  const [evidenceRef, setEvidenceRef] = useState("")
  const [notes, setNotes] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      active.current = false
      clearInterval(timer)
    }
  }, [])
  const evidence = review.evidence
  const preparation = review.preparationEvidence
  const observedAt = review.attempt ? evidence?.observedAt : preparation?.observedAt
  const fresh = observedAt !== undefined && observedAt <= now && now - observedAt <= 60_000
  const canResolveAllocation =
    evidence?.bindingVerified &&
    evidence.allocationVerifiable &&
    evidence.differenceCents === 0 &&
    ["succeeded", "failed", "canceled"].includes(review.refundStatus)
  const canClose = fresh && (review.attempt ? canResolveAllocation : preparation?.bindingVerified)
  const closeDisposition = review.attempt ? "allocation_verified" : "preparation_verified"
  const valid = !busy && evidenceRef.trim().length > 0 && notes.trim().length > 0
  async function record(disposition: "keep_held" | "allocation_verified" | "preparation_verified") {
    if (!valid || (disposition !== "keep_held" && !(canClose && confirmed))) return
    setBusy(true)
    try {
      await resolve({
        viewerId,
        reviewId: review._id,
        expectedRevision: review.revision,
        evidenceRef: evidenceRef.trim(),
        notes: notes.trim(),
        disposition,
      })
      if (active.current) {
        setEvidenceRef("")
        setNotes("")
        setConfirmed(false)
        const messages = {
          keep_held: "Operator note recorded; review remains on hold",
          allocation_verified: "Verified settlement resolution recorded",
          preparation_verified: "Preparation review cleared; no refund was issued",
        }
        toast.success(messages[disposition])
      }
    } catch {
      if (active.current)
        toast.error(
          "Review changed or evidence was not accepted. Reload before retrying; no funds were moved."
        )
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <div className="space-y-3 border-t pt-4">
      <h2 className="font-medium text-sm">Record operator disposition</h2>
      <p className="text-muted-foreground text-sm">
        {review.attempt
          ? "Closing settlement does not complete a failed customer refund. Closure requires verified, balanced provider evidence."
          : "Clearing preparation permits a separately controlled retry of the original planned refund. It does not issue a refund. The server must reconcile every observed refund before clearance."}{" "}
        Payout holds remain unchanged. Evidence must be from the last 60 seconds for this revision.
      </p>
      <div className="space-y-1">
        <Label htmlFor={`seat-ref-${review._id}`}>Evidence reference</Label>
        <Input
          disabled={busy}
          id={`seat-ref-${review._id}`}
          maxLength={1000}
          onChange={(event) => setEvidenceRef(event.target.value)}
          value={evidenceRef}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`seat-notes-${review._id}`}>Operator notes</Label>
        <Textarea
          disabled={busy}
          id={`seat-notes-${review._id}`}
          maxLength={4000}
          onChange={(event) => setNotes(event.target.value)}
          value={notes}
        />
      </div>
      <label className="flex min-h-11 items-start gap-3 py-2 text-sm">
        <input
          checked={confirmed}
          className="mt-0.5 size-4 shrink-0"
          disabled={busy || !canClose}
          onChange={(event) => setConfirmed(event.target.checked)}
          type="checkbox"
        />
        I verified the evidence and am recording a review disposition, not a payment or refund.
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          disabled={!valid}
          onClick={() => record("keep_held")}
          type="button"
          variant="outline"
        >
          Record note and keep held
        </Button>
        <Button
          disabled={!(valid && canClose && confirmed)}
          onClick={() => record(closeDisposition)}
          type="button"
        >
          {review.attempt ? "Record verified resolution" : "Clear preparation review"}
        </Button>
      </div>
    </div>
  )
}
