import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

export type PayableSeatAgreement = {
  agreementRef: string
  evidenceVersion: string
  offerVersionId: Id<"paidSeatOfferVersions">
  holdId: Id<"paidSeatHolds">
  driverId: string
  sellerId: string
  expiresAt: number
  livemode: boolean
}

/**
 * Deliberately closed dependency boundary, not a signature implementation.
 * REN-83 is not deployed and its sandbox contract explicitly returns payable:false.
 * Its reviewed replacement must read exact executed artifacts and current signing
 * authority in THIS transaction, at both reservation and purchase confirmation.
 * No environment flag, generic document row, operator claim or client argument can
 * supply a payable agreement. Positive tests replace this module locally only.
 */
export function requirePayableSeatAgreement(
  _ctx: QueryCtx,
  _binding: {
    offerVersionId: Id<"paidSeatOfferVersions">
    holdId: Id<"paidSeatHolds">
    driverId: string
    sellerId: string
  }
): Promise<PayableSeatAgreement> {
  return Promise.reject(
    new Error("Checkout is unavailable until both signatures and a payable agreement are verified.")
  )
}
