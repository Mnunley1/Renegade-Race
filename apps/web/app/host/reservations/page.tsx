"use client"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs"
import { useConvex, useMutation, useQuery } from "convex/react"
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Search,
  X,
} from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { HostReservationCard, HostReturnCard } from "@/components/host-reservation-card"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { handleErrorWithContext } from "@/lib/error-handler"
import { getRentalQuoteError } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

const RESERVATION_TABS = [
  "all",
  "pending",
  "approved",
  "confirmed",
  "completed",
  "pending_returns",
] as const
type ReservationTab = (typeof RESERVATION_TABS)[number]
function isReservationTab(value: string | null): value is ReservationTab {
  return RESERVATION_TABS.some((tab) => tab === value)
}

type ReservationOrder = "newest" | "soonest" | "latest"

function EmptyState({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="rounded-xl border border-dashed px-5 py-10 sm:py-12">
      <h2 className="font-semibold text-xl">{title}</h2>
      <p className="mt-2 max-w-lg text-muted-foreground text-sm leading-relaxed">{subtitle}</p>
    </div>
  )
}

function HostReservationsContent({ user }: { user: { id: string } }) {
  const router = useRouter()
  const convex = useConvex()
  const activeAccount = useRef(true)
  useLayoutEffect(() => {
    activeAccount.current = true
    return () => {
      activeAccount.current = false
    }
  }, [])
  const inFlight = useRef(new Set<string>())
  const [busyIds, setBusyIds] = useState<string[]>([])
  const [searchChoice, setSearchChoice] = useState<{ navigationKey: string; query: string } | null>(
    null
  )
  const [order, setOrder] = useState<ReservationOrder>("newest")
  const [approvalError, setApprovalError] = useState<string | null>(null)
  const [messageError, setMessageError] = useState<string | null>(null)
  const searchParams = useSearchParams()
  const statusParam = searchParams.get("status")
  const requestedReservationId = searchParams.get("reservationId")
  const navigationKey = JSON.stringify([statusParam, requestedReservationId])
  const searchQuery = searchChoice?.navigationKey === navigationKey ? searchChoice.query : ""
  const setSearchQuery = (query: string) => setSearchChoice({ navigationKey, query })
  const [statusChoice, setStatusChoice] = useState<{
    navigationKey: string
    status: ReservationTab
  } | null>(null)
  const scrolledNavigationRef = useRef<string | null>(null)
  const setSelectedStatus = (status: string) => {
    if (isReservationTab(status)) setStatusChoice({ navigationKey, status })
  }

  // Fetch reservations from Convex
  const pendingReservations = useQuery(
    api.reservations.getPendingForOwner,
    user?.id ? { ownerId: user.id } : "skip"
  )
  const confirmedReservations = useQuery(
    api.reservations.getConfirmedForOwner,
    user?.id ? { ownerId: user.id } : "skip"
  )
  const allReservationsData = useQuery(
    api.reservations.getByUser,
    user?.id ? { userId: user.id, role: "owner" as const } : "skip"
  )

  // Fetch pending completions (returns awaiting review)
  const pendingCompletions = useQuery(
    api.rentalCompletions.getPendingCompletions,
    user?.id ? { userId: user.id } : "skip"
  )

  // Create a map of reservation IDs to completion status
  const completionStatusMap = useMemo(() => {
    if (!pendingCompletions) return new Map()
    const map = new Map()
    pendingCompletions.forEach((completion: any) => {
      if (completion.status === "pending_owner") {
        map.set(completion.reservationId, completion)
      }
    })
    return map
  }, [pendingCompletions])

  // Count pending returns
  const pendingReturnsCount = useMemo(() => {
    if (!pendingCompletions) return 0
    return pendingCompletions.filter(
      (c: any) => c.status === "pending_owner" && c.ownerId === user?.id
    ).length
  }, [pendingCompletions, user?.id])

  // Combine all reservations
  const allReservations = useMemo(() => {
    if (!allReservationsData) return []
    return allReservationsData
  }, [allReservationsData])

  // Mutations
  const approveReservation = useMutation(api.reservations.approve)
  const declineReservation = useMutation(api.reservations.decline)
  const createConversation = useMutation(api.conversations.create)

  const isLoading =
    pendingReservations === undefined ||
    confirmedReservations === undefined ||
    allReservationsData === undefined ||
    pendingCompletions === undefined
  // Resolve targets only from the existing authorized owner list; never look up a URL ID directly.
  const targetReservation = allReservations.find(
    (reservation) => reservation._id === requestedReservationId
  )
  let requestedStatus: ReservationTab = isReservationTab(statusParam) ? statusParam : "all"
  if (targetReservation && requestedStatus !== "all") {
    const targetMatches =
      requestedStatus === "pending_returns"
        ? completionStatusMap.has(targetReservation._id)
        : targetReservation.status === requestedStatus
    if (!targetMatches)
      requestedStatus = isReservationTab(targetReservation.status)
        ? targetReservation.status
        : "all"
  }
  const selectedStatus =
    statusChoice?.navigationKey === navigationKey ? statusChoice.status : requestedStatus

  // A callback ref also handles panels mounted by Radix after a query-navigation update.
  const targetReservationId = targetReservation?._id
  const highlightedRef = useCallback(
    (row: HTMLDivElement | null) => {
      if (
        !row ||
        isLoading ||
        !targetReservationId ||
        scrolledNavigationRef.current === navigationKey
      )
        return
      row.focus({ preventScroll: true })
      row.scrollIntoView?.({ block: "center" })
      scrolledNavigationRef.current = navigationKey
    },
    [isLoading, targetReservationId, navigationKey]
  )

  // Show loading state
  if (isLoading) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-center">
            <Loader2 className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
            <p className="text-muted-foreground">Loading reservations...</p>
          </div>
        </div>
      </div>
    )
  }

  // Get counts for each status
  const pendingCount = pendingReservations?.length || 0
  const approvedReservations = allReservations.filter((res: any) => res.status === "approved")
  const approvedCount = approvedReservations.length
  const confirmedCount = confirmedReservations?.length || 0
  const completedReservations = allReservations.filter((res: any) => res.status === "completed")
  const completedCount = completedReservations.length

  const filteredReservations =
    selectedStatus === "all"
      ? allReservations
      : allReservations.filter((res: any) => res.status === selectedStatus)

  const beginAction = (id: string) => {
    if (!activeAccount.current || inFlight.current.has(id)) return false
    inFlight.current.add(id)
    setBusyIds([...inFlight.current])
    return true
  }
  const finishAction = (id: string) => {
    inFlight.current.delete(id)
    if (activeAccount.current) setBusyIds([...inFlight.current])
  }
  const handleApprove = async (reservationId: string) => {
    if (!beginAction(reservationId)) return
    setApprovalError(null)
    try {
      await approveReservation({ reservationId: reservationId as Id<"reservations"> })
    } catch (error) {
      if (!activeAccount.current) return
      if (getRentalQuoteError(error)) {
        setApprovalError(
          "This booking's quote cannot be verified. Ask the renter to submit a new request for approval; this booking has not been repriced."
        )
        return
      }
      handleErrorWithContext(error, {
        action: "approve reservation",
        customMessages: { generic: "Failed to approve reservation. Please try again." },
      })
    } finally {
      finishAction(reservationId)
    }
  }
  const handleDecline = async (reservationId: string) => {
    if (!beginAction(reservationId)) return
    try {
      await declineReservation({ reservationId: reservationId as Id<"reservations"> })
    } catch (error) {
      if (activeAccount.current)
        handleErrorWithContext(error, {
          action: "decline reservation",
          customMessages: { generic: "Failed to decline reservation. Please try again." },
        })
    } finally {
      finishAction(reservationId)
    }
  }
  const handleMessage = async (reservationId: string) => {
    const reservation = allReservations.find((row) => row._id === reservationId)
    if (
      !reservation ||
      reservation.ownerId !== user.id ||
      !reservation.renterId ||
      !reservation.vehicleId ||
      !beginAction(reservationId)
    )
      return
    try {
      setMessageError(null)
      const participants = {
        vehicleId: reservation.vehicleId,
        renterId: reservation.renterId,
        ownerId: user.id,
      }
      const existing = await convex.query(
        api.conversations.getByVehicleAndParticipants,
        participants
      )
      if (!activeAccount.current) return
      if (existing?.deletedByOwner) {
        setMessageError(
          "This conversation was removed from your inbox. Contact support if you need help with this booking."
        )
        return
      }
      // Only an explicit click may create an empty thread. Sending is separate.
      const conversationId = existing?._id ?? (await createConversation(participants))
      if (activeAccount.current && conversationId) router.push(`/messages/${conversationId}`)
    } catch (error) {
      if (activeAccount.current)
        handleErrorWithContext(error, {
          action: "open renter conversation",
          customMessages: { generic: "Failed to open the conversation. Please try again." },
        })
    } finally {
      finishAction(reservationId)
    }
  }
  const filterAndOrder = (items: any[]) => {
    const query = searchQuery.trim().toLowerCase()
    return items
      .filter(
        (row) =>
          !query ||
          [
            row.vehicle ? formatVehicleTitle(row.vehicle) : "Vehicle",
            row.renter?.name,
            row.renterMessage,
            row._id,
            row.startDate,
            row.endDate,
            row.startDate ? formatDateForDisplay(row.startDate) : "",
            row.endDate ? formatDateForDisplay(row.endDate) : "",
          ].some((value) => value?.toLowerCase().includes(query))
      )
      .slice()
      .sort((a, b) =>
        order === "newest"
          ? (b.createdAt ?? b._creationTime ?? 0) - (a.createdAt ?? a._creationTime ?? 0)
          : order === "soonest"
            ? a.startDate.localeCompare(b.startDate)
            : b.startDate.localeCompare(a.startDate)
      )
  }
  const clearSearch = () => setSearchQuery("")
  const searchMiss = (
    <div className="rounded-xl border border-dashed p-5">
      <p className="break-words text-muted-foreground text-sm" role="status">
        No reservations match “{searchQuery}”.
      </p>
      <Button className="mt-3 min-h-11" onClick={clearSearch} size="sm" variant="outline">
        Clear search
      </Button>
    </div>
  )
  const renderList = (
    items: any[],
    empty: { icon: typeof Calendar; title: string; subtitle: string }
  ) => {
    const matches = filterAndOrder(items)
    if (matches.length === 0)
      return searchQuery.trim() ? (
        searchMiss
      ) : (
        <EmptyState subtitle={empty.subtitle} title={empty.title} />
      )
    return (
      <div className="space-y-4">
        {matches.map((reservation) => (
          <HostReservationCard
            busy={busyIds.includes(reservation._id)}
            highlightedRef={highlightedRef}
            isHighlighted={reservation._id === targetReservation?._id}
            isReturnPending={completionStatusMap.has(reservation._id)}
            key={reservation._id}
            onApprove={handleApprove}
            onDecline={handleDecline}
            onMessage={handleMessage}
            reservation={reservation}
          />
        ))}
      </div>
    )
  }
  const returnItems = (pendingCompletions ?? []).flatMap((completion) =>
    completion.status === "pending_owner" &&
    completion.ownerId === user.id &&
    completion.reservation
      ? [{ ...completion, reservation: completion.reservation }]
      : []
  )
  const returnMatches = filterAndOrder(
    returnItems.map((completion) => ({
      ...completion.reservation,
      vehicle: completion.vehicle,
      renter: completion.renter,
    }))
  )
  const returnIds = new Set(returnMatches.map((row) => row._id))
  const sortedReturns = returnItems
    .filter((completion) => returnIds.has(completion.reservation!._id))
    .slice()
    .sort(
      (a, b) =>
        returnMatches.findIndex((row) => row._id === a.reservation!._id) -
        returnMatches.findIndex((row) => row._id === b.reservation!._id)
    )

  return (
    <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-5 flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 font-medium text-primary text-xs uppercase tracking-[0.15em]">
            Hosting workspace
          </p>
          <h1 className="break-words font-bold text-3xl tracking-tight sm:text-4xl">
            Reservations
          </h1>
          <p className="mt-2 text-muted-foreground text-sm">
            Review requests, plan handovers and close out returns.
          </p>
        </div>
        <Button asChild className="min-h-11 gap-2" variant="outline">
          <Link href="/host/dashboard">
            <ArrowLeft aria-hidden="true" className="size-4" />
            Dashboard
          </Link>
        </Button>
      </header>
      <nav
        aria-label="Host tools"
        className="mb-6 flex min-w-0 gap-1 overflow-x-auto border-b pb-2"
      >
        {[
          { label: "Overview", href: "/host/dashboard" },
          { label: "Reservations", href: "/host/reservations" },
          { label: "Vehicles", href: "/host/vehicles/list" },
          { label: "Messages", href: "/messages" },
        ].map((item) => (
          <Button asChild className="min-h-11 shrink-0 font-normal" key={item.href} variant="ghost">
            <Link
              aria-current={item.label === "Reservations" ? "page" : undefined}
              href={item.href}
            >
              {item.label}
            </Link>
          </Button>
        ))}
      </nav>
      <dl className="mb-6 grid grid-cols-3 gap-3 border-b pb-5 sm:gap-8">
        <div className="min-w-0">
          <dt className="text-muted-foreground text-xs sm:text-sm">Pending requests</dt>
          <dd className="mt-1 font-semibold text-2xl">{pendingCount}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground text-xs sm:text-sm">Confirmed rentals</dt>
          <dd className="mt-1 font-semibold text-2xl">{confirmedCount}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground text-xs sm:text-sm">Returns to review</dt>
          <dd className="mt-1 font-semibold text-2xl">{pendingReturnsCount}</dd>
        </div>
      </dl>
      {messageError && (
        <div className="mb-5 rounded-lg border border-destructive/30 p-4 text-sm" role="alert">
          <p>{messageError}</p>
          <Button asChild className="mt-3 min-h-11" size="sm" variant="outline">
            <Link href="/contact">Contact support</Link>
          </Button>
        </div>
      )}
      {approvalError && (
        <div
          className="mb-6 rounded-lg border border-destructive p-4 text-destructive text-sm"
          role="alert"
        >
          {approvalError}
        </div>
      )}

      {pendingReturnsCount > 0 && (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Clock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
            <p className="text-sm leading-relaxed">
              <span className="font-semibold">
                {pendingReturnsCount} return{pendingReturnsCount !== 1 ? "s" : ""} pending review.
              </span>{" "}
              Review the forms submitted by your renters.
            </p>
          </div>
          <Button
            className="min-h-11 shrink-0"
            onClick={() => setSelectedStatus("pending_returns")}
            size="sm"
            variant="outline"
          >
            View returns
          </Button>
        </div>
      )}

      <Tabs
        className="w-full min-w-0 space-y-5"
        onValueChange={setSelectedStatus}
        value={selectedStatus}
      >
        <div className="min-w-0 overflow-x-auto overscroll-x-contain">
          <TabsList
            aria-label="Reservation categories"
            className="h-auto w-max min-w-full justify-start gap-3 rounded-none border-b bg-transparent p-0 sm:gap-5"
          >
            <TabsTrigger
              className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
              value="all"
            >
              All ({allReservations.length})
            </TabsTrigger>
            <TabsTrigger
              className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
              value="pending"
            >
              Pending ({pendingCount})
            </TabsTrigger>
            {(approvedCount > 0 || selectedStatus === "approved") && (
              <TabsTrigger
                className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                value="approved"
              >
                Approved ({approvedCount})
              </TabsTrigger>
            )}
            <TabsTrigger
              className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
              value="confirmed"
            >
              Confirmed ({confirmedCount})
            </TabsTrigger>
            <TabsTrigger
              className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
              value="completed"
            >
              Completed ({completedCount})
            </TabsTrigger>
            {(pendingReturnsCount > 0 || selectedStatus === "pending_returns") && (
              <TabsTrigger
                className="min-h-12 shrink-0 rounded-none border-transparent border-b-2 px-1 py-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                value="pending_returns"
              >
                Returns ({pendingReturnsCount})
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Search reservations"
              className="min-h-11 pr-12 pl-10"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search vehicle, renter, dates or notes"
              value={searchQuery}
            />
            {searchQuery && (
              <Button
                aria-label="Clear reservation search"
                className="absolute top-1/2 right-1 size-11 -translate-y-1/2"
                onClick={clearSearch}
                size="icon"
                variant="ghost"
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            )}
          </div>
          <Select onValueChange={(value: ReservationOrder) => setOrder(value)} value={order}>
            <SelectTrigger aria-label="Reservation order" className="h-11 w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest first</SelectItem>
              <SelectItem value="soonest">Soonest dates</SelectItem>
              <SelectItem value="latest">Latest dates</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <TabsContent value="all">
          {renderList(filteredReservations, {
            icon: Calendar,
            title: "No reservations found",
            subtitle: "Reservations will appear here when renters book your vehicles",
          })}
        </TabsContent>

        <TabsContent value="pending">
          {renderList(pendingReservations, {
            icon: Clock,
            title: "No pending reservations",
            subtitle: "You're all caught up!",
          })}
        </TabsContent>

        <TabsContent value="approved">
          {renderList(approvedReservations, {
            icon: CreditCard,
            title: "No approved reservations",
            subtitle: "Approved reservations awaiting renter payment will appear here",
          })}
        </TabsContent>

        <TabsContent value="confirmed">
          {renderList(confirmedReservations, {
            icon: CheckCircle2,
            title: "No confirmed reservations",
            subtitle: "Upcoming bookings will appear here",
          })}
        </TabsContent>

        <TabsContent value="completed">
          {renderList(completedReservations, {
            icon: CheckCircle2,
            title: "No completed reservations",
            subtitle: "Completed bookings will appear here",
          })}
        </TabsContent>

        <TabsContent value="pending_returns">
          {sortedReturns.length === 0 ? (
            searchQuery.trim() ? (
              searchMiss
            ) : (
              <EmptyState subtitle="All returns have been reviewed" title="No pending returns" />
            )
          ) : (
            <div className="space-y-4">
              {sortedReturns.map((completion) => (
                <HostReturnCard
                  completion={completion}
                  highlightedRef={highlightedRef}
                  isHighlighted={completion.reservation!._id === targetReservation?._id}
                  key={completion._id}
                />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default function HostReservationsPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto max-w-7xl px-4 py-8 text-muted-foreground">
          Loading reservations...
        </div>
      }
    >
      <AccountAuthBoundary
        loadingLabel="Connecting to your reservations..."
        signedOutAction={
          <Button asChild className="min-h-11">
            <Link href="/sign-in?redirect_url=%2Fhost%2Freservations">Sign in</Link>
          </Button>
        }
        signedOutDescription="Sign in to manage your vehicle reservations and returns."
      >
        {(user) => <HostReservationsContent user={user} />}
      </AccountAuthBoundary>
    </Suspense>
  )
}
