"use client"

import { Button } from "@workspace/ui/components/button"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useEffect, useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { ErrorBoundary } from "@/components/error-boundary"
import { api, type Id } from "@/lib/convex"
import { paidSeatOffersEnabled } from "@/lib/grid-rollout"

type WorkspaceData = FunctionReturnType<typeof api.seatWorkspace.driver>
type Offer = WorkspaceData["offers"][number]
type Booking = WorkspaceData["bookings"][number]
type Filter = "all" | "active" | "history"
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const selectClass = "min-h-11 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
const historicalBookings = new Set(["cancelled", "declined", "expired", "completed"])
const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)
const words = (value: string) => value.replaceAll("_", " ")

function dateOnly(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  if (
    !DATE_ONLY_RE.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    return value
  return date.toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "medium" })
}
function isoTime(value: number) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}
function eventInstant(value: number, timeZone: string) {
  const iso = isoTime(value)
  if (!iso) return "Date unavailable"
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(value)
  } catch {
    return `${iso} (UTC; event timezone unavailable)`
  }
}
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}
function inventoryState(offer: Offer, now: number) {
  const inventory = offer.inventory
  const passed = inventory.expiresAt !== undefined && now >= inventory.expiresAt
  return passed && ["held", "waitlisted", "ready"].includes(inventory.status)
    ? "expired"
    : inventory.status
}
function offerIsActive(offer: Offer, now: number) {
  if (["review", "confirmed"].includes(offer.inventory.status)) return true
  return (
    offer.status === "proposed" &&
    offer.current &&
    !["expired", "released"].includes(inventoryState(offer, now))
  )
}
function countdown(deadline: number, now: number) {
  const minutes = Math.ceil(Math.max(0, deadline - now) / 60_000)
  if (minutes === 0) return "Deadline reached"
  const hours = Math.floor(minutes / 60)
  return `${hours ? `${hours}h ` : ""}${minutes % 60}m remaining`
}
function RolloutNotice() {
  return (
    <aside
      aria-label="Signing and payment availability"
      className="space-y-3 rounded-xl border p-4 sm:p-5"
    >
      <p className="font-semibold">Review and manage your seat plans</p>
      <p className="text-muted-foreground text-sm">
        Signing and payment are currently unavailable. You can review details and contact the team.
        An inquiry reserves nothing. A temporary inventory hold is not a confirmed booking, and a
        payment redirect never confirms a purchase.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button aria-describedby="seat-controls-unavailable" disabled variant="outline">
          Sign agreement — unavailable
        </Button>
        <Button aria-describedby="seat-controls-unavailable" disabled variant="outline">
          Pay for seat — unavailable
        </Button>
      </div>
      <p className="text-muted-foreground text-xs" id="seat-controls-unavailable">
        You cannot sign or make a seat payment from this workspace.
      </p>
    </aside>
  )
}
function Unavailable() {
  return (
    <section className="mx-auto max-w-5xl space-y-4">
      <Link className="text-primary underline" href="/motorsports?view=seats">
        ← The Grid
      </Link>
      <h1 className="font-bold text-3xl">Seat workspace</h1>
      <p>The seat workspace is not available in this environment yet.</p>
    </section>
  )
}
function WorkspaceBoundary({ children }: { children: React.ReactNode }) {
  const [attempt, setAttempt] = useState(0)
  return (
    <ErrorBoundary
      fallback={
        <div className="space-y-3 rounded-xl border p-5">
          <p role="alert">
            This private workspace is unavailable to this account. Check your team organization and
            financial access, or try again.
          </p>
          <Button onClick={() => setAttempt((value) => value + 1)} variant="outline">
            Try workspace again
          </Button>
        </div>
      }
      key={attempt}
    >
      {children}
    </ErrorBoundary>
  )
}
export function PaidSeatWorkspace() {
  if (!paidSeatOffersEnabled()) return <Unavailable />
  return (
    <AccountAuthBoundary
      loadingLabel="Connecting to your seat workspace…"
      signedOutDescription="Sign in to review your private seat offers and booking history."
    >
      {() => (
        <WorkspaceBoundary>
          <WorkspaceHome />
        </WorkspaceBoundary>
      )}
    </AccountAuthBoundary>
  )
}
function WorkspaceHome() {
  const grid = useQuery(api.grid.workspace, {})
  const [scope, setScope] = useState<"driver" | "team">("driver")
  const [team, setTeam] = useState("")
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <Link className="text-primary underline" href="/motorsports?view=seats">
          ← The Grid
        </Link>
        <p className="text-primary text-xs uppercase tracking-[0.18em]">Your next race</p>
        <h1 className="font-bold text-3xl sm:text-4xl">Seat workspace</h1>
        <p className="max-w-2xl text-muted-foreground">
          Your offers, inventory windows and booking history, together in one place.
        </p>
        <nav aria-label="Seat workspace tools" className="flex flex-wrap gap-4 text-sm">
          <Link className="text-primary underline" href="/motorsports/offers">
            Explore and manage offers
          </Link>
          <Link className="text-primary underline" href="/motorsports/manage">
            Seat announcements
          </Link>
        </nav>
      </header>
      <RolloutNotice />
      <section aria-labelledby="workspace-view-heading" className="space-y-5">
        <h2 className="font-semibold text-xl" id="workspace-view-heading">
          Your workspace
        </h2>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="min-w-0 space-y-2">
            <span className="block font-medium text-sm">View</span>
            <select
              aria-label="Workspace view"
              className={selectClass}
              onChange={(event) => setScope(event.target.value as "driver" | "team")}
              value={scope}
            >
              <option value="driver">As a driver</option>
              <option value="team">For a team</option>
            </select>
          </label>
          {scope === "team" && (
            <label className="min-w-0 space-y-2">
              <span className="block font-medium text-sm">Team</span>
              <select
                aria-label="Workspace team"
                className={selectClass}
                onChange={(event) => setTeam(event.target.value)}
                value={team}
              >
                <option value="">Choose a team</option>
                {grid?.teams.map((item) => (
                  <option key={item._id} value={item._id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {scope === "team" && (
          <p className="text-muted-foreground text-sm">
            Team financial access requires explicit authorization. Team membership alone does not
            grant access to offers, bookings or personal inboxes.
          </p>
        )}
        {scope === "team" && grid === undefined && <output>Loading your teams…</output>}
        {scope === "team" && grid?.teams.length === 0 && (
          <p>No teams are available in this account context.</p>
        )}
        {scope === "team" && !team ? (
          <p>Choose a team to view its authorized financial workspace.</p>
        ) : (
          <WorkspaceBoundary key={`${scope}:${team}`}>
            <WorkspaceRecords scope={scope} teamId={team as Id<"teams">} />
          </WorkspaceBoundary>
        )}
      </section>
    </div>
  )
}
function WorkspaceRecords({ scope, teamId }: { scope: "driver" | "team"; teamId: Id<"teams"> }) {
  const driver = useQuery(api.seatWorkspace.driver, scope === "driver" ? {} : "skip")
  const team = useQuery(api.seatWorkspace.team, scope === "team" ? { teamId } : "skip")
  const data = scope === "driver" ? driver : team
  const [filter, setFilter] = useState<Filter>("all")
  const now = useNow()
  if (data === undefined) return <output>Loading seat offers and bookings…</output>
  const offers = data.offers.filter(
    (offer) => filter === "all" || offerIsActive(offer, now) === (filter === "active")
  )
  const bookings = data.bookings.filter(
    (booking) =>
      filter === "all" ||
      (booking.refundSummary.requiresReview || !historicalBookings.has(booking.status)) ===
        (filter === "active")
  )
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="text-muted-foreground text-sm">
          Showing the latest 100 offers and 100 existing bookings for this view.
        </p>
        <label className="w-full space-y-2 sm:w-52">
          <span className="block font-medium text-sm">Show</span>
          <select
            aria-label="Workspace status filter"
            className={selectClass}
            onChange={(event) => setFilter(event.target.value as Filter)}
            value={filter}
          >
            <option value="all">All records</option>
            <option value="active">Active</option>
            <option value="history">History</option>
          </select>
        </label>
      </div>
      <section aria-labelledby="workspace-offers-heading" className="space-y-4">
        <h3 className="font-semibold text-xl" id="workspace-offers-heading">
          Seat offers <span className="text-muted-foreground">({offers.length})</span>
        </h3>
        {offers.length === 0 ? (
          <p className="rounded-xl border p-5 text-muted-foreground">
            No offers match this view. A private proposal will appear here when a team sends one.
          </p>
        ) : (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            {offers.map((offer) => (
              <OfferCard key={offer._id} now={now} offer={offer} />
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="workspace-bookings-heading" className="space-y-4">
        <h3 className="font-semibold text-xl" id="workspace-bookings-heading">
          Existing bookings <span className="text-muted-foreground">({bookings.length})</span>
        </h3>
        <p className="text-muted-foreground text-sm">
          These bookings keep their agreed deposit and balance terms. New offers show a single
          full-payment quote.
        </p>
        {bookings.length === 0 ? (
          <p className="rounded-xl border p-5 text-muted-foreground">
            No existing bookings match this view.
          </p>
        ) : (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            {bookings.map((booking) => (
              <BookingCard booking={booking} key={booking._id} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
function DriverAccount({ name }: { name?: string }) {
  return (
    <p className="break-words text-sm">
      {name && name !== "Driver account" ? `Driver account: ${name}` : "Driver account"}
    </p>
  )
}
function OfferCard({ offer, now }: { offer: Offer; now: number }) {
  const status = inventoryState(offer, now)
  const messages: Record<string, string> = {
    confirmed:
      "Full payment and seat purchase confirmed. Contact support for cancellation or refund review.",
    none: "No seat reserved. Ask the team to review your proposal.",
    held: "Temporarily held. Signing and payment remain unavailable.",
    waitlisted: "Waitlisted; no seat is reserved. Team approval is required when capacity opens.",
    ready: "Ready for team review; no seat is reserved yet.",
    expired: "Inventory deadline reached. Ask the team for a fresh proposal.",
    released: "Inventory released. This record is retained as history.",
    review: offer.inventory.holdsInventory
      ? "Operator review required; inventory remains held."
      : "Operator review required; no seat is reserved.",
  }
  return (
    <article className="min-w-0 space-y-4 rounded-xl border p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-muted-foreground text-sm">{offer.teamName}</p>
          <h4 className="break-words font-semibold text-xl">{offer.eventName}</h4>
        </div>
        <span className="rounded-full border px-3 py-1 text-xs">
          {offer.current || ["review", "confirmed"].includes(status) ? words(status) : "History"} ·
          v{offer.revision}
        </span>
      </div>
      <DriverAccount name={offer.driverAccountName} />
      <p className="break-words text-sm">
        {offer.carLabel} · {offer.venue}
      </p>
      <p className="text-sm">
        Check-in:{" "}
        <time dateTime={isoTime(offer.checkInAt)}>
          {eventInstant(offer.checkInAt, offer.timeZone)}
        </time>{" "}
        ({offer.timeZone})
      </p>
      <dl className="space-y-2 border-y py-4 text-sm">
        <Amount title="Seat price" value={offer.priceCents} />
        <Amount title="Card processing fee" value={offer.cardFeeCents} />
        <Amount title="Full total · USD" value={offer.totalCents} />
      </dl>
      <p className="text-muted-foreground text-xs">
        US card schedule: grossed-up 2.9% + $0.30. International card surcharges are not included.
      </p>
      <div className="space-y-1 text-sm">
        <p>
          {offer.current || ["review", "confirmed"].includes(status)
            ? messages[status]
            : "Historical or changed proposal. Review its exact version before requesting any new action."}
        </p>
        {offer.inventory.expiresAt !== undefined && status !== "confirmed" && (
          <p className="text-muted-foreground">
            Inventory deadline:{" "}
            <time dateTime={isoTime(offer.inventory.expiresAt)}>
              {eventInstant(offer.inventory.expiresAt, offer.timeZone)}
            </time>{" "}
            ({offer.timeZone})
            {offer.current && ["held", "waitlisted", "ready", "expired"].includes(status)
              ? ` · ${countdown(offer.inventory.expiresAt, now)}`
              : ""}
          </p>
        )}
      </div>
      <Button asChild className="min-h-11 w-full sm:w-auto" variant="outline">
        <Link href={`/motorsports/offers/${offer._id}`}>Review offer and next steps</Link>
      </Button>
    </article>
  )
}
function Amount({ title, value }: { title: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1">
      <dt>{title}</dt>
      <dd className="font-medium">{money(value)}</dd>
    </div>
  )
}
function PaymentStatus({ value }: { value?: string }) {
  return <>{value ? words(value) : "Not recorded"}</>
}
function RefundStatus({ summary }: { summary: Booking["refundSummary"] }) {
  const supportedCurrency = summary.attempts.every(
    (attempt) => attempt.currency.toLowerCase() === "usd"
  )
  return (
    <section aria-label="Refund status" className="space-y-2 border-t pt-4 text-sm">
      <h3 className="font-semibold">Refund status</h3>
      {summary.requiresReview && (
        <p className="font-medium">
          Operator settlement review is on hold. This does not mean a refund succeeded or a payout
          hold was released.
        </p>
      )}
      {summary.attempts.length === 0 ? (
        <p>No refund attempt is recorded.</p>
      ) : (
        <>
          {supportedCurrency ? (
            <dl className="space-y-2">
              <Amount title="Requested" value={summary.requestedAmountCents} />
              <Amount title="Confirmed returned" value={summary.settledAmountCents} />
            </dl>
          ) : (
            <p>Refund amounts need support review because an unsupported currency is recorded.</p>
          )}
          <ul className="space-y-3">
            {summary.attempts.map((attempt, index) => (
              <li
                className="space-y-1 rounded-lg border p-3"
                key={`${attempt.phase}:${attempt.updatedAt}:${index}`}
              >
                <p className="font-medium capitalize">
                  {attempt.phase} · {words(attempt.status)}
                </p>
                <p>
                  {attempt.currency.toLowerCase() === "usd" ? (
                    <>
                      Requested: {money(attempt.requestedAmountCents)} · Confirmed returned:{" "}
                      {money(attempt.settledAmountCents)}
                    </>
                  ) : (
                    "Amounts unavailable; unsupported currency."
                  )}
                </p>
                <p className="text-muted-foreground">
                  {attempt.status === "succeeded" && attempt.currency.toLowerCase() === "usd"
                    ? "The returned amount above is confirmed by reconciliation."
                    : "This attempt does not establish a completed customer refund."}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
function BookingCard({ booking }: { booking: Booking }) {
  return (
    <article className="min-w-0 space-y-4 rounded-xl border p-4 sm:p-6">
      <div className="flex flex-wrap justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-muted-foreground text-sm">{booking.teamName}</p>
          <h4 className="break-words font-semibold text-xl">{booking.eventName}</h4>
        </div>
        <span className="text-sm capitalize">{words(booking.status)}</span>
      </div>
      <DriverAccount name={booking.driverAccountName} />
      <p className="break-words text-sm">{booking.carLabel}</p>
      <p className="text-muted-foreground text-sm">
        {dateOnly(booking.startDate)} – {dateOnly(booking.endDate)}
      </p>
      <dl className="space-y-2 text-sm">
        <Amount title="Stored seat price · USD" value={booking.priceCents} />
        <div className="flex flex-wrap justify-between gap-3">
          <dt>Deposit</dt>
          <dd>
            <PaymentStatus value={booking.depositPaymentStatus} />
          </dd>
        </div>
        <div className="flex flex-wrap justify-between gap-3">
          <dt>Balance</dt>
          <dd>
            <PaymentStatus value={booking.balancePaymentStatus} />
          </dd>
        </div>
      </dl>
      {booking.refundSummary.requiresReview && (
        <p className="text-sm">Operator settlement review is on hold.</p>
      )}
      <Button asChild className="min-h-11 w-full sm:w-auto" variant="outline">
        <Link href={`/motorsports/bookings/${booking._id}`}>View booking history</Link>
      </Button>
    </article>
  )
}
export function PaidSeatBookingDetail({ id }: { id: Id<"seatBookings"> }) {
  if (!paidSeatOffersEnabled()) return <Unavailable />
  return (
    <AccountAuthBoundary
      loadingLabel="Connecting to your booking history…"
      signedOutDescription="Sign in with an account authorized to view this booking."
    >
      {() => (
        <WorkspaceBoundary>
          <BookingDetail id={id} />
        </WorkspaceBoundary>
      )}
    </AccountAuthBoundary>
  )
}
function BookingDetail({ id }: { id: Id<"seatBookings"> }) {
  const booking = useQuery(api.seatWorkspace.booking, { bookingId: id })
  if (booking === undefined) return <output>Loading booking history…</output>
  if (!booking) return <p role="alert">This private booking is unavailable to this account.</p>
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-3">
        <Link className="text-primary underline" href="/motorsports/bookings">
          ← Seat workspace
        </Link>
        <p className="text-primary text-xs uppercase tracking-[0.18em]">Existing bookings</p>
        <h1 className="break-words font-bold text-3xl">{booking.eventName}</h1>
        <p className="break-words text-muted-foreground">
          {booking.teamName} · {booking.carLabel}
        </p>
        <DriverAccount name={booking.driverAccountName} />
        <p className="text-sm">
          {dateOnly(booking.startDate)} – {dateOnly(booking.endDate)}
        </p>
        <p className="capitalize">Booking status: {words(booking.status)}</p>
      </header>
      <RolloutNotice />
      <section
        aria-labelledby="legacy-price-heading"
        className="space-y-4 rounded-xl border p-4 sm:p-6"
      >
        <h2 className="font-semibold text-xl" id="legacy-price-heading">
          Stored booking amounts
        </h2>
        <dl className="space-y-2 text-sm">
          <Amount title="Seat price · USD" value={booking.priceCents} />
          <Amount title="Deposit amount" value={booking.depositCents} />
          <Amount title="Balance amount" value={booking.balanceCents} />
          <div className="flex flex-wrap justify-between gap-3">
            <dt>Deposit payment status</dt>
            <dd>
              <PaymentStatus value={booking.depositPaymentStatus} />
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-3">
            <dt>Balance payment status</dt>
            <dd>
              <PaymentStatus value={booking.balancePaymentStatus} />
            </dd>
          </div>
        </dl>
        <p className="text-muted-foreground text-sm">
          These are the existing record's stored amounts. Historical processor fees are not
          inferred, and no new checkout is offered here. Missing payment status is not evidence of
          payment.
        </p>
        <RefundStatus summary={booking.refundSummary} />
      </section>
      <section className="space-y-3 rounded-xl border p-4 sm:p-6">
        <h2 className="font-semibold text-xl">Support and conversation</h2>
        <p className="text-muted-foreground text-sm">
          Cancellation and refund records are shown above. Contact support for an existing booking;
          this workspace does not initiate a cancellation, refund or money movement.
        </p>
        <nav aria-label="Booking support" className="flex flex-wrap gap-3">
          <Button asChild variant="outline">
            <Link href="/contact">Contact support</Link>
          </Button>
          {booking.conversationId && (
            <Button asChild variant="outline">
              <Link href={`/messages/${booking.conversationId}`}>Open booking conversation</Link>
            </Button>
          )}
        </nav>
        <p className="text-muted-foreground text-xs">
          Personal conversations are visible only to their participants. Team financial access does
          not grant another person's inbox.
        </p>
      </section>
    </div>
  )
}
