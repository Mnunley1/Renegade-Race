"use client"

import { useUser } from "@clerk/nextjs"
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js"
import { loadStripe, type StripeElementsOptions } from "@stripe/stripe-js"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Separator } from "@workspace/ui/components/separator"
import { useAction, useQuery } from "convex/react"
import { Calendar, Clock, Loader2, MapPin } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useRef, useState } from "react"
import Image from "@/components/public-image"
import { RentalQuoteSummary } from "@/components/rental-quote-summary"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { r2Url } from "@/lib/r2-url"
import {
  formatRentalUsd,
  getRentalPayoutHoldError,
  getRentalQuoteError,
  isTerminalRentalPaymentError,
  isValidRentalCardQuote,
} from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "")

function PaymentForm({
  reservationId,
  listingAmountCents,
  processingFeeCents,
  chargeAmountCents,
}: {
  reservationId: string
  listingAmountCents: number
  processingFeeCents: number
  chargeAmountCents: number
}) {
  const stripe = useStripe()
  const elements = useElements()
  const router = useRouter()

  const [isProcessing, setIsProcessing] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!(stripe && elements) || inFlight.current) {
      return
    }

    inFlight.current = true
    setIsProcessing(true)
    setError(null)

    try {
      const { error: submitError } = await elements.submit()
      if (submitError) {
        setError(submitError.message || "Payment failed")
        inFlight.current = false
        setIsProcessing(false)
        return
      }

      const { error: confirmError } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/checkout/success?reservationId=${reservationId}`,
        },
        redirect: "if_required",
      })

      if (confirmError) {
        setError(confirmError.message || "Payment failed")
        inFlight.current = false
        setIsProcessing(false)
      } else {
        router.push(`/checkout/success?reservationId=${reservationId}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed")
      inFlight.current = false
      setIsProcessing(false)
    }
  }

  return (
    <form className="space-y-6" onSubmit={handleSubmit}>
      <div className="rounded-lg border bg-muted/50 p-4">
        <h3 className="mb-4 font-semibold text-lg">Payment Details</h3>
        <PaymentElement />
      </div>

      {error && (
        <div className="rounded-lg border border-destructive bg-destructive/10 p-3 text-destructive text-sm">
          {error}
        </div>
      )}

      <div className="space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Rental subtotal</span>
          <span className="font-medium">{formatRentalUsd(listingAmountCents)}</span>
        </div>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Card processing fee</span>
          <span className="font-medium">{formatRentalUsd(processingFeeCents)}</span>
        </div>
        <Separator />
        <div className="flex items-center justify-between">
          <span className="font-semibold text-lg">Total due</span>
          <span className="font-bold text-2xl">{formatRentalUsd(chargeAmountCents)}</span>
        </div>
      </div>

      <Button className="w-full" disabled={!stripe || isProcessing} size="lg" type="submit">
        {isProcessing ? (
          <>
            <Loader2 className="mr-2 size-4 animate-spin" />
            Processing...
          </>
        ) : (
          `Pay ${formatRentalUsd(chargeAmountCents)}`
        )}
      </Button>
    </form>
  )
}

function PayPageContent() {
  const searchParams = useSearchParams()
  const { isSignedIn, user } = useUser()
  const reservationId = searchParams.get("reservationId")

  const reservation = useQuery(
    api.reservations.getById,
    reservationId ? { id: reservationId as Id<"reservations"> } : "skip"
  )

  const createPaymentIntent = useAction(api.stripe.createPaymentIntent)

  const [retry, setRetry] = useState(0)
  const bookingId = reservation?._id
  const subtotal = reservation?.totalAmount
  const needsReview =
    reservation?.status === "approved" &&
    (reservation.paymentStatus === "paid" || reservation.paymentStatus === "partially_refunded")
  // A refreshed query object or an initialization failure must not retry a charge.
  const paymentKey =
    isSignedIn && reservation?.status === "approved" && !needsReview
      ? JSON.stringify([
          user?.id,
          bookingId,
          reservation.status,
          reservation.paymentStatus ?? "pending",
          reservation.approvedAt,
          reservation.startDate,
          reservation.endDate,
          reservation.dailyRate,
          reservation.totalDays,
          reservation.addOns,
          subtotal,
          reservation.quoteVersion,
          retry,
        ])
      : null
  const attempt = useRef<{
    key: string
    promise: ReturnType<typeof createPaymentIntent>
  } | null>(null)
  const [initialization, setInitialization] = useState<{
    key: string
    result?: Awaited<ReturnType<typeof createPaymentIntent>>
    error?: string
    terminalAttempt?: boolean
    payoutSetupPending?: boolean
  } | null>(null)
  const current = initialization?.key === paymentKey ? initialization : null
  const clientSecret = current?.result?.clientSecret ?? null
  const processingFeeCents = current?.result?.processingFee ?? 0
  const chargeAmountCents = current?.result?.chargeAmount ?? 0
  const error = current?.error ?? null
  const isCreatingPayment = !!paymentKey && !current

  // Calculate time remaining for payment deadline
  const getTimeRemaining = () => {
    if (!reservation?.approvedAt) return null
    const deadline = reservation.approvedAt + 48 * 60 * 60 * 1000
    const remaining = deadline - Date.now()
    if (remaining <= 0) return null

    const hours = Math.floor(remaining / (1000 * 60 * 60))
    const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))
    return { hours, minutes }
  }

  const timeRemaining = getTimeRemaining()

  useEffect(() => {
    if (!(paymentKey && bookingId) || subtotal === undefined) {
      attempt.current = null
      setInitialization(null)
      return
    }
    // Reuse the in-flight promise when React StrictMode replays the effect.
    if (attempt.current?.key !== paymentKey) {
      setInitialization(null)
      attempt.current = {
        key: paymentKey,
        promise: Promise.resolve().then(() =>
          createPaymentIntent({ reservationId: bookingId, amount: subtotal })
        ),
      }
    }
    let active = true
    attempt.current.promise.then(
      (result) => {
        if (!active) return
        if (!isValidRentalCardQuote(subtotal, result)) {
          setInitialization({
            key: paymentKey,
            error:
              "Payment totals and card processing fee could not be verified. Refresh and try again.",
          })
          return
        }
        setInitialization({ key: paymentKey, result })
      },
      (err: unknown) => {
        if (active) {
          setInitialization({
            key: paymentKey,
            terminalAttempt: isTerminalRentalPaymentError(err),
            payoutSetupPending: getRentalPayoutHoldError(err) !== null,
            error:
              getRentalPayoutHoldError(err) ??
              getRentalQuoteError(err) ??
              (err instanceof Error ? err.message : "Failed to initialize payment"),
          })
        }
      }
    )
    return () => {
      active = false
    }
  }, [paymentKey, bookingId, subtotal, createPaymentIntent])

  if (!reservationId) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <Card>
          <CardContent className="py-12 text-center">
            <h2 className="mb-2 font-bold text-2xl">Invalid Request</h2>
            <p className="mb-6 text-muted-foreground">Reservation ID is missing</p>
            <Button asChild>
              <Link href="/trips">View My Trips</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!reservation) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-center">
            <div className="mb-4 flex justify-center">
              <div className="size-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
            <p className="font-medium text-lg text-muted-foreground">Loading reservation...</p>
          </div>
        </div>
      </div>
    )
  }

  if (needsReview) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <Card>
          <CardContent className="space-y-4 py-12 text-center">
            <h2 className="font-bold text-2xl">Payment received; booking needs review</h2>
            <p>
              Your payment was received, but your booking could not be confirmed. Contact support to
              resolve the booking. Do not submit another payment.
            </p>
            <div className="flex justify-center gap-4">
              <Button asChild>
                <Link href="/contact">Contact Support</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/trips">View My Trips</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (reservation.status !== "approved") {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <Card>
          <CardContent className="py-12 text-center">
            <h2 className="mb-2 font-bold text-2xl">Payment Not Available</h2>
            <p className="mb-6 text-muted-foreground">
              {reservation.status === "confirmed"
                ? "This reservation has already been paid."
                : reservation.status === "cancelled"
                  ? "This reservation has been cancelled."
                  : reservation.status === "pending"
                    ? "This reservation is still awaiting host approval."
                    : "This reservation is not available for payment."}
            </p>
            <Button asChild>
              <Link href="/trips">View My Trips</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (current?.terminalAttempt) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <Card>
          <CardContent className="space-y-4 py-12 text-center">
            <h2 className="font-bold text-2xl">A new rental request is needed</h2>
            <p role="alert">
              This payment attempt was canceled or its checkout expired and cannot be reused. Open
              My Trips to cancel this unpaid booking, then return to the vehicle and send a fresh
              request for host approval. Your payment history will be kept.
            </p>
            <Button asChild>
              <Link href="/trips">Manage unpaid booking in My Trips</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const vehicle = reservation.vehicle
  const vehicleImages = (vehicle as any)?.images as
    | Array<{ isPrimary: boolean; imageUrl?: string; r2Key?: string }>
    | undefined
  const primaryImageData = vehicleImages?.find((img) => img.isPrimary) || vehicleImages?.[0]
  const primaryImage = (r2Url(primaryImageData?.r2Key) ?? primaryImageData?.imageUrl) || ""

  const formatTimeForDisplay = (time24: string) => {
    const [hours, minutes] = time24.split(":")
    if (!(hours && minutes)) return time24
    const hour = Number.parseInt(hours, 10)
    const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour
    const ampm = hour < 12 ? "AM" : "PM"
    return `${hour12}:${minutes} ${ampm}`
  }

  const options: StripeElementsOptions | null = clientSecret
    ? {
        clientSecret,
        appearance: {
          theme: "stripe",
        },
      }
    : null

  return (
    <div className="container mx-auto w-full min-w-0 max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="mb-8 break-words font-bold text-3xl sm:text-4xl">Complete Payment</h1>

      {timeRemaining && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/50">
          <p className="font-medium text-amber-900 dark:text-amber-100">
            Payment deadline: {timeRemaining.hours}h {timeRemaining.minutes}m remaining
          </p>
          <p className="text-amber-800 text-sm dark:text-amber-200">
            Complete payment before the deadline or your reservation will be automatically
            cancelled.
          </p>
        </div>
      )}

      <div className="grid min-w-0 gap-6 lg:grid-cols-5 lg:gap-8">
        <div className="min-w-0 space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle>Reservation Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {vehicle && (
                <div className="flex gap-4">
                  {primaryImage && primaryImage.trim() !== "" ? (
                    <div className="relative h-20 w-24 shrink-0 overflow-hidden rounded-lg sm:h-24 sm:w-40">
                      <Image
                        alt={formatVehicleTitle(vehicle)}
                        className="object-cover"
                        fill
                        sizes="160px"
                        src={primaryImage}
                      />
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-lg">{formatVehicleTitle(vehicle)}</h3>
                    {vehicle.address && (
                      <p className="flex items-center gap-1 text-muted-foreground text-sm">
                        <MapPin className="size-3" />
                        {vehicle.address.city}, {vehicle.address.state}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <Separator />

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="size-4 text-muted-foreground" />
                    <span className="text-sm">Rental Period</span>
                  </div>
                  <div className="text-right">
                    <p className="font-medium text-sm">
                      {formatDateForDisplay(reservation.startDate)} -{" "}
                      {formatDateForDisplay(reservation.endDate)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {reservation.totalDays} {reservation.totalDays === 1 ? "day" : "days"}
                    </p>
                  </div>
                </div>

                {reservation.pickupTime && (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Clock className="size-4 text-muted-foreground" />
                      <span className="text-sm">Pickup</span>
                    </div>
                    <span className="text-sm">{formatTimeForDisplay(reservation.pickupTime)}</span>
                  </div>
                )}

                {reservation.dropoffTime && (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Clock className="size-4 text-muted-foreground" />
                      <span className="text-sm">Dropoff</span>
                    </div>
                    <span className="text-sm">{formatTimeForDisplay(reservation.dropoffTime)}</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payment Information</CardTitle>
            </CardHeader>
            <CardContent>
              {error && (
                <div
                  className="mb-4 space-y-3 rounded-lg border border-destructive bg-destructive/10 p-3 text-sm"
                  role="alert"
                >
                  <p className="text-destructive">{error}</p>
                  {!current?.payoutSetupPending && (
                    <p>
                      If this booking's quote cannot be verified, submit a new rental request for
                      host approval. Your saved quote will not be replaced automatically.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => setRetry((value) => value + 1)} variant="outline">
                      {current?.payoutSetupPending ? "Check payment availability" : "Retry payment"}
                    </Button>
                    <Button asChild variant="outline">
                      <Link href="/trips">View My Trips</Link>
                    </Button>
                    {!current?.payoutSetupPending && reservation.vehicleId && (
                      <Button asChild variant="outline">
                        <Link href={`/vehicles/${reservation.vehicleId}`}>Start a new request</Link>
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {isCreatingPayment && (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="mr-2 size-6 animate-spin" />
                  <span className="text-muted-foreground">Initializing payment...</span>
                </div>
              )}

              {options && (
                <Elements key={clientSecret} options={options} stripe={stripePromise}>
                  <PaymentForm
                    chargeAmountCents={chargeAmountCents}
                    listingAmountCents={reservation.totalAmount || 0}
                    processingFeeCents={processingFeeCents}
                    reservationId={reservationId!}
                  />
                </Elements>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 lg:col-span-2">
          <Card className="lg:sticky lg:top-24">
            <CardHeader>
              <CardTitle>Order Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <RentalQuoteSummary quote={reservation} />
                <div className="flex justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">Card processing fee</span>
                  <span>
                    {clientSecret
                      ? formatRentalUsd(processingFeeCents)
                      : error
                        ? "Unavailable"
                        : "Calculating…"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold">Total due</span>
                  <span className="font-bold text-lg">
                    {clientSecret
                      ? formatRentalUsd(chargeAmountCents)
                      : error
                        ? "Unavailable"
                        : "Calculating…"}
                  </span>
                </div>
                <p className="text-muted-foreground text-xs">
                  Card processing is paid by the renter. The host's Renegade fee is taken from the
                  rental total, not added here.
                </p>
              </div>

              {reservation.pickupTime && (
                <div className="rounded-lg border bg-muted/50 p-4">
                  <h4 className="mb-2 font-semibold text-sm">Pickup Details</h4>
                  <p className="text-muted-foreground text-sm">
                    {formatDateForDisplay(reservation.startDate)} at{" "}
                    {formatTimeForDisplay(reservation.pickupTime)}
                  </p>
                </div>
              )}

              {reservation.dropoffTime && (
                <div className="rounded-lg border bg-muted/50 p-4">
                  <h4 className="mb-2 font-semibold text-sm">Dropoff Details</h4>
                  <p className="text-muted-foreground text-sm">
                    {formatDateForDisplay(reservation.endDate)} at{" "}
                    {formatTimeForDisplay(reservation.dropoffTime)}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

export default function PayPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
          <div className="flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
              <div className="mb-4 flex justify-center">
                <div className="size-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
              </div>
              <p className="font-medium text-lg text-muted-foreground">Loading...</p>
            </div>
          </div>
        </div>
      }
    >
      <PayPageContent />
    </Suspense>
  )
}
