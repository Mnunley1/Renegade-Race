"use client"

import { Checkbox } from "@workspace/ui/components/checkbox"
import { Label } from "@workspace/ui/components/label"
import { useId } from "react"
import { formatRentalUsd } from "@/lib/rental-checkout"

export function RentalPriceConfirmation({
  dailyRate,
  addOns,
  checked,
  onCheckedChange,
}: {
  dailyRate: string
  addOns: ReadonlyArray<{ name: string; price: number; priceType?: "daily" | "one-time" }>
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <section aria-label="Review legacy rental prices" className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">Review your rental prices</h3>
      <p className="text-muted-foreground text-sm">
        These prices were saved before price units were confirmed. Check the dollar amounts below
        and correct any mistakes before confirming. We will not multiply or reprice them
        automatically.
      </p>
      <dl className="space-y-1 text-sm">
        <div className="flex flex-wrap justify-between gap-2">
          <dt>Daily rate (USD)</dt>
          <dd>${dailyRate || "—"}/day</dd>
        </div>
        {addOns.map((addOn, index) => (
          <div className="flex flex-wrap justify-between gap-2" key={`${addOn.name}-${index}`}>
            <dt>{addOn.name}</dt>
            <dd>
              {formatRentalUsd(addOn.price)}
              {addOn.priceType === "daily" ? "/day" : " one-time"}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex items-start gap-3">
        <Checkbox
          checked={checked}
          id={id}
          onCheckedChange={(value) => onCheckedChange(value === true)}
        />
        <Label className="min-h-11 flex-1 leading-relaxed" htmlFor={id}>
          I confirm these daily and add-on prices are the intended USD amounts.
        </Label>
      </div>
    </section>
  )
}
