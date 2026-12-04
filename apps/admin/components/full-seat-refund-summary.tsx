import type { SettlementEvidence } from "@renegade/backend/convex/rentalSettlementValidators"
import { seatRefundAmount } from "./seat-refund-outcome"

export type FullSeatRefundSummaryRecord = {
  status: string
  revision: number
  reason: string
  evidenceRef?: string
  notes?: string
  paymentAttemptId: string
  offerId: string
  paymentIntentId?: string
  chargeId?: string
  destination?: string
  entitlementCents?: number
  requestedCents: number
  settledCents: number
  planKind?: string
  percentage?: number
  refunds: {
    _id: string
    status: string
    requestedAmountCents: number
    settledAmountCents: number
    refundId?: string
  }[]
  evidence?: SettlementEvidence
}

function refundAmount(cents: number) {
  return Number.isSafeInteger(cents) ? seatRefundAmount(cents, "usd") : "Unverified"
}
function EvidenceTime({ value }: { value: number }) {
  const date = new Date(value)
  if (!(Number.isFinite(value) && Number.isFinite(date.getTime()))) return <>Unverified</>
  return (
    <time dateTime={date.toISOString()}>
      {new Intl.DateTimeFormat("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(value)}{" "}
      (UTC)
    </time>
  )
}

export function fullRefundEvidenceReady(evidence: SettlementEvidence | undefined, now: number) {
  return !!(
    evidence &&
    Number.isFinite(evidence.observedAt) &&
    evidence.observedAt <= now &&
    now - evidence.observedAt <= 60_000 &&
    evidence.bindingVerified &&
    evidence.allocationVerifiable &&
    !evidence.verificationError &&
    evidence.differenceCents === 0
  )
}
export function FullSeatRefundSummary({ review }: { review: FullSeatRefundSummaryRecord }) {
  return (
    <section aria-label="Full-payment refund evidence" className="min-w-0 space-y-4 text-sm">
      <header className="space-y-2">
        <h2 className="font-semibold text-lg">
          Full-payment refund review{" "}
          {review.status === "resolved" ? "disposition recorded" : "on hold"}
        </h2>
        <p className="break-words">{review.reason}</p>
        <p className="text-muted-foreground">Revision {review.revision}</p>
      </header>
      <dl className="grid min-w-0 gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Policy refund entitlement</dt>
          <dd className="font-medium tabular-nums">
            {review.entitlementCents === undefined
              ? "Not established"
              : refundAmount(review.entitlementCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Requested across attempts</dt>
          <dd className="font-medium tabular-nums">{refundAmount(review.requestedCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Verified returned to customer</dt>
          <dd className="font-medium tabular-nums">{refundAmount(review.settledCents)}</dd>
        </div>
      </dl>
      <p className="text-muted-foreground">
        A request or pending refund is not returned money. Recording settlement allocation does not
        complete a failed customer refund, confirm a seat or release any payout, capture or
        inventory hold.
      </p>
      {review.planKind && (
        <p className="break-words">
          Frozen cancellation plan: {review.planKind.replaceAll("_", " ")}
          {review.percentage === undefined
            ? ""
            : ` · ${review.percentage}% of the original gross payment`}
        </p>
      )}
      {review.refunds.length > 0 ? (
        <ul aria-label="Refund attempts" className="space-y-3">
          {review.refunds.map((refund) => (
            <li className="min-w-0 rounded-lg border p-3" key={refund._id}>
              <p className="font-medium">Refund status: {refund.status.replaceAll("_", " ")}</p>
              <p>Requested: {refundAmount(refund.requestedAmountCents)}</p>
              <p>Verified returned: {refundAmount(refund.settledAmountCents)}</p>
              <p className="break-all font-mono text-xs">
                {refund.refundId || "No provider refund ID recorded"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>No refund attempt has been recorded. This does not prove that Stripe has no refund.</p>
      )}
      <details className="min-w-0 border-t pt-2">
        <summary className="min-h-11 cursor-pointer py-3 font-medium">
          Payment and settlement provenance
        </summary>
        <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
          {[
            ["Offer", review.offerId],
            ["Payment attempt", review.paymentAttemptId],
            ["Payment intent", review.paymentIntentId],
            ["Charge", review.chargeId],
            ["Original destination", review.destination],
          ].map(([label, value]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all font-mono text-xs">{value || "Not established"}</dd>
            </div>
          ))}
        </dl>
        {review.evidence ? (
          <dl className="mt-4 grid min-w-0 gap-4 border-t pt-4 sm:grid-cols-2">
            <div>
              <dt>Provider binding verified</dt>
              <dd>{review.evidence.bindingVerified ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt>Allocation verifiable</dt>
              <dd>{review.evidence.allocationVerifiable ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt>Expected seller allocation</dt>
              <dd>
                {review.evidence.expectedHostAllocation == null
                  ? "Unverified"
                  : refundAmount(review.evidence.expectedHostAllocation)}
              </dd>
            </div>
            <div>
              <dt>Observed seller allocation</dt>
              <dd>
                {review.evidence.currentHostAllocation == null
                  ? "Unverified"
                  : refundAmount(review.evidence.currentHostAllocation)}
              </dd>
            </div>
            <div>
              <dt>Allocation difference</dt>
              <dd>
                {review.evidence.differenceCents == null
                  ? "Unverified"
                  : refundAmount(review.evidence.differenceCents)}
              </dd>
            </div>
            <div>
              <dt>Evidence observed</dt>
              <dd>
                <EvidenceTime value={review.evidence.observedAt} />
              </dd>
            </div>
            {review.evidence.verificationError && (
              <div className="break-words sm:col-span-2">
                <dt>Unresolved provider evidence</dt>
                <dd>{review.evidence.verificationError}</dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="mt-3">
            No current provider evidence. Refresh before considering a disposition.
          </p>
        )}
      </details>
      {(review.evidenceRef || review.notes) && (
        <section aria-label="Recorded operator disposition" className="space-y-2 border-t pt-3">
          <h3 className="font-medium">Recorded operator disposition</h3>
          <p className="break-words">Evidence reference: {review.evidenceRef || "Not recorded"}</p>
          <p className="whitespace-pre-wrap break-words">{review.notes}</p>
        </section>
      )}
    </section>
  )
}
