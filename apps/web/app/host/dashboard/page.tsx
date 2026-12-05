"use client"

import { useUser } from "@clerk/nextjs"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { useAction, useQuery } from "convex/react"
import { ArrowRight, Car, CheckCircle2, Clock, Loader2, Plus, XCircle } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { HostOnboardingChecklist } from "@/components/host-onboarding-checklist"
import { PayoutRecoveryNotice } from "@/components/payout-recovery"
import Image from "@/components/public-image"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { api } from "@/lib/convex"
import { formatDateForDisplay, formatDateToISO } from "@/lib/date-utils"
import { handleError } from "@/lib/error-handler"
import { r2Url } from "@/lib/r2-url"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

function HostDashboardContent() {
  const { user } = useUser()
  const isCurrentAccount = useAccountActivity()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [showChecklist, setShowChecklist] = useState(false)
  const [isLoadingConnect, setIsLoadingConnect] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [connectStatus, setConnectStatus] = useState<{
    hasAccount: boolean
    isComplete: boolean
    chargesEnabled?: boolean
    payoutsEnabled?: boolean
    accountId?: string
  } | null>(null)
  const [stripeReturnHandled, setStripeReturnHandled] = useState(false)

  const fetchConnectStatus = useAction(api.stripe.getConnectAccountStatus)
  const refreshConnectStatus = useAction(api.stripe.refreshConnectAccountStatus)
  const startOrContinueOnboarding = useAction(api.stripe.createConnectAccount)
  const createDashboardLink = useAction(api.stripe.createConnectLoginLink)

  const recoveryStatus = useQuery(api.payoutRecovery.getMyStatus, {})

  // Check onboarding status
  const onboardingStatus = useQuery(api.users.getHostOnboardingStatus, user?.id ? {} : "skip")
  const platformFee = useQuery(api.users.getMyPlatformFee, user?.id ? {} : "skip")

  // Redirect if onboarding not complete
  useEffect(() => {
    if (onboardingStatus && onboardingStatus.status !== "completed") {
      router.push("/host/onboarding")
    }
  }, [onboardingStatus, router])

  // Fetch data from Convex
  const vehicles = useQuery(api.vehicles.getByOwner, user?.id ? { ownerId: user.id } : "skip")
  const pendingReservations = useQuery(
    api.reservations.getPendingForOwner,
    user?.id ? { ownerId: user.id } : "skip"
  )
  const confirmedReservations = useQuery(
    api.reservations.getConfirmedForOwner,
    user?.id ? { ownerId: user.id } : "skip"
  )
  const reviewStats = useQuery(api.reviews.getUserStats, user?.id ? { userId: user.id } : "skip")
  const vehicleAnalytics = useQuery(
    api.vehicleAnalytics.getAllVehicleAnalytics,
    user?.id ? { ownerId: user.id } : "skip"
  )

  // Handle Stripe return/refresh query parameters
  useEffect(() => {
    const stripeReturn = searchParams.get("stripe_return")
    const stripeRefresh = searchParams.get("stripe_refresh")

    if ((stripeReturn || stripeRefresh) && !stripeReturnHandled) {
      setStripeReturnHandled(true)

      // Clean up the URL by removing stripe params
      const url = new URL(window.location.href)
      url.searchParams.delete("stripe_return")
      url.searchParams.delete("stripe_refresh")
      router.replace(url.pathname + url.search, { scroll: false })

      if (stripeRefresh) {
        // User needs to restart onboarding (link expired)
        toast.info("Your Stripe session expired. Please try again.")
      }
      // For stripe_return, we'll show success/status after loading account status below
    }
  }, [searchParams, stripeReturnHandled, router])

  useEffect(() => {
    let active = true
    const loadStatus = async () => {
      // Legacy provider readiness must not bypass a recovery case or its hold.
      if (!user?.id || recoveryStatus !== null) return
      setIsLoadingConnect(true)
      setConnectError(null)
      try {
        // First, refresh the Stripe account status in our database to sync with Stripe
        // This ensures our database reflects the current Stripe account state
        await refreshConnectStatus({ ownerId: user.id }).catch(() => {
          // Silently ignore refresh errors - we'll still try to fetch status
        })

        const status = await fetchConnectStatus({ ownerId: user.id })
        if (!active) return
        setConnectStatus(status)

        // Show toast if returning from Stripe onboarding
        if (stripeReturnHandled && status) {
          if (status.isComplete) {
            toast.success("Your Stripe account is set up! You can now receive payments.")
          } else if (status.hasAccount) {
            toast.info(
              "Stripe setup incomplete. Please complete the remaining steps to receive payments."
            )
          }
        }
      } catch (error) {
        if (!active) return
        handleError(error, { showToast: false })
        const errorMessage = "Failed to load payout status"
        setConnectError(errorMessage)
      } finally {
        if (active) setIsLoadingConnect(false)
      }
    }

    void loadStatus()
    return () => {
      active = false
    }
  }, [fetchConnectStatus, refreshConnectStatus, user?.id, stripeReturnHandled, recoveryStatus])

  // Calculate stats from real data
  const stats = useMemo(() => {
    const totalVehicles = vehicles?.length || 0
    const pendingBookings = pendingReservations?.length || 0
    const upcomingBookings = confirmedReservations?.length || 0

    // Calculate total earnings from confirmed reservations (in cents)
    const totalEarnings =
      confirmedReservations?.reduce(
        (sum: number, res: { totalAmount?: number }) => sum + (res.totalAmount || 0),
        0
      ) || 0

    // Get average rating from review stats
    const averageRating = reviewStats?.averageRating || 0

    // Calculate analytics totals
    const totalViews =
      vehicleAnalytics?.reduce((sum: number, v: { totalViews: number }) => sum + v.totalViews, 0) ||
      0
    const totalShares =
      vehicleAnalytics?.reduce(
        (sum: number, v: { totalShares: number }) => sum + v.totalShares,
        0
      ) || 0
    const totalFavorites =
      vehicleAnalytics?.reduce(
        (sum: number, v: { favoriteCount: number }) => sum + v.favoriteCount,
        0
      ) || 0

    return {
      totalVehicles,
      pendingBookings,
      upcomingBookings,
      totalEarnings, // Keep rental subtotals in cents until display
      averageRating,
      totalViews,
      totalShares,
      totalFavorites,
    }
  }, [vehicles, pendingReservations, confirmedReservations, reviewStats, vehicleAnalytics])

  // Map recent vehicles from real data
  const recentVehicles = useMemo(() => {
    if (!vehicles || vehicles.length === 0) return []

    return vehicles
      .slice(0, 3)
      .map(
        (vehicle: {
          _id: string
          images?: Array<{ isPrimary: boolean; cardUrl?: string; r2Key?: string }>
          make: string
          model: string
          year: number
          isApproved?: boolean
          isActive?: boolean
          dailyRate?: number
        }) => {
          const primaryImage =
            vehicle.images?.find((img: { isPrimary: boolean }) => img.isPrimary) ||
            vehicle.images?.[0]

          // Calculate bookings and earnings from reservations
          const vehicleReservations = [
            ...(pendingReservations || []),
            ...(confirmedReservations || []),
          ].filter((res) => res.vehicleId === vehicle._id)

          const bookings = vehicleReservations.length
          const earnings = vehicleReservations.reduce((sum, res) => sum + (res.totalAmount || 0), 0)

          const status = vehicle.isActive ? (vehicle.isApproved ? "active" : "pending") : "inactive"

          return {
            id: vehicle._id,
            name: formatVehicleTitle(vehicle),
            make: vehicle.make,
            model: vehicle.model,
            year: vehicle.year,
            status,
            bookings,
            earnings,
            imageKey: primaryImage?.r2Key ?? "",
            dailyRate: vehicle.dailyRate,
          }
        }
      )
  }, [vehicles, pendingReservations, confirmedReservations])

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return (
          <Badge className="gap-1.5 bg-green-500/10 text-green-700 dark:text-green-400">
            <CheckCircle2 className="size-3" />
            Approved
          </Badge>
        )
      case "pending":
        return (
          <Badge className="gap-1.5 bg-yellow-500/10 text-yellow-700 dark:text-yellow-400">
            <Clock className="size-3" />
            Awaiting approval
          </Badge>
        )
      case "inactive":
        return (
          <Badge className="gap-1.5 bg-gray-500/10 text-gray-700 dark:text-gray-400">
            <XCircle className="size-3" />
            Inactive
          </Badge>
        )
      default:
        return null
    }
  }

  // Helper function to get time ago string
  function getTimeAgo(timestamp: number): string {
    const now = Date.now()
    const diff = now - timestamp
    const minutes = Math.floor(diff / 60_000)
    const hours = Math.floor(diff / 3_600_000)
    const days = Math.floor(diff / 86_400_000)

    if (minutes < 1) return "Just now"
    if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`
    if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`
    return `${days} ${days === 1 ? "day" : "days"} ago`
  }

  // Show loading state while data is being fetched
  const isLoading =
    recoveryStatus === undefined ||
    vehicles === undefined ||
    pendingReservations === undefined ||
    confirmedReservations === undefined

  const handleOnboarding = async () => {
    if (!(isCurrentAccount() && user?.id) || recoveryStatus !== null) return
    setIsLoadingConnect(true)
    setConnectError(null)
    try {
      // Pass the current origin so redirects work with any domain (localhost, ngrok, staging, production)
      const returnUrlBase = typeof window !== "undefined" ? window.location.origin : undefined

      const result = await startOrContinueOnboarding({
        ownerId: user.id,
        returnUrlBase, // Pass current domain for flexible redirects
      })
      if (!isCurrentAccount()) return
      if (result.onboardingUrl) {
        window.location.href = result.onboardingUrl
        return
      }
      const status = await fetchConnectStatus({ ownerId: user.id })
      if (isCurrentAccount()) setConnectStatus(status)
    } catch (error) {
      if (!isCurrentAccount()) return
      handleError(error, { showToast: false })
      const errorMessage = "Failed to start Stripe onboarding. Please try again."
      setConnectError(errorMessage)
    } finally {
      if (isCurrentAccount()) setIsLoadingConnect(false)
    }
  }

  const handleOpenDashboard = async () => {
    if (!(isCurrentAccount() && user?.id) || recoveryStatus !== null) return
    setIsLoadingConnect(true)
    setConnectError(null)
    try {
      const link = await createDashboardLink({ ownerId: user.id })
      if (!isCurrentAccount()) return
      if (link.url) {
        window.location.href = link.url
      }
    } catch (error) {
      if (!isCurrentAccount()) return
      handleError(error, { showToast: false })
      const errorMessage = "Failed to open Stripe dashboard. Please try again."
      setConnectError(errorMessage)
    } finally {
      if (isCurrentAccount()) setIsLoadingConnect(false)
    }
  }

  const retryConnectStatus = async () => {
    if (!(isCurrentAccount() && user?.id) || recoveryStatus !== null || isLoadingConnect) return
    setIsLoadingConnect(true)
    setConnectError(null)
    try {
      const status = await fetchConnectStatus({ ownerId: user.id })
      if (isCurrentAccount()) setConnectStatus(status)
    } catch (error) {
      if (!isCurrentAccount()) return
      handleError(error, { showToast: false })
      setConnectError("Failed to load payout status")
    } finally {
      if (isCurrentAccount()) setIsLoadingConnect(false)
    }
  }
  const scheduledReservations = useMemo(() => {
    const today = formatDateToISO(new Date())
    return (confirmedReservations ?? [])
      .filter((reservation) => reservation.endDate >= today)
      .slice()
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  }, [confirmedReservations])

  // Show loading or redirect if onboarding not complete
  if (isLoading || !onboardingStatus) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 [overflow-wrap:anywhere] sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-center">
            <Loader2 className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
            <p className="text-muted-foreground">Loading dashboard data...</p>
          </div>
        </div>
      </div>
    )
  }

  if (onboardingStatus.status !== "completed") {
    return null // Will redirect via useEffect
  }

  const approvedVehicleCount =
    vehicles?.filter(
      (v: { isApproved?: boolean; isActive?: boolean }) => v.isApproved && v.isActive
    ).length || 0

  return (
    <>
      <HostOnboardingChecklist onOpenChange={setShowChecklist} open={showChecklist} />
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 [overflow-wrap:anywhere] sm:px-6 sm:py-8">
        <header className="mb-5 flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="mb-2 font-medium text-primary text-xs uppercase tracking-[0.15em]">
              Your hosting workspace
            </p>
            <h1 className="break-words font-bold text-3xl tracking-tight sm:text-4xl">
              Hosting dashboard
            </h1>
            <p className="mt-2 break-words text-muted-foreground text-sm">
              Welcome back, {user?.firstName || "Host"}. Manage your requests, rentals and vehicles.
            </p>
          </div>
          <Button asChild className="min-h-11 gap-2">
            <Link href="/host/vehicles/new">
              <Plus aria-hidden="true" className="size-4" />
              List a vehicle
            </Link>
          </Button>
        </header>
        <nav
          aria-label="Host tools"
          className="mb-6 flex min-w-0 gap-1 overflow-x-auto border-b pb-2"
        >
          <Button asChild className="min-h-11 shrink-0 font-normal" variant="ghost">
            <Link aria-current="page" href="/host/dashboard">
              Overview
            </Link>
          </Button>
          <Button asChild className="min-h-11 shrink-0 gap-2 font-normal" variant="ghost">
            <Link href="/host/reservations">
              Reservations
              {stats.pendingBookings > 0 && (
                <Badge variant="secondary">{stats.pendingBookings}</Badge>
              )}
            </Link>
          </Button>
          <Button asChild className="min-h-11 shrink-0 font-normal" variant="ghost">
            <Link href="/host/vehicles/list">Vehicles</Link>
          </Button>
          <Button asChild className="min-h-11 shrink-0 font-normal" variant="ghost">
            <Link href="/messages">Messages</Link>
          </Button>
        </nav>

        {recoveryStatus && <PayoutRecoveryNotice status={recoveryStatus} />}
        {recoveryStatus === null && connectStatus && !connectStatus.isComplete && (
          <section
            aria-label="Payout setup required"
            className="mb-6 flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <h2 className="font-semibold text-sm">Finish setting up payouts</h2>
              <p className="mt-1 text-muted-foreground text-sm leading-relaxed">
                Complete your Stripe setup before accepting new rental payments.
              </p>
            </div>
            <Button
              className="min-h-11 shrink-0"
              disabled={isLoadingConnect || !user?.id}
              onClick={handleOnboarding}
              size="sm"
            >
              {isLoadingConnect
                ? "Working..."
                : connectStatus.hasAccount
                  ? "Continue setup"
                  : "Set up payouts"}
              <ArrowRight aria-hidden="true" className="ml-2 size-4" />
            </Button>
          </section>
        )}

        <dl className="mb-8 grid grid-cols-2 gap-x-6 gap-y-5 border-y py-5 lg:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Pending requests</dt>
            <dd className="mt-1 font-semibold text-3xl tracking-tight">
              {stats.pendingBookings}
              <span className="mt-1 block font-normal text-muted-foreground text-xs tracking-normal">
                Awaiting your response
              </span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Confirmed rentals</dt>
            <dd className="mt-1 font-semibold text-3xl tracking-tight">
              {stats.upcomingBookings}
              <span className="mt-1 block font-normal text-muted-foreground text-xs tracking-normal">
                All confirmed bookings
              </span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Vehicles listed</dt>
            <dd className="mt-1 font-semibold text-3xl tracking-tight">
              {stats.totalVehicles}
              <span className="mt-1 block font-normal text-muted-foreground text-xs tracking-normal">
                {approvedVehicleCount} approved
              </span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Rental subtotals</dt>
            <dd className="mt-1 break-words font-semibold text-2xl tracking-tight sm:text-3xl">
              {formatRentalUsd(stats.totalEarnings)}
              <span className="mt-1 block font-normal text-muted-foreground text-xs tracking-normal">
                Confirmed bookings, before fees
              </span>
            </dd>
          </div>
        </dl>

        <div className="grid min-w-0 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_320px] xl:gap-10">
          <div className="min-w-0 space-y-8">
            <section aria-labelledby="host-attention-heading" className="min-w-0">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-xl" id="host-attention-heading">
                    Needs your attention
                  </h2>
                  <p className="mt-1 text-muted-foreground text-sm">
                    {stats.pendingBookings > 0
                      ? `${stats.pendingBookings} ${stats.pendingBookings === 1 ? "request" : "requests"} awaiting your response`
                      : "No rental requests awaiting your response."}
                  </p>
                </div>
                <Button asChild className="min-h-11" size="sm" variant="outline">
                  <Link href="/host/reservations?status=pending">
                    Review requests
                    <ArrowRight aria-hidden="true" className="ml-2 size-4" />
                  </Link>
                </Button>
              </div>
              {pendingReservations && pendingReservations.length > 0 ? (
                <div className="divide-y rounded-xl border">
                  {pendingReservations.slice(0, 3).map((reservation) => (
                    <Link
                      className="flex min-w-0 flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                      href={`/host/reservations?status=pending&reservationId=${reservation._id}`}
                      key={reservation._id}
                    >
                      <div className="min-w-0 flex-1 basis-48">
                        <h3 className="break-words font-semibold text-base">
                          {reservation.vehicle
                            ? formatVehicleTitle(reservation.vehicle)
                            : "Vehicle"}
                        </h3>
                        <p className="mt-1 break-words text-muted-foreground text-sm">
                          {reservation.renter?.name || "Guest"}
                        </p>
                        <p className="mt-1 break-words text-muted-foreground text-xs">
                          {formatDateForDisplay(reservation.startDate)} –{" "}
                          {formatDateForDisplay(reservation.endDate)}
                        </p>
                        <p className="mt-1 text-muted-foreground text-xs">
                          Requested {getTimeAgo(reservation.createdAt)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground text-xs">Rental subtotal</p>
                        <p className="mt-1 break-words font-semibold text-lg">
                          {formatRentalUsd(reservation.totalAmount || 0)}
                        </p>
                        <span className="mt-1 inline-flex items-center gap-1 text-primary text-sm">
                          Review request
                          <ArrowRight aria-hidden="true" className="size-3.5" />
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>

            <section aria-labelledby="host-confirmed-heading" className="min-w-0 border-t pt-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-xl" id="host-confirmed-heading">
                    Confirmed rentals
                  </h2>
                  <p className="mt-1 text-muted-foreground text-sm">
                    {scheduledReservations.length > 0
                      ? "Upcoming and ongoing bookings, in date order."
                      : "No upcoming or ongoing confirmed rentals. Past bookings stay in Reservations."}
                  </p>
                </div>
                <Button asChild className="min-h-11" size="sm" variant="ghost">
                  <Link href="/host/reservations?status=confirmed">
                    View reservations
                    <ArrowRight aria-hidden="true" className="ml-2 size-4" />
                  </Link>
                </Button>
              </div>
              {scheduledReservations.length > 0 ? (
                <div className="divide-y rounded-xl border">
                  {scheduledReservations.slice(0, 3).map((reservation) => (
                    <Link
                      className="flex min-w-0 flex-wrap items-start gap-3 p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                      href={`/host/reservations?status=confirmed&reservationId=${reservation._id}`}
                      key={reservation._id}
                    >
                      <div className="min-w-0 flex-1 basis-48">
                        <h3 className="break-words font-semibold">
                          {reservation.vehicle
                            ? formatVehicleTitle(reservation.vehicle)
                            : "Vehicle"}
                        </h3>
                        <p className="mt-1 break-words text-muted-foreground text-sm">
                          {reservation.renter?.name || "Guest"}
                        </p>
                        <p className="mt-1 break-words text-muted-foreground text-xs">
                          {formatDateForDisplay(reservation.startDate)} –{" "}
                          {formatDateForDisplay(reservation.endDate)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground text-xs">Rental subtotal</p>
                        <p className="mt-1 break-words font-semibold text-lg">
                          {formatRentalUsd(reservation.totalAmount || 0)}
                        </p>
                        <Badge className="mt-2" variant="secondary">
                          Confirmed
                        </Badge>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>

            <section aria-labelledby="host-vehicles-heading" className="min-w-0 border-t pt-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-xl" id="host-vehicles-heading">
                  Your vehicles
                </h2>
                <Button asChild className="min-h-11" size="sm" variant="outline">
                  <Link href="/host/vehicles/list">
                    Manage vehicles
                    <ArrowRight aria-hidden="true" className="ml-2 size-4" />
                  </Link>
                </Button>
              </div>
              {recentVehicles.length === 0 ? (
                <div className="rounded-xl border border-dashed p-5">
                  <h3 className="font-semibold">No vehicles listed yet</h3>
                  <p className="mt-2 text-muted-foreground text-sm">
                    Add a vehicle and complete the hosting setup to offer rentals.
                  </p>
                  <Button asChild className="mt-4 min-h-11" variant="outline">
                    <Link href="/host/vehicles/new">List your first vehicle</Link>
                  </Button>
                </div>
              ) : (
                <div className="divide-y rounded-xl border">
                  {recentVehicles.map((vehicle) => (
                    <Link
                      className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] gap-3 p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center"
                      href={`/host/vehicles/${vehicle.id}`}
                      key={vehicle.id}
                    >
                      <div className="relative flex size-16 items-center justify-center overflow-hidden rounded-lg bg-muted sm:h-20 sm:w-24">
                        {vehicle.imageKey ? (
                          <Image
                            alt={vehicle.name}
                            className="object-cover"
                            fallback={
                              <Car aria-hidden="true" className="size-7 text-muted-foreground/50" />
                            }
                            fill
                            sizes="96px"
                            src={r2Url(vehicle.imageKey)}
                          />
                        ) : (
                          <Car aria-hidden="true" className="size-7 text-muted-foreground/50" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="break-words font-semibold text-base">{vehicle.name}</h3>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {getStatusBadge(vehicle.status)}
                        </div>
                        <p className="mt-2 break-words text-muted-foreground text-xs">
                          {vehicle.dailyRate === undefined
                            ? "Rate not set"
                            : `${formatRentalUsd(vehicle.dailyRate)}/day`}{" "}
                          · {vehicle.bookings} {vehicle.bookings === 1 ? "booking" : "bookings"}
                        </p>
                      </div>
                      <div className="col-span-2 min-w-0 border-t pt-3 sm:col-span-1 sm:border-0 sm:pt-0 sm:text-right">
                        <p className="break-words font-semibold text-lg">
                          {formatRentalUsd(vehicle.earnings)}
                        </p>
                        <p className="mt-1 text-muted-foreground text-xs">
                          Pending + confirmed subtotals
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside aria-label="Host account and performance" className="min-w-0 space-y-6">
            <section aria-labelledby="host-payout-heading" className="rounded-xl border p-4 sm:p-5">
              <h2 className="font-semibold text-xl" id="host-payout-heading">
                Payments &amp; payouts
              </h2>
              {recoveryStatus ? (
                <div className="mt-4 space-y-3">
                  <Badge variant="secondary">Payments on hold</Badge>
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {recoveryStatus.state === "ready_for_review"
                      ? "Your payment setup is ready for review. Payments remain on hold."
                      : "Finish payment setup before accepting rental payments."}
                  </p>
                  <Button asChild className="min-h-11" size="sm">
                    <Link href="/host/onboarding/payout">View payment setup</Link>
                  </Button>
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  {connectError ? (
                    <div className="space-y-3">
                      <p className="text-destructive text-sm" role="alert">
                        {connectError}
                      </p>
                      <Button
                        className="min-h-11 w-full"
                        disabled={isLoadingConnect}
                        onClick={retryConnectStatus}
                        size="sm"
                        variant="outline"
                      >
                        {isLoadingConnect ? "Checking..." : "Retry payout status"}
                      </Button>
                    </div>
                  ) : !connectStatus || isLoadingConnect ? (
                    <output className="flex items-center gap-2 text-muted-foreground text-sm">
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                      Checking payment setup...
                    </output>
                  ) : (
                    <>
                      <dl className="space-y-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <dt className="text-muted-foreground">Account</dt>
                          <dd>
                            <Badge variant="secondary">
                              {connectStatus.isComplete
                                ? "Connected"
                                : connectStatus.hasAccount
                                  ? "Setup incomplete"
                                  : "Not set up"}
                            </Badge>
                          </dd>
                        </div>
                        {connectStatus.isComplete && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <dt className="text-muted-foreground">Payouts</dt>
                            <dd>
                              <Badge variant="secondary">
                                {connectStatus.payoutsEnabled ? "Enabled" : "Pending"}
                              </Badge>
                            </dd>
                          </div>
                        )}
                      </dl>
                      <div className="flex flex-col gap-2">
                        <Button
                          className="min-h-11 w-full"
                          disabled={isLoadingConnect || !user?.id}
                          onClick={handleOnboarding}
                          size="sm"
                          variant={connectStatus.isComplete ? "outline" : "default"}
                        >
                          {connectStatus.isComplete
                            ? "Manage account"
                            : connectStatus.hasAccount
                              ? "Continue setup"
                              : "Set up payouts"}
                        </Button>
                        {connectStatus.isComplete && (
                          <Button
                            className="min-h-11 w-full whitespace-normal"
                            disabled={isLoadingConnect || !user?.id}
                            onClick={handleOpenDashboard}
                            size="sm"
                            variant="ghost"
                          >
                            Open Stripe dashboard
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
              {platformFee?.isEarlyAdopter && (
                <div className="mt-5 border-t pt-4">
                  <h3 className="font-medium text-sm">Early adopter</h3>
                  <p className="mt-2 text-muted-foreground text-xs leading-relaxed">
                    Your platform fee is capped at {platformFee.platformFeeCapPercentage ?? 3}%. You
                    currently pay {platformFee.effectiveFeePercentage}% (never higher than your cap;
                    lower if the global rate drops).
                  </p>
                </div>
              )}
            </section>
            <section
              aria-labelledby="host-performance-heading"
              className="rounded-xl border p-4 sm:p-5"
            >
              <h2 className="font-semibold text-xl" id="host-performance-heading">
                Performance
              </h2>
              {vehicleAnalytics === undefined || reviewStats === undefined ? (
                <output className="mt-4 block text-muted-foreground text-sm">
                  Loading performance...
                </output>
              ) : (
                <>
                  <dl className="mt-4 grid grid-cols-3 gap-3">
                    <div className="min-w-0">
                      <dt className="text-muted-foreground text-xs">Views</dt>
                      <dd className="mt-1 break-words font-semibold text-xl">
                        {stats.totalViews.toLocaleString()}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted-foreground text-xs">Shares</dt>
                      <dd className="mt-1 break-words font-semibold text-xl">
                        {stats.totalShares.toLocaleString()}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted-foreground text-xs">Saved</dt>
                      <dd className="mt-1 break-words font-semibold text-xl">
                        {stats.totalFavorites.toLocaleString()}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2 border-t pt-4">
                    <h3 className="text-muted-foreground text-sm">Host rating</h3>
                    <p className="font-semibold">
                      {stats.averageRating > 0 ? stats.averageRating.toFixed(1) : "—"}
                      <span className="ml-2 font-normal text-muted-foreground text-xs">
                        {reviewStats.totalReviews || 0} reviews
                      </span>
                    </p>
                  </div>
                </>
              )}
            </section>
          </aside>
        </div>
      </div>
    </>
  )
}

export default function HostDashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 [overflow-wrap:anywhere] sm:px-6 sm:py-8">
          <div className="flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
              <Loader2 className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
              <p className="text-muted-foreground">Loading dashboard...</p>
            </div>
          </div>
        </div>
      }
    >
      <AccountAuthBoundary
        loadingLabel="Connecting to your dashboard..."
        signedOutAction={
          <Button asChild className="min-h-11">
            <Link href="/sign-in?redirect_url=%2Fhost%2Fdashboard">Sign in</Link>
          </Button>
        }
        signedOutDescription="Sign in to view your host dashboard."
      >
        {() => <HostDashboardContent />}
      </AccountAuthBoundary>
    </Suspense>
  )
}
