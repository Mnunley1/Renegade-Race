/** Enable only after deploying the matching Grid backend. */
export function gridSeatsEnabled() {
  return process.env.NEXT_PUBLIC_GRID_SEATS_ENABLED === "true"
}
