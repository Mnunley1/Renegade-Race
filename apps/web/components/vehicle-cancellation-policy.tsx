import {
  getRentalCancellationPolicy,
  type RentalCancellationPolicy,
} from "@renegade/backend/convex/rentalCancellationPolicy"

export function VehicleCancellationPolicy({ policy }: { policy?: RentalCancellationPolicy }) {
  const definition = getRentalCancellationPolicy(policy)

  return (
    <section aria-labelledby="vehicle-cancellation-policy-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-xl" id="vehicle-cancellation-policy-heading">
          Cancellation policy
        </h2>
        <span className="text-muted-foreground text-sm">{definition.label}</span>
      </div>
      <dl className="divide-y text-sm">
        {definition.tiers.map((tier, index) => {
          const previousMinimum = definition.tiers[index - 1]?.minimumCalendarDays
          let timing: string
          if (tier.minimumCalendarDays !== null) {
            timing = previousMinimum
              ? `${tier.minimumCalendarDays}–${previousMinimum - 1} calendar days before pickup`
              : `${tier.minimumCalendarDays}+ calendar days before pickup`
          } else {
            timing =
              previousMinimum === 1
                ? "On the pickup date or later"
                : `Fewer than ${previousMinimum} calendar days before pickup`
          }
          return (
            <div
              className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              key={tier.policy}
            >
              <dt className="min-w-0 text-muted-foreground">{timing}</dt>
              <dd className="shrink-0 font-medium">{tier.percentage}% refund</dd>
            </div>
          )
        })}
      </dl>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Timing is based on calendar dates. The final refund also depends on the reservation and
        payment state.
      </p>
    </section>
  )
}
