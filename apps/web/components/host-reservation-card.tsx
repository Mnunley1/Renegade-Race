"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import { AlertTriangle, Car, Clock, MessageSquare } from "lucide-react"
import Link from "next/link"
import type { Ref } from "react"
import Image from "@/components/public-image"
import { RentalQuoteSummary } from "@/components/rental-quote-summary"
import { RentalSettlementNotice } from "@/components/rental-settlement-notice"
import { formatDateForDisplay } from "@/lib/date-utils"
import { r2Url } from "@/lib/r2-url"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

type HighlightProps = {
  isHighlighted?: boolean
  highlightedRef?: Ref<HTMLDivElement>
}

type ReservationProps = HighlightProps & {
  reservation: any
  isReturnPending: boolean
  onApprove: (id: string) => void
  onDecline: (id: string) => void
  onMessage: (id: string) => void
  busy?: boolean
}

const LONG_MESSAGE_LENGTH = 160
const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Awaiting payment",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  declined: "Declined",
}

function VehicleThumb({ imageKey, alt }: { imageKey?: string | null; alt: string }) {
  return (
    <div className="relative flex h-16 w-18 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted sm:h-20 sm:w-28">
      {imageKey ? (
        <Image
          alt={alt}
          className="object-cover"
          fallback={<Car aria-hidden="true" className="size-7 text-muted-foreground" />}
          fill
          quality={75}
          sizes="112px"
          src={r2Url(imageKey)}
        />
      ) : (
        <Car aria-label="Photo not available" className="size-7 text-muted-foreground" role="img" />
      )}
    </div>
  )
}

function ReturnPendingBadge() {
  return (
    <Badge className="gap-1.5 whitespace-normal" variant="secondary">
      <Clock aria-hidden="true" className="size-3 shrink-0" />
      Return to review
    </Badge>
  )
}

function ReservationDates({ startDate, endDate }: { startDate: string; endDate: string }) {
  return (
    <dl className="grid grid-cols-2 gap-4 rounded-lg bg-muted/40 p-3 text-sm">
      <div className="min-w-0">
        <dt className="text-muted-foreground text-xs">Pickup</dt>
        <dd className="mt-1 break-words font-medium">{formatDateForDisplay(startDate)}</dd>
      </div>
      <div className="min-w-0">
        <dt className="text-muted-foreground text-xs">Return</dt>
        <dd className="mt-1 break-words font-medium">{formatDateForDisplay(endDate)}</dd>
      </div>
    </dl>
  )
}

function RenterMessage({ message }: { message: string }) {
  const content = (
    <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm leading-relaxed">
      {message}
    </p>
  )
  if (message.length > LONG_MESSAGE_LENGTH)
    return (
      <details className="rounded-lg border px-3 pb-3">
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-sm">
          Renter message
        </summary>
        {content}
      </details>
    )
  return (
    <div className="space-y-1">
      <p className="font-medium text-xs">Renter message</p>
      {content}
    </div>
  )
}

function titleForVehicle(vehicle: any) {
  if (!vehicle) return "Vehicle details unavailable"
  return formatVehicleTitle({
    year: vehicle.year,
    make: vehicle.make || "",
    model: vehicle.model || "",
  }).trim()
}

function primaryImageKey(vehicle: any) {
  return (
    vehicle?.images?.find((image: { isPrimary?: boolean }) => image.isPrimary)?.r2Key ||
    vehicle?.images?.[0]?.r2Key
  )
}

export function HostReservationCard({
  reservation,
  isReturnPending,
  onApprove,
  onDecline,
  onMessage,
  busy = false,
  isHighlighted = false,
  highlightedRef,
}: ReservationProps) {
  const name = titleForVehicle(reservation.vehicle)
  const status = reservation.status
  const needsReview =
    status === "approved" &&
    (reservation.paymentStatus === "paid" || reservation.paymentStatus === "partially_refunded")
  const canMessage = Boolean(reservation.renterId && reservation.vehicleId)

  return (
    <Card
      className={cn(
        "overflow-hidden rounded-xl py-0 shadow-none",
        isHighlighted && "scroll-mt-24 ring-2 ring-primary/50 focus:outline-none"
      )}
      data-highlighted={isHighlighted || undefined}
      id={`reservation-${reservation._id}`}
      ref={isHighlighted ? highlightedRef : undefined}
      tabIndex={isHighlighted ? -1 : undefined}
    >
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[7rem_minmax(0,1fr)_auto] sm:gap-4">
          <VehicleThumb alt={name} imageKey={primaryImageKey(reservation.vehicle)} />
          <div className="min-w-0">
            <h2 className="break-words font-semibold text-lg leading-snug tracking-tight sm:text-xl">
              {name}
            </h2>
            <p className="mt-1 break-words text-muted-foreground text-sm">
              {reservation.renter?.name || "Unknown renter"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {needsReview ? (
                <Badge>Needs review</Badge>
              ) : (
                STATUS_LABELS[status] && (
                  <Badge
                    className="whitespace-normal"
                    variant={
                      status === "cancelled" || status === "declined" ? "destructive" : "secondary"
                    }
                  >
                    {STATUS_LABELS[status]}
                  </Badge>
                )
              )}
              {isReturnPending && <ReturnPendingBadge />}
            </div>
          </div>
          <div className="col-span-2 flex min-w-0 flex-wrap items-baseline justify-between gap-2 border-t pt-3 sm:col-span-1 sm:block sm:border-0 sm:pt-0 sm:text-right">
            <p className="text-muted-foreground text-xs">Rental subtotal</p>
            <p className="break-words font-semibold text-xl tracking-tight sm:mt-1">
              {formatRentalUsd(reservation.totalAmount || 0)}
            </p>
          </div>
        </div>
        <ReservationDates endDate={reservation.endDate} startDate={reservation.startDate} />
        {reservation.renterMessage && <RenterMessage message={reservation.renterMessage} />}
        {(status === "pending" || status === "approved") && (
          <div className="rounded-lg border p-3">
            <RentalQuoteSummary quote={reservation} />
          </div>
        )}
        {needsReview && (
          <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm leading-relaxed">
            Payment received; booking needs review. Contact support to resolve the booking before
            confirming plans with the renter.
          </p>
        )}
        <RentalSettlementNotice
          participantId={reservation.ownerId}
          participantRole="host"
          reservationId={reservation._id}
        />
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          {needsReview && (
            <Button asChild className="min-h-11" size="sm">
              <Link href="/contact">Contact Support</Link>
            </Button>
          )}
          {status === "pending" && (
            <>
              <Button
                className="min-h-11"
                disabled={busy}
                onClick={() => onApprove(reservation._id)}
                size="sm"
              >
                Approve
              </Button>
              <Button
                className="min-h-11"
                disabled={busy}
                onClick={() => onDecline(reservation._id)}
                size="sm"
                variant="outline"
              >
                Decline
              </Button>
            </>
          )}
          {status === "confirmed" && isReturnPending && (
            <Button asChild className="min-h-11" size="sm">
              <Link href={`/host/returns/${reservation._id}`}>Review return</Link>
            </Button>
          )}
          {status === "completed" && (
            <>
              <Button asChild className="min-h-11" size="sm" variant="outline">
                <Link href={`/host/returns/${reservation._id}`}>Review return</Link>
              </Button>
              <Button asChild className="min-h-11" size="sm" variant="outline">
                <Link href={`/host/damage-claim/${reservation._id}`}>
                  <AlertTriangle aria-hidden="true" className="mr-2 size-4" />
                  Report damage
                </Link>
              </Button>
            </>
          )}
          {(status === "pending" || status === "approved" || status === "confirmed") && (
            <Button
              className="min-h-11"
              disabled={busy || !canMessage}
              onClick={() => onMessage(reservation._id)}
              size="sm"
              variant="ghost"
            >
              <MessageSquare aria-hidden="true" className="mr-2 size-4" />
              Message
            </Button>
          )}
          <Button asChild className="min-h-11" size="sm" variant="ghost">
            <Link href={`/host/vehicles/${reservation.vehicleId}`}>View vehicle</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function HostReturnCard({
  completion,
  isHighlighted = false,
  highlightedRef,
}: HighlightProps & { completion: any }) {
  const reservation = completion.reservation
  if (!reservation) return null
  const name = titleForVehicle(completion.vehicle)
  return (
    <Card
      className={cn(
        "rounded-xl py-0 shadow-none",
        isHighlighted && "scroll-mt-24 ring-2 ring-primary/50 focus:outline-none"
      )}
      data-highlighted={isHighlighted || undefined}
      id={`reservation-${reservation._id}`}
      ref={isHighlighted ? highlightedRef : undefined}
      tabIndex={isHighlighted ? -1 : undefined}
    >
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          <VehicleThumb alt={name} imageKey={primaryImageKey(completion.vehicle)} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words font-semibold text-lg leading-snug tracking-tight sm:text-xl">
              {name}
            </h2>
            <p className="mt-1 break-words text-muted-foreground text-sm">
              {completion.renter?.name || "Unknown renter"}
            </p>
            <div className="mt-2">
              <ReturnPendingBadge />
            </div>
          </div>
        </div>
        <ReservationDates endDate={reservation.endDate} startDate={reservation.startDate} />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {typeof reservation.totalAmount === "number" && (
            <div>
              <p className="text-muted-foreground text-xs">Rental subtotal</p>
              <p className="mt-1 font-semibold text-xl">
                {formatRentalUsd(reservation.totalAmount)}
              </p>
            </div>
          )}
          <Button asChild className="min-h-11" size="sm">
            <Link href={`/host/returns/${reservation._id}`}>Review return</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
