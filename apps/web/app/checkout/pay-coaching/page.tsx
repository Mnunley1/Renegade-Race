"use client"

import { useUser } from "@clerk/nextjs"
import { grossUpForStripeCardFees } from "@renegade/backend/convex/pricing"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { useAction } from "convex/react"
import { ArrowLeft, Calendar, Clock, Loader2, MapPin, ShieldCheck } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import { formatRentalUsd } from "@/lib/rental-checkout"

const QUOTE_ERROR = "This payment quote could not be verified. Refresh the page before continuing."
function validQuote(
  quote: {
    totalAmount: number
    processingFee?: number
    chargeAmount?: number
    cardFeeQuoteVersion?: number
    bookingId?: string
  },
  bookingId: string
) {
  if (quote.bookingId !== undefined && quote.bookingId !== bookingId) return false
  if (!Number.isSafeInteger(quote.totalAmount) || quote.totalAmount <= 0) return false
  if (quote.cardFeeQuoteVersion === undefined) {
    return Number.isSafeInteger(grossUpForStripeCardFees(quote.totalAmount))
  }
  if (quote.cardFeeQuoteVersion !== 1) return false
  return (
    Number.isSafeInteger(quote.processingFee) &&
    typeof quote.processingFee === "number" &&
    quote.processingFee > 0 &&
    Number.isSafeInteger(quote.chargeAmount) &&
    typeof quote.chargeAmount === "number" &&
    quote.chargeAmount > 0 &&
    quote.totalAmount + quote.processingFee === quote.chargeAmount
  )
}

function PayCoachingInner() {
  const searchParams = useSearchParams()
  const bookingIdParam = searchParams.get("bookingId")
  const router = useRouter()
  const { isLoaded, isSignedIn, user } = useUser()
  const scope = isLoaded && isSignedIn && user ? `${user.id}:${bookingIdParam}` : null
  const currentScope = useRef(scope)
  currentScope.current = scope
  const paymentInFlight = useRef<string | null>(null)
  const [loadedScope, setLoadedScope] = useState<string | null>(null)

  const fetchBooking = useAction(api.coachingPayments.getBookingForCheckout)
  const createCheckout = useAction(api.coachingPayments.createCheckoutSession)

  const [summary, setSummary] = useState<{
    bookingId?: string
    coachName: string
    coachProfileId: Id<"coachProfiles">
    sessionLabel: string
    startDate: string
    endDate: string
    startTime?: string
    totalAmount: number
    processingFee?: number
    chargeAmount?: number
    cardFeeQuoteVersion?: 1
    eventName?: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [redirecting, setRedirecting] = useState(false)

  useEffect(() => {
    currentScope.current = scope
    let active = true
    setLoading(true)
    setError(null)
    setSummary(null)
    setRedirecting(false)
    paymentInFlight.current = null
    if (!isLoaded) return
    if (!isSignedIn) {
      router.push(
        `/sign-in?redirect_url=${encodeURIComponent(`/checkout/pay-coaching?bookingId=${bookingIdParam}`)}`
      )
      return
    }
    if (!bookingIdParam) {
      setError("Missing booking ID")
      setLoading(false)
      setLoadedScope(scope)
      return
    }
    fetchBooking({ bookingId: bookingIdParam as Id<"coachingBookings"> })
      .then((res) => {
        if (!active || currentScope.current !== scope) return
        if (res) {
          if (!validQuote(res, bookingIdParam)) {
            setError(QUOTE_ERROR)
            return
          }
          setSummary(res)
        } else {
          setError("This booking couldn't be loaded")
        }
      })
      .catch((err) => {
        if (!active || currentScope.current !== scope) return
        setError(err instanceof Error ? err.message : "Failed to load booking")
      })
      .finally(() => {
        if (!active || currentScope.current !== scope) return
        setLoadedScope(scope)
        setLoading(false)
      })
    return () => {
      active = false
      currentScope.current = null
    }
  }, [bookingIdParam, fetchBooking, isLoaded, isSignedIn, router, scope])

  const handlePay = async () => {
    if (!(bookingIdParam && scope && summary) || loadedScope !== scope || paymentInFlight.current)
      return
    if (!validQuote(summary, bookingIdParam)) {
      setError(QUOTE_ERROR)
      return
    }
    paymentInFlight.current = scope
    setRedirecting(true)
    try {
      const result = await createCheckout({
        bookingId: bookingIdParam as Id<"coachingBookings">,
        ...(summary.cardFeeQuoteVersion === 1
          ? { expectedChargeAmount: summary.chargeAmount }
          : {}),
      })
      if (currentScope.current !== scope) return
      if (result.url) {
        window.location.href = result.url
        return
      }
      toast.error("Stripe didn't return a checkout URL")
      setRedirecting(false)
    } catch (err) {
      if (currentScope.current !== scope) return
      handleErrorWithContext(err, { action: "start coaching payment" })
      setRedirecting(false)
    } finally {
      if (paymentInFlight.current === scope) paymentInFlight.current = null
    }
  }

  if (!(isLoaded && isSignedIn) || loading || loadedScope !== scope) {
    return (
      <div className="container mx-auto max-w-2xl px-4 py-16 text-center">
        <Loader2 className="mx-auto size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error || !summary) {
    return (
      <div className="container mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="break-words font-bold text-2xl">Couldn't load this booking</h1>
        <p className="mt-2 text-muted-foreground">{error || "Booking not found"}</p>
        <Button asChild className="mt-6">
          <Link href="/trips">Back to trips</Link>
        </Button>
      </div>
    )
  }

  const chargeAmount =
    summary.cardFeeQuoteVersion === 1
      ? (summary.chargeAmount as number)
      : grossUpForStripeCardFees(summary.totalAmount)
  const processingFee =
    summary.cardFeeQuoteVersion === 1
      ? (summary.processingFee as number)
      : chargeAmount - summary.totalAmount

  return (
    <div className="container mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
      <Link className="mb-4 inline-block" href={`/coaches/${summary.coachProfileId}`}>
        <Button size="sm" variant="ghost">
          <ArrowLeft className="mr-2 size-4" />
          Back to coach
        </Button>
      </Link>

      <h1 className="mb-2 break-words font-bold text-3xl tracking-tight">Complete your booking</h1>
      <p className="mb-6 text-muted-foreground">
        Pay now to confirm your session with {summary.coachName}.
      </p>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Session details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex items-center gap-2">
            <Calendar className="size-4 text-muted-foreground" />
            <span>
              {summary.startDate === summary.endDate
                ? new Date(`${summary.startDate}T00:00:00`).toLocaleDateString(undefined, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })
                : `${summary.startDate} – ${summary.endDate}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" />
            <span>
              {summary.sessionLabel}
              {summary.startTime ? ` · starts ${summary.startTime}` : ""}
            </span>
          </div>
          {summary.eventName && (
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-muted-foreground" />
              <span>{summary.eventName}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Total due</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-baseline justify-between gap-3 border-b pb-3">
            <span className="text-muted-foreground">Coaching with {summary.coachName}</span>
            <span className="shrink-0 font-semibold">{formatRentalUsd(summary.totalAmount)}</span>
          </div>
          <div className="flex items-baseline justify-between gap-3 border-b py-3">
            <span className="text-muted-foreground">Card processing fee</span>
            <span className="shrink-0 font-medium">{formatRentalUsd(processingFee)}</span>
          </div>
          <div className="flex items-baseline justify-between gap-3 pt-3">
            <span className="font-semibold">Total due</span>
            <span className="shrink-0 font-bold text-2xl">{formatRentalUsd(chargeAmount)}</span>
          </div>
          <p className="mt-3 text-muted-foreground text-xs">
            You cover the card processing fee. This total uses the standard US card rate.
            {summary.cardFeeQuoteVersion !== 1 &&
              " Review the final total on Stripe before paying."}
          </p>
        </CardContent>
      </Card>

      <Button className="w-full" disabled={redirecting} onClick={handlePay} size="lg">
        {redirecting ? (
          <Loader2 className="mr-2 size-4 animate-spin" />
        ) : (
          <ShieldCheck className="mr-2 size-4" />
        )}
        Continue to payment · {formatRentalUsd(chargeAmount)}
      </Button>
      <p className="mt-3 text-center text-muted-foreground text-xs">
        Secure payment powered by Stripe. Your card isn&apos;t charged until you complete checkout.
      </p>
    </div>
  )
}

export default function PayCoachingPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto max-w-2xl px-4 py-16 text-center">
          <Loader2 className="mx-auto size-8 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <PayCoachingInner />
    </Suspense>
  )
}
