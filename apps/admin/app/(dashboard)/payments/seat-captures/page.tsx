"use client"

import { useAuth } from "@clerk/nextjs"
import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { useConvexAuth, useQuery } from "convex/react"
import Link from "next/link"
import { Component, type ReactNode } from "react"
import { FullSeatPaymentReview } from "@/components/full-seat-payment-review"
import { PageHeader } from "@/components/page-header"
import { SeatCaptureReview } from "@/components/seat-capture-review"

class CaptureBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div className="space-y-3 rounded-lg border p-4" role="alert">
        <p>Seat capture reviews are unavailable. Your operator access may have changed.</p>
        <Button onClick={() => window.location.reload()} type="button" variant="outline">
          Reload operator access
        </Button>
      </div>
    ) : (
      this.props.children
    )
  }
}

export default function SeatCaptureReviewsPage() {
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
        breadcrumbs={[{ label: "Payments", href: "/payments" }, { label: "Seat captures" }]}
        description="Inspect captured seat payments that need operator review."
        title="Seat capture reviews"
      />
      <p className="max-w-3xl text-muted-foreground text-sm">
        This queue is read-only. It does not initiate payments, refunds, transfers, event resends or
        payout-hold changes. Unresolved captures do not confirm a seat.
      </p>
      <nav aria-label="Seat review queues" className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link href="/payments/seat-refunds">Seat refund reviews</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/payments">All payments</Link>
        </Button>
      </nav>
      <Link
        className="inline-block min-h-11 py-3 text-sm underline underline-offset-4"
        href="/payments/full-seat-refunds"
      >
        Full-payment seat refunds
      </Link>
      {ready && auth.userId ? (
        <CaptureBoundary key={`${auth.userId}:${auth.sessionId}:${auth.orgId ?? "personal"}`}>
          <OperatorGate viewerId={auth.userId} />
        </CaptureBoundary>
      ) : (
        <output>Verifying operator session…</output>
      )}
    </div>
  )
}

function OperatorGate({ viewerId }: { viewerId: string }) {
  const allowed = useQuery(api.seatRefunds.operatorAccess, { viewerId })
  if (allowed === undefined) return <output>Verifying operator access…</output>
  if (!allowed)
    return (
      <div className="space-y-2 rounded-lg border p-4" role="alert">
        <p>Platform operator access is required to view seat capture reviews.</p>
        <Link className="inline-block min-h-11 py-3 underline underline-offset-4" href="/dashboard">
          Back to dashboard
        </Link>
      </div>
    )
  return (
    <div className="min-w-0 space-y-6">
      <CaptureQueue />
      <FullPaymentQueue />
    </div>
  )
}

function CaptureQueue() {
  const reviews = useQuery(api.paidSeatInventory.listCaptureReviews, {})
  if (reviews === undefined) return <output>Loading seat capture reviews…</output>
  if (reviews.length === 0)
    return (
      <div className="rounded-xl border p-5 text-sm">
        No held seat capture reviews are recorded. This does not establish payment or signing
        readiness.
      </div>
    )
  return (
    <section aria-label="Held seat capture reviews" className="min-w-0 space-y-4">
      <p className="text-muted-foreground text-sm">
        {reviews.length} held {reviews.length === 1 ? "review" : "reviews"}. This bounded queue
        supports up to 200 entries; an oversized queue requires operator investigation.
      </p>
      <ul className="min-w-0 space-y-4">
        {reviews.map((review) => (
          <li className="min-w-0" key={review._id}>
            <SeatCaptureReview review={review} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function FullPaymentQueue() {
  const reviews = useQuery(api.paidSeatPayments.reviewQueue, {})
  if (reviews === undefined) return <output>Loading full-payment seat reviews…</output>
  return (
    <section aria-label="Full-payment seat reviews" className="min-w-0 space-y-4">
      <h2 className="font-semibold text-lg">Full-payment seat reviews</h2>
      {reviews.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No full-payment review records. This does not establish signing or payment readiness.
        </p>
      ) : (
        <ul className="min-w-0 space-y-4">
          {reviews.map((review) => (
            <li className="min-w-0" key={review._id}>
              <FullSeatPaymentReview review={review} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
