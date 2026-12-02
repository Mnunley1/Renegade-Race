type SeatRefundOutcomeProps = {
  phase: string
  status: string
  requestedAmount: number
  settledAmount: number
  currency: string
}

const outcomes: Record<string, string> = {
  requested: "Requested; provider outcome not yet confirmed",
  pending: "Pending; customer refund not yet completed",
  succeeded: "Succeeded at the provider",
  failed: "Failed; customer refund not completed",
  canceled: "Canceled; customer refund not completed",
  review: "Unknown outcome; operator review required",
}

export function seatRefundAmount(amount: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount / 100)
}

/** Customer reimbursement is independent of the operator's settlement disposition. */
export function SeatRefundOutcome({
  phase,
  status,
  requestedAmount,
  settledAmount,
  currency,
}: SeatRefundOutcomeProps) {
  const phaseLabel = { deposit: "Deposit", balance: "Balance" }[phase] ?? "Seat"
  return (
    <div className="space-y-3">
      <p className="font-medium">{phaseLabel} refund</p>
      <p className="text-sm">
        Customer refund: {outcomes[status] ?? "Unrecognized provider outcome"}
      </p>
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Requested</dt>
          <dd className="font-medium">{seatRefundAmount(requestedAmount, currency)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Provider-confirmed successful amount</dt>
          <dd className="font-medium">{seatRefundAmount(settledAmount, currency)}</dd>
        </div>
      </dl>
    </div>
  )
}
