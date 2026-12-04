/** Enable only after deploying the matching Grid backend. */
export function gridSeatsEnabled() {
  return process.env.NEXT_PUBLIC_GRID_SEATS_ENABLED === "true"
}

/** Non-payable v1 offer review; enable only with the matching backend deployed. */
export function paidSeatOffersEnabled() {
  return process.env.NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED === "true"
}
