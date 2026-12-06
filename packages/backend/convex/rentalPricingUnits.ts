/** Explicit storage contract; the magnitude of an old amount never establishes its unit. */
export const RENTAL_PRICING_UNIT = "usd_cents_v1" as const

type AddOn = {
  name: string
  price: number
  priceType?: "daily" | "one-time"
  isRequired?: boolean
}

export type RentalPriceSnapshot = {
  dailyRate: number
  addOns?: readonly AddOn[]
  damageDepositAmount?: number
  pricingUnit?: typeof RENTAL_PRICING_UNIT
}

export function requireRentalCents(value: number, min: number, max: number, label: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be integer USD cents between ${min} and ${max}`)
  }
}

/** Validate authored values, preserving an unchanged legacy value on ordinary edits. */
export function validateRentalPriceWrite(
  next: RentalPriceSnapshot,
  previous?: RentalPriceSnapshot,
  options: { draft?: boolean; confirmAll?: boolean } = {}
) {
  const validateAll = !previous || options.confirmAll
  if (validateAll || !Object.is(next.dailyRate, previous?.dailyRate)) {
    requireRentalCents(next.dailyRate, options.draft ? 0 : 100, 5_000_000, "Daily rate")
  }
  for (const [index, addOn] of (next.addOns ?? []).entries()) {
    const previousAddOn = previous?.addOns?.[index]
    const unchangedAddOn =
      previousAddOn &&
      addOn.name === previousAddOn.name &&
      Object.is(addOn.price, previousAddOn.price) &&
      (addOn.priceType ?? "one-time") === (previousAddOn.priceType ?? "one-time") &&
      (addOn.isRequired ?? false) === (previousAddOn.isRequired ?? false)
    if (validateAll || !unchangedAddOn) {
      requireRentalCents(addOn.price, 0, 100_000, "Add-on price")
    }
  }
  if (
    next.damageDepositAmount !== undefined &&
    (validateAll || !Object.is(next.damageDepositAmount, previous?.damageDepositAmount))
  ) {
    requireRentalCents(next.damageDepositAmount, 0, Number.MAX_SAFE_INTEGER, "Damage deposit")
  }
}

function moneyIdentity(pricing: RentalPriceSnapshot) {
  return JSON.stringify({
    dailyRate: pricing.dailyRate,
    damageDepositAmount: pricing.damageDepositAmount,
    addOns: (pricing.addOns ?? []).map(({ name, price, priceType, isRequired }) => ({
      name,
      price,
      priceType: priceType ?? "one-time",
      isRequired: isRequired ?? false,
    })),
  })
}

/** Legacy clients may edit, but cannot newly attest that their amounts are cents. */
export function rentalPricingUnitForWrite(
  next: RentalPriceSnapshot,
  previous?: RentalPriceSnapshot,
  options: { draft?: boolean } = {}
): typeof RENTAL_PRICING_UNIT | undefined {
  const confirmed = next.pricingUnit === RENTAL_PRICING_UNIT
  validateRentalPriceWrite(next, previous, { ...options, confirmAll: confirmed })
  if (confirmed) return RENTAL_PRICING_UNIT
  return previous && moneyIdentity(next) === moneyIdentity(previous)
    ? previous.pricingUnit
    : undefined
}
