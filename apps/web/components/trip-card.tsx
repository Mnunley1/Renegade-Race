"use client"

import { api } from "@renegade/backend/convex/_generated/api"
import type { Id } from "@renegade/backend/convex/_generated/dataModel"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@workspace/ui/components/alert-dialog"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import { useMutation, useQuery } from "convex/react"
import { AlertTriangle, Car, ChevronRight, CreditCard, XCircle } from "lucide-react"
import Link from "next/link"
import type { ComponentProps } from "react"
import { useState } from "react"
import { toast } from "sonner"
import Image from "@/components/public-image"
import { RentalPaymentSummary, useRentalPayment } from "@/components/rental-payment-summary"
import { RentalSettlementNotice } from "@/components/rental-settlement-notice"
import { StatusBadge } from "@/components/status-badge"
import { formatDateForDisplay } from "@/lib/date-utils"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

interface TripCardProps extends ComponentProps<"div"> {
  paymentStatus?: string
  paymentId?: string
  renterId?: string
  cancellationPolicy?: "flexible" | "moderate" | "strict"
  reservationId: string
  vehicleId: string
  vehicleName: string
  vehicleImage: string
  vehicleYear: number
  vehicleMake: string
  vehicleModel: string
  location: string
  startDate: string
  endDate: string
  pickupTime?: string
  dropoffTime?: string
  totalDays: number
  dailyRate: number
  totalAmount: number
  status: "pending" | "approved" | "confirmed" | "cancelled" | "completed" | "declined"
  addOns?: Array<{ name: string; price: number; description?: string }>
}

function formatDate(dateString: string): string {
  return formatDateForDisplay(dateString)
}

function formatTime(timeString?: string): string {
  if (!timeString) return ""
  const [hours, minutes] = timeString.split(":")
  const hour = Number.parseInt(hours ?? "0", 10)
  const period = hour >= 12 ? "PM" : "AM"
  const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour
  return `${displayHour}:${minutes} ${period}`
}

// Presentation estimate only. Settlement and pending/prior refunds are checked
// authoritatively by the server when cancellation is processed.
function refundPercentage(startDate: string, policy: "flexible" | "moderate" | "strict") {
  const now = new Date()
  const start = new Date(`${startDate}T00:00:00`)
  if (Number.isNaN(start.getTime())) return 0
  now.setHours(0, 0, 0, 0)
  start.setHours(0, 0, 0, 0)
  const days = Math.ceil((start.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
  if (policy === "flexible") return days >= 1 ? 100 : 50
  if (policy === "strict") return days >= 14 ? 100 : days >= 7 ? 50 : 0
  return days >= 7 ? 100 : days >= 2 ? 50 : 0
}

export function TripCard({
  paymentStatus,
  paymentId,
  renterId,
  cancellationPolicy = "moderate",
  reservationId,
  vehicleId,
  vehicleName,
  vehicleImage,
  vehicleYear,
  vehicleMake,
  vehicleModel,
  location,
  startDate,
  endDate,
  pickupTime,
  dropoffTime,
  totalDays,
  dailyRate,
  totalAmount,
  status,
  addOns,
  className,
  ...props
}: TripCardProps) {
  const [isCancelling, setIsCancelling] = useState(false)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const cancelReservation = useMutation(api.reservations.cancel)

  // Query damage invoices for completed reservations
  const damageInvoices = useQuery(
    api.damageInvoices.getByReservation,
    status === "completed" ? { reservationId: reservationId as Id<"reservations"> } : "skip"
  )

  // Find the most relevant damage invoice to display
  const activeDamageInvoice = damageInvoices?.find(
    (inv: any) =>
      inv.status === "pending_review" || inv.status === "payment_pending" || inv.status === "paid"
  )

  const needsReview =
    status === "approved" && (paymentStatus === "paid" || paymentStatus === "partially_refunded")
  const canCancel =
    !needsReview && (status === "pending" || status === "approved" || status === "confirmed")
  const payment = useRentalPayment({ reservationId, paymentId, renterId })
  const refundablePayment =
    payment?.currency === "usd" &&
    ["succeeded", "partially_refunded", "refunded"].includes(payment.status)
      ? payment
      : null
  const refundEstimate = refundablePayment
    ? Math.max(
        0,
        Math.round(
          (refundablePayment.amount * refundPercentage(startDate, cancellationPolicy)) / 100
        ) - (refundablePayment.refundAmount ?? 0)
      )
    : null

  const handleCancel = async () => {
    if (!canCancel) return

    setIsCancelling(true)
    try {
      await cancelReservation({
        reservationId: reservationId as Id<"reservations">,
        cancellationReason: "Cancelled by renter",
      })
      toast.success("Reservation cancelled successfully")
      setIsDialogOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to cancel reservation")
    } finally {
      setIsCancelling(false)
    }
  }

  const vehicleUrl = `/vehicles/${vehicleId}`
  const isPastOrClosed = status === "completed" || status === "cancelled" || status === "declined"

  return (
    <Card
      className={cn("overflow-hidden rounded-xl border bg-card py-0 shadow-none", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-col lg:flex-row">
        <div
          className={cn(
            "relative mx-4 mt-4 shrink-0 overflow-hidden rounded-lg bg-muted lg:mr-0 lg:mb-4 lg:w-44 xl:w-52",
            vehicleImage ? "h-32 sm:h-40 lg:h-36" : "h-24 lg:h-32"
          )}
        >
          {vehicleImage ? (
            <Image
              alt={vehicleName}
              className="object-cover"
              fallback={<span className="text-muted-foreground text-sm">Photo not available</span>}
              fill
              sizes="(max-width: 1023px) 100vw, 208px"
              src={vehicleImage}
            />
          ) : (
            <div className="flex h-full items-center justify-center gap-3 text-muted-foreground">
              <Car aria-hidden="true" className="size-7" />
              <span className="text-sm">Photo not available</span>
            </div>
          )}
        </div>

        <CardContent className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-48">
              <h3 className="break-words font-semibold text-xl leading-snug tracking-tight">
                {formatVehicleTitle({ year: vehicleYear, make: vehicleMake, model: vehicleModel })}
              </h3>
              {location && (
                <p className="mt-1 break-words text-muted-foreground text-sm">{location}</p>
              )}
            </div>
            {needsReview ? <Badge>Needs review</Badge> : <StatusBadge status={status} />}
          </div>

          <dl className="grid grid-cols-2 gap-4 rounded-lg bg-muted/40 p-3">
            <div className="min-w-0">
              <dt className="text-muted-foreground text-xs">Pickup</dt>
              <dd className="mt-1 break-words font-medium text-sm">
                {formatDate(startDate)}
                {pickupTime && (
                  <span className="mt-1 block font-normal text-muted-foreground">
                    {formatTime(pickupTime)}
                  </span>
                )}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground text-xs">Return</dt>
              <dd className="mt-1 break-words font-medium text-sm">
                {formatDate(endDate)}
                {dropoffTime && (
                  <span className="mt-1 block font-normal text-muted-foreground">
                    {formatTime(dropoffTime)}
                  </span>
                )}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-muted-foreground text-sm">
              {formatRentalUsd(dailyRate)}/day · {totalDays} {totalDays === 1 ? "day" : "days"}
            </p>
            <div className="min-w-0 text-right">
              <p className="text-muted-foreground text-xs">Rental subtotal</p>
              <p className="mt-1 font-semibold text-2xl tracking-tight">
                {formatRentalUsd(totalAmount)}
              </p>
            </div>
          </div>

          {/* Add-ons as quiet chips */}
          {addOns && addOns.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {addOns.slice(0, 3).map((addOn, index) => (
                <Badge
                  className="max-w-full whitespace-normal break-words rounded-md border-transparent bg-muted font-normal text-muted-foreground"
                  key={index}
                  variant="secondary"
                >
                  {addOn.name}
                </Badge>
              ))}
              {addOns.length > 3 && (
                <Badge
                  className="max-w-full whitespace-normal break-words rounded-md border-transparent bg-muted font-normal text-muted-foreground"
                  variant="secondary"
                >
                  +{addOns.length - 3}
                </Badge>
              )}
            </div>
          )}

          {/* Damage invoice status (completed only) */}
          {status === "completed" && activeDamageInvoice && (
            <div className="rounded-lg border p-3">
              {activeDamageInvoice.status === "pending_review" && (
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-yellow-700 dark:text-yellow-400">
                  <AlertTriangle className="size-4 shrink-0" />
                  <span className="font-medium">Damage claim filed</span>
                  <span className="ml-auto text-muted-foreground">
                    {formatRentalUsd(activeDamageInvoice.amount)}
                  </span>
                </div>
              )}
              {activeDamageInvoice.status === "payment_pending" && (
                <div className="space-y-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-orange-700 text-sm dark:text-orange-400">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span className="font-medium">Damage payment required</span>
                    <span className="ml-auto font-bold">
                      {formatRentalUsd(activeDamageInvoice.amount)}
                    </span>
                  </div>
                  {activeDamageInvoice.stripeCheckoutUrl && (
                    <Button asChild className="min-h-11 w-full" size="sm" variant="destructive">
                      <a href={activeDamageInvoice.stripeCheckoutUrl}>
                        <CreditCard className="mr-2 size-4" />
                        Pay now
                      </a>
                    </Button>
                  )}
                </div>
              )}
              {activeDamageInvoice.status === "paid" && (
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-green-700 text-sm dark:text-green-400">
                  <AlertTriangle className="size-4 shrink-0" />
                  <span className="font-medium">Damage charge paid</span>
                  <span className="ml-auto text-muted-foreground">
                    {formatRentalUsd(activeDamageInvoice.amount)}
                  </span>
                </div>
              )}
            </div>
          )}

          <RentalPaymentSummary
            paymentId={paymentId}
            renterId={renterId}
            reservationId={reservationId}
          />
          <RentalSettlementNotice
            participantId={renterId}
            participantRole="renter"
            reservationId={reservationId}
          />

          {needsReview && (
            <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm leading-relaxed">
              Payment received; booking needs review. Contact support to resolve the booking. Do not
              submit another payment.
            </p>
          )}

          {/* Actions */}
          <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-4 [&>a]:min-h-11">
            {needsReview && (
              <Button asChild size="sm">
                <Link href="/contact">Contact Support</Link>
              </Button>
            )}
            {status === "approved" && !needsReview && (
              <Button asChild size="sm">
                <Link href={`/checkout/pay?reservationId=${reservationId}`}>
                  <CreditCard className="mr-2 size-4" />
                  Pay now
                </Link>
              </Button>
            )}
            {status === "completed" && (
              <Button asChild size="sm">
                <Link href={`/trips/review/${reservationId}`}>Write a review</Link>
              </Button>
            )}
            {status === "confirmed" && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/trips/return/${reservationId}`}>Return vehicle</Link>
              </Button>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href={vehicleUrl}>
                {isPastOrClosed ? "Book again" : "View details"}
                <ChevronRight className="ml-1.5 size-4" />
              </Link>
            </Button>
            {status === "completed" && (
              <Button asChild className="text-muted-foreground" size="sm" variant="ghost">
                <Link href={`/trips/dispute/${reservationId}`}>File dispute</Link>
              </Button>
            )}

            {/* Cancel — quiet, with refund-aware confirmation */}
            {canCancel && (
              <AlertDialog onOpenChange={setIsDialogOpen} open={isDialogOpen}>
                <AlertDialogTrigger asChild>
                  <Button
                    className="ml-auto min-h-11 text-destructive hover:text-destructive"
                    size="sm"
                    variant="ghost"
                  >
                    <XCircle className="mr-1.5 size-4" />
                    Cancel
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent onClick={(e) => e.stopPropagation()}>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Cancel Reservation?</AlertDialogTitle>
                    <AlertDialogDescription asChild>
                      <div className="space-y-4">
                        <p>
                          Are you sure you want to cancel your reservation for{" "}
                          <span className="font-medium text-foreground">
                            {formatVehicleTitle({
                              year: vehicleYear,
                              make: vehicleMake,
                              model: vehicleModel,
                            })}
                          </span>
                          ?
                        </p>

                        {status === "confirmed" && (
                          <div className="rounded-lg border bg-muted/50 p-4">
                            <div className="font-medium text-foreground text-sm">
                              Estimated rental refund
                            </div>
                            <p className="mt-2 text-sm">
                              {refundEstimate === null
                                ? "Refund estimate unavailable."
                                : formatRentalUsd(refundEstimate)}
                            </p>
                            <p className="mt-1 text-muted-foreground text-xs">
                              Based on the {cancellationPolicy} cancellation policy and paid rental
                              subtotal. Card processing fees are excluded. Prior refunds reduce this
                              estimate; the final refund is confirmed after cancellation and
                              settlement.
                            </p>
                          </div>
                        )}

                        <p className="text-muted-foreground text-xs">
                          This action cannot be undone.
                        </p>
                      </div>
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11" disabled={isCancelling}>
                      Keep Reservation
                    </AlertDialogCancel>
                    <AlertDialogAction
                      className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      disabled={isCancelling}
                      onClick={handleCancel}
                    >
                      {isCancelling ? "Cancelling..." : "Yes, Cancel Reservation"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </CardContent>
      </div>
    </Card>
  )
}
