import type { Doc } from "./_generated/dataModel"

/** Verifying host allocation does not settle a failed customer reimbursement. */
export function hasOutstandingSeatRefunds(rows: Doc<"seatRefundAttempts">[]) {
  for (const id of new Set(rows.map((r) => r.paymentIntentId))) {
    const attempts = rows.filter((r) => r.paymentIntentId === id)
    if (attempts.some((r) => ["requested", "pending", "review"].includes(r.status))) return true
    const due = Math.max(...attempts.map((r) => r.entitlementCents))
    if (attempts.reduce((n, r) => n + r.settledAmountCents, 0) < due) return true
  }
  return false
}
export function hasPlannedSeatRefundDue(booking: Doc<"seatBookings">) {
  return (
    (booking.seatDepositRefundEntitlementCents ?? 0) > (booking.seatDepositRefundedCents ?? 0) ||
    (booking.seatBalanceRefundEntitlementCents ?? 0) > (booking.seatBalanceRefundedCents ?? 0)
  )
}
