export type SeatCaptureReviewRecord = {
  _id: string
  offerId: string
  offerVersionId: string
  holdId: string
  teamId: string
  driverId: string
  sellerId: string
  paymentAttemptId: string
  stripePaymentIntentId: string
  amountCents: number
  currency: string
  capturedAt: number
  observedAt: number
  createdAt: number
  reason: string
  status: string
}

const CURRENCY = /^[a-z]{3}$/i

export function seatCaptureAmount(amountCents: number, currency: string) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0 || !CURRENCY.test(currency))
    return "Unknown amount"
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amountCents / 100)
  } catch {
    return "Unknown amount"
  }
}

function RecordedTime({ value }: { value: number }) {
  if (!(Number.isFinite(value) && Number.isFinite(new Date(value).getTime())))
    return <>Unknown timestamp</>
  return (
    <time dateTime={new Date(value).toISOString()}>
      {new Intl.DateTimeFormat("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(value)}{" "}
      (UTC)
    </time>
  )
}

/** A capture-review entry is a liability record, never a booking confirmation or refund. */
export function SeatCaptureReview({ review }: { review: SeatCaptureReviewRecord }) {
  return (
    <article className="min-w-0 space-y-5 rounded-xl border p-4 sm:p-6">
      <header className="space-y-2">
        <h2 className="font-semibold text-lg">
          {review.status === "held" ? "Capture requires operator review" : "Unknown review state"}
        </h2>
        <p className="break-words text-muted-foreground text-sm">{review.reason}</p>
        <p className="font-semibold text-xl">
          {seatCaptureAmount(review.amountCents, review.currency)}
        </p>
        <p className="text-muted-foreground text-sm">
          Recorded capture amount. This review does not confirm a seat, establish a completed refund
          or release a payout hold.
        </p>
      </header>
      <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Recorded capture time</dt>
          <dd>
            <RecordedTime value={review.capturedAt} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Observed by the application</dt>
          <dd>
            <RecordedTime value={review.observedAt} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Review created</dt>
          <dd>
            <RecordedTime value={review.createdAt} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Customer refund outcome</dt>
          <dd>Not established by this capture record</dd>
        </div>
      </dl>
      <details className="min-w-0 border-t pt-3 text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-medium">
          Execution and payment references
        </summary>
        <dl className="mt-3 grid min-w-0 gap-4 sm:grid-cols-2">
          {[
            ["Review", review._id],
            ["Offer", review.offerId],
            ["Exact offer version", review.offerVersionId],
            ["Inventory hold", review.holdId],
            ["Team", review.teamId],
            ["Driver", review.driverId],
            ["Seller", review.sellerId],
            ["Payment attempt", review.paymentAttemptId],
            ["Stripe payment intent", review.stripePaymentIntentId],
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
