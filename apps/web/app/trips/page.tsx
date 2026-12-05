"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs"
import { useQuery } from "convex/react"
import { ArrowDownUp, CreditCard, Search, Star } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Suspense, useEffect, useMemo, useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { CoachCancelDialog } from "@/components/coach-cancel-dialog"
import { CoachReviewDialog } from "@/components/coach-review-dialog"
import { TripCard } from "@/components/trip-card"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatDateForDisplay, formatDateToISO } from "@/lib/date-utils"
import { r2Url } from "@/lib/r2-url"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

type Trip = {
  paymentStatus?: string
  paymentId?: string
  renterId: string
  cancellationPolicy?: "flexible" | "moderate" | "strict"
  reservationId: Id<"reservations">
  vehicleId: Id<"vehicles">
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

function mapReservation(res: any): Trip | null {
  const vehicle = res.vehicle
  if (!vehicle) {
    return null
  }
  const primaryImage = vehicle.images?.find((img: any) => img.isPrimary) || vehicle.images?.[0]
  return {
    reservationId: res._id,
    paymentId: res.paymentId,
    paymentStatus: res.paymentStatus,
    renterId: res.renterId,
    cancellationPolicy: vehicle.cancellationPolicy,
    vehicleId: vehicle._id,
    vehicleName: formatVehicleTitle(vehicle),
    vehicleImage: r2Url(primaryImage?.r2Key) ?? primaryImage?.imageUrl ?? "",
    vehicleYear: vehicle.year,
    vehicleMake: vehicle.make,
    vehicleModel: vehicle.model,
    location: vehicle.track?.location || vehicle.track?.name || "Location TBD",
    startDate: res.startDate,
    endDate: res.endDate,
    pickupTime: res.pickupTime,
    dropoffTime: res.dropoffTime,
    totalDays: res.totalDays,
    dailyRate: res.dailyRate,
    totalAmount: res.totalAmount,
    status: res.status,
    addOns: res.addOns,
  }
}

function SkeletonCard() {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        <div className="h-44 w-full shrink-0 animate-pulse bg-muted sm:h-auto sm:w-60 md:w-72" />
        <CardContent className="flex flex-1 flex-col gap-3 p-5">
          <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
          <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
          <div className="mt-auto flex gap-2 border-t pt-4">
            <div className="h-9 w-28 animate-pulse rounded bg-muted" />
            <div className="h-9 w-24 animate-pulse rounded bg-muted" />
          </div>
        </CardContent>
      </div>
    </Card>
  )
}

function EmptyState({
  title,
  description,
  showBrowse = false,
  browseHref = "/vehicles",
  browseLabel = "Browse vehicles",
}: {
  title: string
  description: string
  showBrowse?: boolean
  browseHref?: string
  browseLabel?: string
}) {
  return (
    <div className="rounded-xl border border-dashed px-5 py-10 sm:py-12">
      <h2 className="font-semibold text-xl">{title}</h2>
      <p className="mt-2 max-w-md text-muted-foreground text-sm leading-relaxed">{description}</p>
      {showBrowse && (
        <Button asChild className="mt-5 min-h-11" variant="outline">
          <Link href={browseHref}>{browseLabel}</Link>
        </Button>
      )}
    </div>
  )
}

function TripList({
  trips,
  searchQuery,
  sortDirection,
}: {
  trips: Trip[]
  searchQuery: string
  sortDirection: "asc" | "desc"
}) {
  const filtered = useMemo(() => {
    let result = [...trips]
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      result = result.filter((t) => t.vehicleName.toLowerCase().includes(q))
    }
    return result.sort((a, b) =>
      sortDirection === "asc"
        ? a.startDate.localeCompare(b.startDate)
        : b.startDate.localeCompare(a.startDate)
    )
  }, [trips, searchQuery, sortDirection])

  if (filtered.length === 0 && searchQuery.trim()) {
    return (
      <p
        className="break-words rounded-xl border border-dashed px-5 py-10 text-muted-foreground text-sm"
        role="status"
      >
        No trips match &ldquo;{searchQuery}&rdquo;
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {filtered.map((trip) => (
        <TripCard key={trip.reservationId} {...trip} />
      ))}
    </div>
  )
}

const coachingStatusVariant: Record<string, { label: string; className: string }> = {
  pending: { label: "Awaiting coach", className: "" },
  approved: {
    label: "Approved — pay to confirm",
    className: "bg-amber-500/15 text-amber-900 dark:text-amber-200",
  },
  confirmed: {
    label: "Confirmed",
    className: "bg-green-500/15 text-green-900 dark:text-green-200",
  },
  completed: { label: "Completed", className: "" },
  cancelled: { label: "Cancelled", className: "" },
  declined: { label: "Declined", className: "" },
  expired: { label: "Expired — not paid in time", className: "" },
}

function coachingSessionLabel(b: any) {
  if (b.sessionType === "hourly") return `${b.hours}-hour session`
  if (b.sessionType === "half_day") return "Half-day session"
  return "Full-day session"
}

function CoachingBookingRow({ booking }: { booking: any }) {
  const [reviewOpen, setReviewOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const variant = coachingStatusVariant[booking.status] || coachingStatusVariant.pending
  const isCompleted = booking.status === "completed"
  const isCancellable =
    booking.status === "pending" || booking.status === "approved" || booking.status === "confirmed"

  const existingReview = useQuery(
    api.coachingReviews.getByBooking,
    isCompleted ? { bookingId: booking._id as Id<"coachingBookings"> } : "skip"
  )

  return (
    <Card className="gap-0 overflow-hidden rounded-xl py-0 shadow-none">
      <CardContent className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className="min-w-0 break-words font-semibold text-xl tracking-tight hover:text-primary"
              href={`/coaches/${booking.coachProfileId}`}
            >
              {booking.coach?.name || "Coach"}
            </Link>
            <Badge
              className={`max-w-full whitespace-normal text-xs ${variant?.className ?? ""}`}
              variant="outline"
            >
              {variant?.label}
            </Badge>
          </div>
          <p className="break-words text-muted-foreground text-sm leading-relaxed">
            {coachingSessionLabel(booking)} · {formatDateForDisplay(booking.startDate)}
            {booking.endDate && booking.endDate !== booking.startDate
              ? ` – ${formatDateForDisplay(booking.endDate)}`
              : ""}
            {booking.startTime ? ` · ${booking.startTime}` : ""}
          </p>
          {booking.eventName && (
            <p className="break-words text-muted-foreground text-sm">{booking.eventName}</p>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-4">
          <div className="mr-auto min-w-0 pr-3">
            <p className="text-muted-foreground text-xs">Session subtotal</p>
            <p className="break-words font-semibold text-2xl tracking-tight">
              {formatRentalUsd(booking.totalAmount)}
            </p>
          </div>
          {booking.status === "approved" && (
            <Button asChild className="min-h-11" size="sm">
              <Link href={`/checkout/pay-coaching?bookingId=${booking._id}`}>
                <CreditCard className="mr-2 size-4" />
                Pay
              </Link>
            </Button>
          )}
          {isCancellable && (
            <>
              <Button
                className="min-h-11 text-destructive"
                onClick={() => setCancelOpen(true)}
                size="sm"
                variant="ghost"
              >
                Cancel
              </Button>
              <CoachCancelDialog
                actorRole="renter"
                bookingId={booking._id as Id<"coachingBookings">}
                onOpenChange={setCancelOpen}
                open={cancelOpen}
                paymentStatus={booking.paymentStatus}
                startDate={booking.startDate}
                startTime={booking.startTime}
                status={booking.status}
                totalAmount={booking.totalAmount}
              />
            </>
          )}
          {isCompleted &&
            (existingReview ? (
              <span className="flex items-center gap-1 text-muted-foreground text-sm">
                <Star className="size-4 fill-primary text-primary" />
                Reviewed
              </span>
            ) : (
              existingReview === null && (
                <>
                  <Button
                    className="min-h-11"
                    onClick={() => setReviewOpen(true)}
                    size="sm"
                    variant="outline"
                  >
                    <Star className="mr-2 size-4" />
                    Leave a review
                  </Button>
                  <CoachReviewDialog
                    bookingId={booking._id as Id<"coachingBookings">}
                    coachName={booking.coach?.name || "your coach"}
                    onOpenChange={setReviewOpen}
                    open={reviewOpen}
                  />
                </>
              )
            ))}
        </div>
      </CardContent>
    </Card>
  )
}

function CoachingBookingsList({
  coachingData,
  searchQuery,
}: {
  coachingData: any[] | undefined
  searchQuery: string
}) {
  if (coachingData === undefined) {
    return (
      <output className="block py-10 text-muted-foreground text-sm">
        Loading coaching sessions…
      </output>
    )
  }
  if (coachingData.length === 0) {
    return (
      <EmptyState
        browseHref="/coaches"
        browseLabel="Browse coaches"
        description="Find a coach for your next track or sim session."
        showBrowse
        title="No coaching sessions yet"
      />
    )
  }

  const query = searchQuery.trim().toLowerCase()
  const matches = coachingData.filter(
    (booking) =>
      !query ||
      [booking.coach?.name, booking.eventName, coachingSessionLabel(booking)].some((value) =>
        value?.toLowerCase().includes(query)
      )
  )
  if (matches.length === 0)
    return (
      <p
        className="break-words rounded-xl border border-dashed px-5 py-10 text-muted-foreground text-sm"
        role="status"
      >
        No coaching sessions match “{searchQuery}”.
      </p>
    )
  return (
    <div className="space-y-4">
      {matches.map((b) => (
        <CoachingBookingRow booking={b} key={b._id} />
      ))}
    </div>
  )
}

function TripsPageContent({ user }: { user: { id: string } }) {
  const searchParams = useSearchParams()
  const [selectedTab, setSelectedTab] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [requestsSort, setRequestsSort] = useState<"asc" | "desc">("desc")
  const [upcomingSort, setUpcomingSort] = useState<"asc" | "desc">("asc")
  const [pastSort, setPastSort] = useState<"asc" | "desc">("desc")
  const [cancelledSort, setCancelledSort] = useState<"asc" | "desc">("desc")

  const reservationsData = useQuery(
    api.reservations.getByUser,
    user?.id ? { userId: user.id, role: "renter" as const } : "skip"
  )

  const coachingData = useQuery(
    api.coachingBookings.getByUser,
    user?.id ? { userId: user.id, role: "renter" as const } : "skip"
  )

  const { pendingRequests, awaitingPayment, needsReview, upcoming, past, cancelled } =
    useMemo(() => {
      if (!reservationsData) {
        return {
          pendingRequests: [],
          awaitingPayment: [],
          needsReview: [],
          upcoming: [],
          past: [],
          cancelled: [],
        }
      }
      const today = formatDateToISO(new Date())
      const all = reservationsData.map(mapReservation).filter(Boolean) as Trip[]

      return {
        pendingRequests: all.filter((t) => t.status === "pending"),
        awaitingPayment: all.filter(
          (t) =>
            t.status === "approved" &&
            t.paymentStatus !== "paid" &&
            t.paymentStatus !== "partially_refunded"
        ),
        needsReview: all.filter(
          (t) =>
            t.status === "approved" &&
            (t.paymentStatus === "paid" || t.paymentStatus === "partially_refunded")
        ),
        upcoming: all.filter((t) => t.status === "confirmed" && t.endDate >= (today ?? "")),
        past: all.filter(
          (t) => t.status === "completed" || (t.endDate < (today ?? "") && t.status === "confirmed")
        ),
        cancelled: all.filter((t) => t.status === "cancelled" || t.status === "declined"),
      }
    }, [reservationsData])

  const requestCount = pendingRequests.length + awaitingPayment.length + needsReview.length
  const isLoading = reservationsData === undefined
  const totalTrips =
    pendingRequests.length +
    awaitingPayment.length +
    needsReview.length +
    upcoming.length +
    past.length +
    cancelled.length

  const activeTab =
    selectedTab ??
    (searchParams.get("coachingBookingId")
      ? "coaching"
      : requestCount > 0
        ? "requests"
        : "upcoming")
  const rentalSort = {
    requests: {
      count: requestCount,
      label: requestsSort === "desc" ? "Most recent first" : "Oldest first",
      toggle: () => setRequestsSort((value) => (value === "asc" ? "desc" : "asc")),
    },
    upcoming: {
      count: upcoming.length,
      label: upcomingSort === "asc" ? "Soonest first" : "Latest first",
      toggle: () => setUpcomingSort((value) => (value === "asc" ? "desc" : "asc")),
    },
    past: {
      count: past.length,
      label: pastSort === "desc" ? "Most recent first" : "Oldest first",
      toggle: () => setPastSort((value) => (value === "asc" ? "desc" : "asc")),
    },
    cancelled: {
      count: cancelled.length,
      label: cancelledSort === "desc" ? "Most recent first" : "Oldest first",
      toggle: () => setCancelledSort((value) => (value === "asc" ? "desc" : "asc")),
    },
  }[activeTab as "requests" | "upcoming" | "past" | "cancelled"]
  useEffect(() => {
    if (selectedTab === null && !isLoading) setSelectedTab(activeTab)
  }, [selectedTab, isLoading, activeTab])
  useEffect(() => {
    if (searchParams.get("coachingBookingId")) setSelectedTab("coaching")
  }, [searchParams])

  return (
    <div className="container mx-auto w-full min-w-0 max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex min-w-0 flex-wrap items-start justify-between gap-4 sm:mb-8">
        <div>
          <p className="mb-2 font-medium text-primary text-xs uppercase tracking-[0.15em]">
            Your track days
          </p>
          <h1 className="break-words font-bold text-3xl tracking-tight sm:text-4xl">My Trips</h1>
          <p className="mt-2 text-muted-foreground text-sm">
            Rental requests, upcoming drives and coaching sessions.
          </p>
        </div>
        <Button asChild className="min-h-11" variant="outline">
          <Link href="/vehicles">Browse vehicles</Link>
        </Button>
      </header>
      {!isLoading && totalTrips > 0 && (
        <dl className="mb-6 grid grid-cols-3 gap-3 border-y py-4 sm:gap-8">
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Rental bookings</dt>
            <dd className="mt-1 font-semibold text-2xl">{totalTrips}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Upcoming rentals</dt>
            <dd className="mt-1 font-semibold text-2xl">{upcoming.length}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Past rentals</dt>
            <dd className="mt-1 font-semibold text-2xl">{past.length}</dd>
          </div>
        </dl>
      )}
      {isLoading && (
        <div aria-label="Loading trips" className="space-y-4" role="status">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}
      {!isLoading && (
        <Tabs className="min-w-0 space-y-5" onValueChange={setSelectedTab} value={activeTab}>
          <div className="min-w-0 overflow-x-auto overscroll-x-contain">
            <TabsList
              aria-label="Trip categories"
              className="h-auto w-max min-w-full justify-start gap-3 rounded-none border-b bg-transparent p-0 sm:gap-6"
            >
              {[
                { value: "requests", label: "Requests", count: requestCount },
                { value: "upcoming", label: "Upcoming", count: upcoming.length },
                { value: "past", label: "Past", count: past.length },
                { value: "cancelled", label: "Cancelled", count: cancelled.length },
                { value: "coaching", label: "Coaching", count: coachingData?.length ?? 0 },
              ].map((tab) => (
                <TabsTrigger
                  aria-label={`${tab.label}${tab.count > 0 ? ` (${tab.count})` : ""}`}
                  className="min-h-12 shrink-0 gap-1.5 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  key={tab.value}
                  value={tab.value}
                >
                  {tab.label}
                  {tab.count > 0 && (
                    <span className="text-muted-foreground text-xs">{` (${tab.count})`}</span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label={activeTab === "coaching" ? "Search coaching sessions" : "Search trips"}
                className="min-h-11 pl-10"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={
                  activeTab === "coaching" ? "Search by coach or event" : "Search by vehicle"
                }
                value={searchQuery}
              />
            </div>
            {rentalSort && rentalSort.count > 0 && (
              <Button
                className="ml-auto min-h-11 shrink-0 gap-2 text-muted-foreground"
                onClick={rentalSort.toggle}
                size="sm"
                title={rentalSort.label}
                variant="outline"
              >
                <ArrowDownUp aria-hidden="true" className="size-4" />
                <span className="sr-only sm:not-sr-only">{rentalSort.label}</span>
              </Button>
            )}
          </div>
          {/* Requests (pending + approved) */}
          <TabsContent value="requests">
            {needsReview.length > 0 && (
              <p className="mb-5 rounded-lg border border-primary/20 bg-primary/5 p-4 text-sm leading-relaxed">
                {needsReview.length} paid{" "}
                {needsReview.length === 1 ? "booking needs" : "bookings need"} review. Contact
                support using the booking below.
              </p>
            )}
            {awaitingPayment.length > 0 && (
              <div className="mb-5 rounded-lg border bg-muted/30 p-4">
                <div className="flex items-center gap-2">
                  <CreditCard aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  <p className="font-medium text-sm">
                    {awaitingPayment.length} approved{" "}
                    {awaitingPayment.length === 1 ? "request" : "requests"} awaiting payment
                  </p>
                </div>
                <p className="mt-1 text-muted-foreground text-sm">
                  Complete payment within 48 hours to confirm your booking.
                </p>
              </div>
            )}
            {[...needsReview, ...awaitingPayment, ...pendingRequests].length === 0 &&
            !searchQuery.trim() ? (
              <EmptyState
                description="When you request a rental, it will appear here until the host responds."
                title="No pending requests"
              />
            ) : (
              <TripList
                searchQuery={searchQuery}
                sortDirection={requestsSort}
                trips={[...needsReview, ...awaitingPayment, ...pendingRequests]}
              />
            )}
          </TabsContent>

          {/* Upcoming */}
          <TabsContent value="upcoming">
            {upcoming.length === 0 && !searchQuery.trim() ? (
              <EmptyState
                description="Your confirmed rentals will appear here. Browse vehicles when you’re ready to plan your next drive."
                showBrowse
                title="No upcoming trips"
              />
            ) : (
              <TripList searchQuery={searchQuery} sortDirection={upcomingSort} trips={upcoming} />
            )}
          </TabsContent>

          {/* Past */}
          <TabsContent value="past">
            {past.length === 0 && !searchQuery.trim() ? (
              <EmptyState
                description="Once you complete your first track day rental, it will show up here."
                title="No completed trips yet"
              />
            ) : (
              <TripList searchQuery={searchQuery} sortDirection={pastSort} trips={past} />
            )}
          </TabsContent>

          {/* Coaching */}
          <TabsContent value="coaching">
            <CoachingBookingsList coachingData={coachingData} searchQuery={searchQuery} />
          </TabsContent>

          {/* Cancelled */}
          <TabsContent value="cancelled">
            {cancelled.length === 0 && !searchQuery.trim() ? (
              <EmptyState
                description="Any cancelled or declined reservations will appear here."
                title="No cancelled trips"
              />
            ) : (
              <TripList searchQuery={searchQuery} sortDirection={cancelledSort} trips={cancelled} />
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}

export default function TripsPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      }
    >
      <AccountAuthBoundary
        loadingLabel="Loading trips..."
        signedOutAction={
          <Button asChild className="min-h-11">
            <Link href="/sign-in?redirect_url=%2Ftrips">Sign in</Link>
          </Button>
        }
        signedOutDescription="Sign in to view your rental and coaching bookings."
      >
        {(user) => <TripsPageContent user={user} />}
      </AccountAuthBoundary>
    </Suspense>
  )
}
