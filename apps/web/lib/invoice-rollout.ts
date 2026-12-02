/** Enable only after the booking-invoice backend has been deployed and verified. */
export function isBookingInvoicesEnabled() {
  return process.env.NEXT_PUBLIC_BOOKING_INVOICES_ENABLED === "true"
}
