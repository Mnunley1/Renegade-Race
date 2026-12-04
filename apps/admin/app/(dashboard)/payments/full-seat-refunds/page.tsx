"use client"

import { useAuth } from "@clerk/nextjs"
import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { useConvexAuth, useQuery } from "convex/react"
import Link from "next/link"
import { Component, type ReactNode, useState } from "react"
import { FullSeatRefundControls } from "@/components/full-seat-refund-controls"
import { FullSeatRefundSummary } from "@/components/full-seat-refund-summary"
import { PageHeader } from "@/components/page-header"
import { PrepareFullSeatRefund } from "@/components/prepare-full-seat-refund"

class RefundBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div className="space-y-3 rounded-lg border p-4" role="alert">
        <p>Full-payment refund reviews are unavailable. Your operator access may have changed.</p>
        <Button onClick={() => window.location.reload()} variant="outline">
          Reload operator access
        </Button>
      </div>
    ) : (
      this.props.children
    )
  }
}
export default function FullSeatRefundsPage() {
  const auth = useAuth(),
    convex = useConvexAuth()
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
        breadcrumbs={[
          { label: "Payments", href: "/payments" },
          { label: "Full-payment seat refunds" },
        ]}
        description="Reconcile customer reimbursement separately from seller allocation and existing holds."
        title="Full-payment seat refunds"
      />
      <p className="max-w-3xl text-sm">
        Operators can refresh evidence, explicitly request a frozen policy refund and record an
        audited settlement disposition. A refund request does not establish returned money. These
        controls never enable Checkout, send compensating transfers or release payout, capture or
        inventory holds.
      </p>
      <nav
        aria-label="Seat payment review queues"
        className="flex flex-wrap gap-4 text-sm underline underline-offset-4"
      >
        <Link className="min-h-11 py-3" href="/payments/seat-captures">
          Held capture reviews
        </Link>
        <Link className="min-h-11 py-3" href="/payments/seat-refunds">
          Legacy deposit / balance refunds
        </Link>
      </nav>
      {ready && auth.userId ? (
        <RefundBoundary key={`${auth.userId}:${auth.sessionId}:${auth.orgId ?? "personal"}`}>
          <OperatorGate viewerId={auth.userId} />
        </RefundBoundary>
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
      <div className="rounded-lg border p-4 text-sm" role="alert">
        Platform operator access is required to view full-payment refund reviews.
      </div>
    )
  return <ReviewQueue viewerId={viewerId} />
}
function ReviewQueue({ viewerId }: { viewerId: string }) {
  const [includeResolved, setIncludeResolved] = useState(false)
  const reviews = useQuery(api.paidSeatFullRefunds.listReviews, { viewerId, includeResolved })
  const captures = useQuery(api.paidSeatPayments.reviewQueue, {})
  return (
    <div className="min-w-0 space-y-4">
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          checked={includeResolved}
          className="size-4"
          onChange={(e) => setIncludeResolved(e.target.checked)}
          type="checkbox"
        />
        Include recorded settlement dispositions
      </label>
      <p className="text-muted-foreground text-xs">
        Showing up to 200 most recent matching full-payment reviews. Historical deposit / balance
        records use their separate queue.
      </p>
      {reviews === undefined && <output>Loading full-payment refund reviews…</output>}
      {reviews?.length === 0 && (
        <p className="rounded-lg border p-4 text-sm">
          No matching full-payment refund reviews. This does not establish signing or payment
          readiness.
        </p>
      )}
      {reviews && reviews.length > 0 && (
        <ul className="min-w-0 space-y-5">
          {reviews.map((review) => (
            <li className="min-w-0 space-y-5 rounded-xl border p-4 sm:p-6" key={review._id}>
              <FullSeatRefundSummary
                review={{
                  ...review,
                  paymentIntentId: review.paymentAttempt?.intentId,
                  chargeId: review.plan.capture?.chargeId,
                  destination: review.paymentAttempt?.destination,
                  entitlementCents: review.plan.entitlementCents,
                  requestedCents: review.refunds.reduce(
                    (sum, r) => sum + r.requestedAmountCents,
                    0
                  ),
                  settledCents: review.refunds.reduce((sum, r) => sum + r.settledAmountCents, 0),
                  planKind: review.plan.kind,
                  percentage: review.plan.percentage,
                }}
              />
              <FullSeatRefundControls
                key={`${review._id}:${review.revision}`}
                review={review}
                viewerId={viewerId}
              />
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Known capture cases" className="space-y-4 border-t pt-5">
        <h2 className="font-semibold text-lg">Known capture cases</h2>
        <p className="text-muted-foreground text-sm">
          Prepare a separate full-refund review only for an original known attempt. Unmatched or
          unprovable captures remain held and cannot be converted into a refund by entering an
          evidence reference.
        </p>
        {captures === undefined && <output>Loading held capture cases…</output>}
        {captures?.length === 0 && <p className="text-sm">No held full-payment capture cases.</p>}
        {captures && captures.length > 0 && (
          <ul className="min-w-0 space-y-4">
            {captures.map((capture) => (
              <li className="min-w-0" key={capture._id}>
                <PrepareFullSeatRefund capture={capture} viewerId={viewerId} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
