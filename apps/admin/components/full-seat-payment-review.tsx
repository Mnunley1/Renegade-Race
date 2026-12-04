import { seatCaptureAmount } from "./seat-capture-review"

export type FullSeatPaymentReviewRecord = {
  _id: string
  attemptId?: string
  offerId?: string
  holdId?: string
  driverId?: string
  sellerId?: string
  paymentIntentId?: string
  eventId?: string
  amountCents?: number
  currency?: string
  reason: string
  status: "held"
  createdAt: number
}

export function fullSeatObservedAmount(amountCents?: number, currency?: string) {
  if (amountCents === undefined || currency === undefined) return "Not established"
  const amount = seatCaptureAmount(amountCents, currency)
  return amount === "Unknown amount" ? "Not established" : amount
}

function CreatedTime({ value }: { value: number }) {
  const date = new Date(value)
  if (!(Number.isFinite(value) && Number.isFinite(date.getTime()))) return <>Not established</>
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

/** Observed payment evidence does not establish a purchased seat or settled money. */
export function FullSeatPaymentReview({ review }: { review: FullSeatPaymentReviewRecord }) {
  return (
    <article
      aria-label="Full-payment seat review"
      className="min-w-0 space-y-5 rounded-xl border p-4 sm:p-6"
    >
      <header className="min-w-0 space-y-2">
        <h2 className="font-semibold text-lg">Full-payment seat requires operator review</h2>
        <p className="break-words text-muted-foreground text-sm">{review.reason}</p>
        <p className="text-muted-foreground text-sm">Payment outcome remains unresolved.</p>
        <p className="break-all font-semibold text-xl tabular-nums">
          {fullSeatObservedAmount(review.amountCents, review.currency)}
        </p>
        <p className="text-muted-foreground text-sm">
          Observed provider amount only. This review does not confirm a seat purchase, establish a
          completed refund or release any payout hold.
        </p>
      </header>
      <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Review created</dt>
          <dd className="break-words">
            <CreatedTime value={review.createdAt} />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Refund and settlement outcome</dt>
          <dd>Not established by this review</dd>
        </div>
      </dl>
      <details className="min-w-0 border-t pt-3 text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-medium">
          Payment and inventory references
        </summary>
        <dl className="mt-3 grid min-w-0 gap-4 sm:grid-cols-2">
          {[
            ["Review", review._id],
            ["Payment attempt", review.attemptId],
            ["Offer", review.offerId],
            ["Inventory hold", review.holdId],
            ["Driver", review.driverId],
            ["Seller", review.sellerId],
            ["Stripe payment intent", review.paymentIntentId],
            ["Provider event", review.eventId],
          ].map(([label, value]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all font-mono text-xs">{value || "Not recorded"}</dd>
            </div>
          ))}
        </dl>
      </details>
    </article>
  )
}
