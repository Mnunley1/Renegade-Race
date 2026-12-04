import { afterEach, expect, it, vi } from "vitest"
import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { requirePayableSeatAgreement } from "./paidSeatPaymentAuthorization"

const GATE_CLOSED = /both signatures and a payable agreement/i
const binding = {
  offerVersionId: "test-offer-version" as Id<"paidSeatOfferVersions">,
  holdId: "test-hold" as Id<"paidSeatHolds">,
  driverId: "synthetic-driver",
  sellerId: "synthetic-seller",
}
afterEach(() => vi.unstubAllEnvs())
it.each([
  "true",
  "false",
  "",
])("the real agreement boundary stays closed with rollout=%s", async (rollout) => {
  vi.stubEnv("PAID_SEAT_CHECKOUT_ENABLED", rollout)
  const db = { get: vi.fn(), patch: vi.fn(), insert: vi.fn() }
  await expect(requirePayableSeatAgreement({ db } as unknown as QueryCtx, binding)).rejects.toThrow(
    GATE_CLOSED
  )
  expect(db.patch).not.toHaveBeenCalled()
  expect(db.insert).not.toHaveBeenCalled()
})
