"use client"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { type FormEvent, useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { ErrorBoundary } from "@/components/error-boundary"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"
import { paidSeatOffersEnabled } from "@/lib/grid-rollout"
import { centsToDollarInput, dollarsToCents } from "@/lib/rental-money"
import { PaidSeatCheckout } from "./paid-seat-checkout"
import { PaidSeatRefundStatus } from "./paid-seat-refund-status"

const OFFSET_RE = /(Z|[+-]\d{2}:\d{2})$/i
const notice = "Review offers and inventory status below. Signing and payment are not enabled."
const selectClass = "min-h-11 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)
type Experience = "beginner" | "intermediate" | "advanced" | "professional"

type Inventory = {
  status: "none" | "held" | "waitlisted" | "ready" | "expired" | "released" | "review" | "confirmed"
  expiresAt?: number
  holdsInventory: boolean
}

function InventoryStatus({
  inventory,
  timeZone = "UTC",
}: {
  inventory?: Inventory
  timeZone?: string
}) {
  const timedOut = inventory?.expiresAt !== undefined && inventory.expiresAt <= Date.now()
  const status =
    timedOut && ["held", "waitlisted", "ready"].includes(inventory?.status ?? "")
      ? "expired"
      : (inventory?.status ?? "none")
  const messages = {
    confirmed:
      "Full payment and seat purchase confirmed. Contact support for cancellation or refund review.",
    none: "No seat is reserved. Team approval is required to request an inventory hold.",
    held: "Seat held temporarily for this offer. Signing and payment are not enabled.",
    waitlisted:
      "Waitlisted. No seat is reserved; a team manager must approve again when capacity is available.",
    ready:
      "Ready for team review. No seat is reserved; fresh team approval is required to claim available capacity.",
    expired: "Inventory window expired. No seat is reserved; contact the team for a fresh review.",
    released: "Inventory released. This offer no longer reserves a seat; its history is preserved.",
    review: inventory?.holdsInventory
      ? "Operator review required. Inventory remains held; signing and payment are unavailable."
      : "Operator review required. No seat is reserved; signing and payment are unavailable.",
  }
  return (
    <div className="w-full min-w-0 space-y-2 rounded-lg border p-4 text-sm" role="status">
      <p className="font-medium">{messages[status]}</p>
      {inventory?.expiresAt !== undefined &&
        status !== "none" &&
        status !== "released" &&
        status !== "confirmed" && (
          <p>
            {status === "held" ? "Hold expires" : "Inventory deadline"}:{" "}
            <time dateTime={new Date(inventory.expiresAt).toISOString()}>
              {new Date(inventory.expiresAt).toLocaleString("en-US", {
                timeZone,
                dateStyle: "medium",
                timeStyle: "short",
              })}{" "}
              ({timeZone})
            </time>
          </p>
        )}
      <p className="text-muted-foreground">
        Approval creates a combined signing/payment hold of up to 48 hours, capped at event
        check-in, only when inventory is available. Waitlisting reserves nothing. The server
        confirms availability and expiry; refreshing or approving again does not extend an existing
        hold.
      </p>
    </div>
  )
}

function Unavailable() {
  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <Link className="text-primary" href="/motorsports?view=seats">
        ← The Grid
      </Link>
      <h1 className="font-bold text-3xl">Seat offers</h1>
      <p>Versioned seat offers are not available in this environment yet.</p>
      <p className="text-muted-foreground">Existing announcements and inquiries are unchanged.</p>
    </section>
  )
}
export function PaidSeatOffers() {
  if (!paidSeatOffersEnabled()) return <Unavailable />
  return (
    <AccountAuthBoundary
      loadingLabel="Loading your seat offers…"
      signedOutDescription="Sign in to review your private offers or manage team offers."
    >
      {() => <OffersHome />}
    </AccountAuthBoundary>
  )
}
export function PaidSeatOfferDetail({ id }: { id: Id<"paidSeatOffers"> }) {
  if (!paidSeatOffersEnabled()) return <Unavailable />
  return (
    <AccountAuthBoundary
      loadingLabel="Connecting to your offer…"
      signedOutDescription="Sign in with the account named in this private offer."
    >
      {() => (
        <ErrorBoundary
          fallback={<p role="alert">This private offer is unavailable to this account.</p>}
        >
          <OfferDetail id={id} />
        </ErrorBoundary>
      )}
    </AccountAuthBoundary>
  )
}
function OffersHome() {
  const grid = useQuery(api.grid.workspace, {})
  const catalog = useQuery(api.paidSeatOffers.catalog, {})
  const offers = useQuery(api.paidSeatOffers.mine, {})
  const [team, setTeam] = useState("")
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="space-y-3">
        <Link className="text-primary" href="/motorsports?view=seats">
          ← The Grid
        </Link>
        <h1 className="font-bold text-3xl">Seat offers</h1>
        <Link
          className="inline-flex min-h-11 items-center text-primary underline"
          href="/motorsports/bookings"
        >
          Your seat workspace
        </Link>
        <p className="max-w-2xl text-muted-foreground">
          One event, one car and clear terms. Review the exact version before the future signing and
          payment steps.
        </p>
        <p className="rounded-lg border p-4 text-sm">{notice}</p>
      </header>
      <section aria-labelledby="offer-catalog-title" className="space-y-4">
        <h2 className="font-semibold text-xl" id="offer-catalog-title">
          Explore priced seat proposals
        </h2>
        <p className="text-muted-foreground text-sm">
          Send an inquiry to discuss the event. Inquiries are free and reserve nothing.
        </p>
        {catalog === undefined ? (
          <output>Loading event listings…</output>
        ) : catalog.length === 0 ? (
          <p className="text-muted-foreground">No priced listings are available for review yet.</p>
        ) : (
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            {catalog.map((listing) => (
              <article className="min-w-0 space-y-3 rounded-xl border p-5" key={listing._id}>
                <h3 className="break-words font-semibold text-xl">{listing.terms.title}</h3>
                <p className="text-sm">
                  {listing.context.teamName} · {listing.context.eventName}
                </p>
                <p className="text-muted-foreground text-sm">
                  {listing.context.carMake} {listing.context.carModel} · {listing.context.venue}
                </p>
                <dl className="space-y-1 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt>Seat price</dt>
                    <dd>{money(listing.terms.priceCents)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Card fee</dt>
                    <dd>{money(listing.cardFeeCents)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 font-semibold">
                    <dt>Full total</dt>
                    <dd>{money(listing.totalCents)}</dd>
                  </div>
                </dl>
                <p className="text-muted-foreground text-xs">
                  US card fee schedule. Listed seats are not reserved.
                </p>
                <Button asChild variant="outline">
                  <Link
                    href={
                      listing.announcementId
                        ? `/motorsports/seats/${listing.announcementId}`
                        : `/motorsports/teams/${listing.teamId}`
                    }
                  >
                    {listing.announcementId
                      ? "View announcement and inquire"
                      : "View team and contact"}
                  </Link>
                </Button>
              </article>
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="your-offers-title" className="space-y-3">
        <h2 className="font-semibold text-xl" id="your-offers-title">
          Your driver offers
        </h2>
        {offers === undefined ? (
          <output>Loading offers…</output>
        ) : offers.length ? (
          <ul className="space-y-3">
            {offers.map((offer) => (
              <li className="rounded-lg border p-4" key={offer._id}>
                <Link
                  className="break-words text-primary underline"
                  href={`/motorsports/offers/${offer._id}`}
                >
                  Review offer · version {offer.revision}
                </Link>
                <p className="mt-1 text-sm capitalize">{offer.status}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Private offers from teams will appear here.</p>
        )}
      </section>
      <section aria-labelledby="team-offers-title" className="space-y-4">
        <h2 className="font-semibold text-xl" id="team-offers-title">
          Team workspace
        </h2>
        <p className="text-muted-foreground text-sm">
          A verified seller or explicitly authorized financial manager can draft listings and send
          private proposals. Ordinary team membership does not grant financial access.
        </p>
        <label className="block max-w-md space-y-2">
          Team
          <select
            aria-label="Offer team"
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
        {grid === undefined && <output>Loading your teams…</output>}
        {team && (
          <ErrorBoundary
            fallback={
              <p role="alert">
                Financial management access is unavailable for this team. Select the team's verified
                organization and confirm your financial authorization.
              </p>
            }
            key={team}
          >
            <TeamOffers teamId={team as Id<"teams">} />
          </ErrorBoundary>
        )}
      </section>
    </div>
  )
}
function TeamOffers({ teamId }: { teamId: Id<"teams"> }) {
  const data = useQuery(api.paidSeatOffers.workspace, { teamId })
  const setStatus = useMutation(api.paidSeatOffers.setListingStatus)
  const withdraw = useMutation(api.paidSeatOffers.withdraw)
  const approveInventory = useMutation(api.paidSeatInventory.approve)
  const [editing, setEditing] = useState<Id<"paidSeatListings"> | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const active = useAccountActivity()
  if (data === undefined) return <output>Loading team offers…</output>
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
    } catch {
      if (active())
        setError(
          "Unable to save. Reload the current revision and check event details and financial access."
        )
    } finally {
      if (active()) setBusy(false)
    }
  }
  const current = data.listings.find((listing) => listing._id === editing)
  return (
    <div className="space-y-6">
      {error && <p role="alert">{error}</p>}
      <ListingForm
        data={data}
        editing={current}
        key={editing ?? "new"}
        onCancel={() => setEditing(null)}
        onSaved={() => setEditing(null)}
      />
      <section aria-labelledby="listings-title" className="space-y-4">
        <h3 className="font-semibold text-lg" id="listings-title">
          Event listings
        </h3>
        {data.listings.length === 0 && (
          <p className="text-muted-foreground">
            Create a draft with an explicit car and calendar event.
          </p>
        )}
        {data.listings.map((listing) => (
          <article className="min-w-0 space-y-3 rounded-xl border p-4 sm:p-6" key={listing._id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h4 className="break-words font-semibold">
                {listing.version?.terms.title ?? "Listing"}
              </h4>
              <span className="text-sm capitalize">
                {listing.status} · revision {listing.revision}
              </span>
            </div>
            <p className="text-sm">
              {listing.version?.context.eventName} · {listing.version?.context.carMake}{" "}
              {listing.version?.context.carModel}
            </p>
            <p>
              {money(listing.version?.terms.priceCents ?? 0)} base ·{" "}
              {listing.version?.terms.seatCount} listed seats
            </p>
            <p className="text-muted-foreground text-sm">
              Listed seat counts are not a reservation or availability guarantee.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                disabled={busy}
                onClick={() => setEditing(listing._id)}
                type="button"
                variant="outline"
              >
                Edit new revision
              </Button>
              {listing.status !== "published" && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      setStatus({
                        listingId: listing._id,
                        expectedRevision: listing.revision,
                        status: "published",
                      })
                    )
                  }
                  type="button"
                >
                  Publish for offer review
                </Button>
              )}
              {listing.status !== "closed" && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      setStatus({
                        listingId: listing._id,
                        expectedRevision: listing.revision,
                        status: "closed",
                      })
                    )
                  }
                  type="button"
                  variant="outline"
                >
                  Close listing
                </Button>
              )}
            </div>
          </article>
        ))}
      </section>
      <IssueForm data={data} />
      <section aria-labelledby="issued-title" className="space-y-3">
        <h3 className="font-semibold text-lg" id="issued-title">
          Issued private offers
        </h3>
        <p className="text-muted-foreground text-sm">
          Withdrawing an unpaid offer releases its inventory hold and preserves its history. No
          refund or payment is initiated.
        </p>
        {data.offers.length === 0 && (
          <p className="text-muted-foreground">No private offers issued.</p>
        )}
        {data.offers.map((offer) => (
          <article
            className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
            key={offer._id}
          >
            <Link
              className="break-words text-primary underline"
              href={`/motorsports/offers/${offer._id}`}
            >
              Review offer · version {offer.revision} · {offer.status}
            </Link>
            <InventoryStatus inventory={offer.inventory} />
            {offer.canApproveInventory && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(() =>
                    approveInventory({ offerId: offer._id, expectedRevision: offer.revision })
                  )
                }
                type="button"
              >
                Approve seat / waitlist
              </Button>
            )}
            {offer.canWithdraw && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(() => withdraw({ offerId: offer._id, expectedRevision: offer.revision }))
                }
                variant="outline"
              >
                Withdraw offer
              </Button>
            )}
          </article>
        ))}
      </section>
    </div>
  )
}

type WorkspaceData = NonNullable<ReturnType<typeof useQuery<typeof api.paidSeatOffers.workspace>>>
function ListingForm({
  data,
  editing,
  onSaved,
  onCancel,
}: {
  data: WorkspaceData
  editing?: WorkspaceData["listings"][number]
  onSaved: () => void
  onCancel: () => void
}) {
  const version = editing?.version
  const [expectedRevision] = useState(editing?.revision ?? 0)
  const save = useMutation(api.paidSeatOffers.saveListing)
  const [car, setCar] = useState(editing?.teamCarId ?? "")
  const [event, setEvent] = useState(editing?.teamEventId ?? "")
  const [checkIn, setCheckIn] = useState(
    version ? new Date(version.context.checkInAt).toISOString() : ""
  )
  const [timeZone, setTimeZone] = useState(version?.context.timeZone ?? "")
  const [title, setTitle] = useState(version?.terms.title ?? "")
  const [description, setDescription] = useState(version?.terms.description ?? "")
  const [seats, setSeats] = useState(String(version?.terms.seatCount ?? 1))
  const [price, setPrice] = useState(version ? centsToDollarInput(version.terms.priceCents) : "")
  const [experience, setExperience] = useState<Experience>(
    version?.terms.minimumExperience ?? "beginner"
  )
  const [eligibility, setEligibility] = useState(version?.terms.eligibility ?? "")
  const [entitlement, setEntitlement] = useState(version?.terms.entitlement ?? "")
  const [inclusions, setInclusions] = useState(version?.terms.inclusions ?? "")
  const [exclusions, setExclusions] = useState(version?.terms.exclusions ?? "")
  const [resolved, setResolved] = useState(version?.terms.mandatoryChargesResolved ?? false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("")
  const active = useAccountActivity()
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError("")
    setSuccess("")
    const priceCents = dollarsToCents(price),
      seatCount = Number(seats),
      checkInAt = Date.parse(checkIn)
    if (
      priceCents === null ||
      priceCents < 100 ||
      !Number.isInteger(seatCount) ||
      seatCount < 1 ||
      seatCount > 20 ||
      !Number.isFinite(checkInAt) ||
      !OFFSET_RE.test(checkIn)
    ) {
      setError(
        "Use a valid dollar price, 1–20 seats and an explicit check-in timestamp with Z or a UTC offset."
      )
      return
    }
    setBusy(true)
    try {
      await save({
        teamCarId: car as Id<"teamCars">,
        teamEventId: event as Id<"teamEvents">,
        expectedRevision,
        checkInAt,
        timeZone,
        terms: {
          title,
          description,
          seatCount,
          priceCents,
          minimumExperience: experience,
          eligibility,
          entitlement,
          inclusions,
          exclusions,
          mandatoryChargesResolved: resolved,
        },
      })
      if (active()) {
        setSuccess("Draft revision saved. Publish it separately for offer review.")
        onSaved()
      }
    } catch {
      if (active())
        setError(
          "Unable to save the draft. Check matching event dates, timezone, car, current revision and financial access."
        )
    } finally {
      if (active()) setBusy(false)
    }
  }
  return (
    <form
      aria-label="Paid-seat listing"
      className="space-y-4 rounded-xl border p-4 sm:p-6"
      onSubmit={submit}
    >
      <h3 className="font-semibold text-lg">
        {editing
          ? `Edit listing · new revision after ${expectedRevision}`
          : "Draft a priced seat listing"}
      </h3>
      <p className="text-muted-foreground text-sm">
        Select existing records explicitly. Changing terms creates a new revision; previous offers
        keep their original history.
      </p>
      {error && <p role="alert">{error}</p>}
      {success && <output className="block">{success}</output>}
      <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={busy}>
        <label className="min-w-0 space-y-2">
          Car and endurance event
          <select
            aria-label="Offer car"
            className={selectClass}
            disabled={!!editing}
            onChange={(e) => setCar(e.target.value)}
            required
            value={car}
          >
            <option value="">Choose an existing car</option>
            {data.cars.map((item) => (
              <option key={item._id} value={item._id}>
                {item.make} {item.model} · {item.eventName} · {item.startDate}–{item.endDate}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 space-y-2">
          Grid calendar event
          <select
            aria-label="Offer calendar event"
            className={selectClass}
            disabled={!!editing}
            onChange={(e) => setEvent(e.target.value)}
            required
            value={event}
          >
            <option value="">Choose an existing event</option>
            {data.teamEvents.map((item) => (
              <option key={item._id} value={item._id}>
                {item.title} · {item.date}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 space-y-2" htmlFor="paid-seat-check-in">
          Check-in timestamp
          <Input
            aria-label="Check-in timestamp"
            id="paid-seat-check-in"
            onChange={(e) => setCheckIn(e.target.value)}
            placeholder="2099-06-01T08:00:00-04:00"
            required
            value={checkIn}
          />
          <span className="block text-muted-foreground text-xs">
            Include Z or a UTC offset. No date-only or midnight default.
          </span>
        </label>
        <label className="min-w-0 space-y-2" htmlFor="paid-seat-timezone">
          Event timezone
          <Input
            aria-label="Event timezone"
            id="paid-seat-timezone"
            onChange={(e) => setTimeZone(e.target.value)}
            placeholder="America/New_York"
            required
            value={timeZone}
          />
        </label>
        <label className="space-y-2 sm:col-span-2" htmlFor="paid-seat-title">
          Title
          <Input
            aria-label="Listing title"
            id="paid-seat-title"
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            required
            value={title}
          />
        </label>
        <label className="space-y-2 sm:col-span-2" htmlFor="paid-seat-description">
          Description
          <Textarea
            aria-label="Listing description"
            id="paid-seat-description"
            maxLength={3000}
            onChange={(e) => setDescription(e.target.value)}
            required
            value={description}
          />
        </label>
        <label className="space-y-2" htmlFor="paid-seat-count">
          Listed seats
          <Input
            aria-label="Listed seats"
            id="paid-seat-count"
            max={20}
            min={1}
            onChange={(e) => setSeats(e.target.value)}
            required
            step={1}
            type="number"
            value={seats}
          />
        </label>
        <label className="space-y-2" htmlFor="paid-seat-price">
          Full seat price (USD)
          <Input
            aria-label="Full seat price (USD)"
            id="paid-seat-price"
            inputMode="decimal"
            onChange={(e) => setPrice(e.target.value)}
            placeholder="1000.00"
            required
            value={price}
          />
        </label>
        <label className="space-y-2">
          Minimum experience
          <select
            aria-label="Minimum experience"
            className={selectClass}
            onChange={(e) => setExperience(e.target.value as Experience)}
            value={experience}
          >
            {["beginner", "intermediate", "advanced", "professional"].map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-2 sm:col-span-2" htmlFor="paid-seat-eligibility">
          Eligibility requirements
          <Textarea
            aria-label="Eligibility requirements"
            id="paid-seat-eligibility"
            maxLength={3000}
            onChange={(e) => setEligibility(e.target.value)}
            required
            value={eligibility}
          />
        </label>
        <label className="space-y-2 sm:col-span-2" htmlFor="paid-seat-entitlement">
          Seat or stint entitlement
          <Textarea
            aria-label="Seat entitlement"
            id="paid-seat-entitlement"
            maxLength={3000}
            onChange={(e) => setEntitlement(e.target.value)}
            required
            value={entitlement}
          />
        </label>
        <label className="space-y-2" htmlFor="paid-seat-inclusions">
          Included services
          <Textarea
            aria-label="Included services"
            id="paid-seat-inclusions"
            maxLength={3000}
            onChange={(e) => setInclusions(e.target.value)}
            required
            value={inclusions}
          />
        </label>
        <label className="space-y-2" htmlFor="paid-seat-exclusions">
          Excluded services
          <Textarea
            aria-label="Excluded services"
            id="paid-seat-exclusions"
            maxLength={3000}
            onChange={(e) => setExclusions(e.target.value)}
            required
            value={exclusions}
          />
        </label>
        <label className="flex items-start gap-3 text-sm sm:col-span-2">
          <input
            checked={resolved}
            className="mt-1 size-4 shrink-0"
            onChange={(e) => setResolved(e.target.checked)}
            type="checkbox"
          />
          All mandatory charges and required disclosures are resolved; no mandatory extras will be
          added after signing.
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy || !car || !event} type="submit">
          {busy ? "Saving…" : "Save draft revision"}
        </Button>
        {editing && (
          <Button disabled={busy} onClick={onCancel} type="button" variant="outline">
            Cancel edit
          </Button>
        )}
      </div>
    </form>
  )
}
function IssueForm({ data }: { data: WorkspaceData }) {
  const issue = useMutation(api.paidSeatOffers.issue)
  const [listingId, setListing] = useState("")
  const [sourceId, setSource] = useState("")
  const [evidence, setEvidence] = useState("")
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [created, setCreated] = useState<Id<"paidSeatOffers"> | null>(null)
  const active = useAccountActivity()
  const sources = [
    ...data.inquiries.map((item) => ({
      value: `inquiry:${item.conversationId}`,
      label: `Inquiry · ${item.driverName} · ${item.eventTitle}`,
      driverId: item.driverId,
      source: { kind: "inquiry" as const, conversationId: item.conversationId },
    })),
    ...data.applications.map((item) => ({
      value: `application:${item.applicationId}`,
      label: `Application · ${item.driverName}`,
      driverId: item.driverId,
      source: { kind: "application" as const, applicationId: item.applicationId },
    })),
    ...data.drivers.map((item) => ({
      value: `recruitment:${item.profileId}`,
      label: `Recruit driver · ${item.name} · ${item.experience}`,
      driverId: item.driverId,
      source: { kind: "recruitment" as const, driverProfileId: item.profileId },
    })),
  ]
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError("")
    setCreated(null)
    const listing = data.listings.find((item) => item._id === listingId),
      selected = sources.find((item) => item.value === sourceId)
    if (!(listing && selected)) return
    const previous = data.offers.find(
      (item) => item.listingId === listing._id && item.driverId === selected.driverId
    )
    setBusy(true)
    try {
      const result = await issue({
        listingId: listing._id,
        listingRevision: listing.revision,
        expectedOfferRevision: previous?.revision ?? 0,
        source: selected.source,
        eligibilityEvidence: evidence,
      })
      if (active()) setCreated(result.offerId)
    } catch {
      if (active())
        setError(
          "Unable to issue this offer. Check the current listing, source event, driver eligibility and financial access."
        )
    } finally {
      if (active()) setBusy(false)
    }
  }
  return (
    <form
      aria-label="Private seat offer"
      className="space-y-4 rounded-xl border p-4 sm:p-6"
      onSubmit={submit}
    >
      <h3 className="font-semibold text-lg">Send a private proposal</h3>
      <p className="text-muted-foreground text-sm">
        Inquiries and recruitment converge on the same driver-specific offer. This creates no
        booking, roster membership or organization access.
      </p>
      {error && <p role="alert">{error}</p>}
      {created && (
        <output className="block">
          <Link className="text-primary underline" href={`/motorsports/offers/${created}`}>
            Review the issued offer →
          </Link>
        </output>
      )}
      <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={busy}>
        <label className="min-w-0 space-y-2">
          Published listing
          <select
            aria-label="Published listing"
            className={selectClass}
            onChange={(e) => setListing(e.target.value)}
            required
            value={listingId}
          >
            <option value="">Choose a published listing</option>
            {data.listings
              .filter((item) => item.status === "published")
              .map((item) => (
                <option key={item._id} value={item._id}>
                  {item.version?.terms.title} · revision {item.revision}
                </option>
              ))}
          </select>
        </label>
        <label className="min-w-0 space-y-2">
          Driver or inquiry
          <select
            aria-label="Driver or inquiry"
            className={selectClass}
            onChange={(e) => setSource(e.target.value)}
            required
            value={sourceId}
          >
            <option value="">Choose a source</option>
            {sources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-2 sm:col-span-2" htmlFor="paid-seat-evidence">
          Team eligibility verification
          <Textarea
            aria-label="Team eligibility verification"
            id="paid-seat-evidence"
            maxLength={1000}
            onChange={(e) => setEvidence(e.target.value)}
            required
            value={evidence}
          />
          <span className="block text-muted-foreground text-xs">
            Record only the necessary verification reference. Do not enter identity documents or
            medical information.
          </span>
        </label>
      </fieldset>
      <Button disabled={busy || !listingId || !sourceId || !evidence.trim()} type="submit">
        {busy ? "Issuing…" : "Issue proposal for review"}
      </Button>
    </form>
  )
}
function OfferDetail({ id }: { id: Id<"paidSeatOffers"> }) {
  const offer = useQuery(api.paidSeatOffers.get, { offerId: id })
  const withdraw = useMutation(api.paidSeatOffers.withdraw)
  const approveInventory = useMutation(api.paidSeatInventory.approve)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const active = useAccountActivity()
  async function withdrawProposal() {
    if (!offer?.canWithdraw || busy) return
    setBusy(true)
    setError("")
    try {
      await withdraw({ offerId: offer._id, expectedRevision: offer.revision })
    } catch {
      if (active())
        setError("Unable to withdraw this proposal. Reload its current revision and try again.")
    } finally {
      if (active()) setBusy(false)
    }
  }
  async function approveSeat() {
    if (!offer?.canApproveInventory || busy) return
    setBusy(true)
    setError("")
    try {
      await approveInventory({ offerId: offer._id, expectedRevision: offer.revision })
    } catch {
      if (active())
        setError(
          "Unable to approve inventory. Reload the current revision and check availability and financial access."
        )
    } finally {
      if (active()) setBusy(false)
    }
  }
  if (offer === undefined) return <output>Loading private offer…</output>
  if (!offer) return <p role="alert">This offer is unavailable.</p>
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-3">
        <Link className="text-primary" href="/motorsports/offers">
          ← Your seat offers
        </Link>
        <Link
          className="inline-flex min-h-11 items-center text-primary underline"
          href="/motorsports/bookings"
        >
          Seat workspace
        </Link>
        <h1 className="font-bold text-3xl">Private seat offer</h1>
        <p className="capitalize">
          {offer.status} · current revision {offer.revision}
        </p>
        <InventoryStatus
          inventory={offer.inventory}
          timeZone={
            offer.history.find((version) => version.revision === offer.revision)?.context?.timeZone
          }
        />
        <p className="text-muted-foreground text-sm">
          Signing and payment remain disabled until the agreement and checkout releases.
        </p>
        {offer.canApproveInventory && (
          <Button disabled={busy} onClick={approveSeat} type="button">
            {busy ? "Saving…" : "Approve seat / waitlist"}
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {offer.canWithdraw && (
          <div className="space-y-2">
            <Button disabled={busy} onClick={withdrawProposal} variant="outline">
              {busy ? "Withdrawing…" : "Withdraw proposal"}
            </Button>
            <p className="text-muted-foreground text-sm">
              Withdraws this unpaid proposal, releases its inventory hold and preserves its history.
              No refund or payment is initiated.
            </p>
          </div>
        )}
      </header>
      {[...offer.history].reverse().map((version) => (
        <article className="min-w-0 space-y-5 rounded-xl border p-4 sm:p-6" key={version._id}>
          <div className="flex flex-wrap justify-between gap-3">
            <h2 className="break-words font-semibold text-2xl">
              {version.terms?.title ?? "Offer"} · version {version.revision}
            </h2>
            <span className="text-sm">
              {version.current
                ? "Current proposal"
                : "Historical version — unavailable for new actions"}
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words text-muted-foreground">
            {version.terms?.description}
          </p>
          <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Fact title="Team" value={version.context?.teamName} />
            <Fact title="Seller" value={version.legalSellerName} />
            <Fact title="Driver account" value={version.driverAccountName} />
            <Fact title="Event" value={version.context?.eventName} />
            <Fact title="Venue" value={version.context?.venue} />
            <Fact
              title="Car"
              value={`${version.context?.carMake ?? ""} ${version.context?.carModel ?? ""}`}
            />
            <Fact
              title="Check-in"
              value={
                version.context
                  ? `${new Date(version.context.checkInAt).toLocaleString("en-US", { timeZone: version.context.timeZone, dateStyle: "medium", timeStyle: "short" })} (${version.context.timeZone})`
                  : "Unavailable"
              }
            />
            <Fact title="Entitlement" value={version.terms?.entitlement} />
            <Fact title="Eligibility" value={version.terms?.eligibility} />
            <Fact title="Included" value={version.terms?.inclusions} />
            <Fact title="Excluded" value={version.terms?.exclusions} />
          </dl>
          <section
            aria-label={`Version ${version.revision} price`}
            className="space-y-3 border-t pt-4"
          >
            <h3 className="font-semibold">Full-payment quote · USD</h3>
            <dl className="space-y-2">
              <div className="flex justify-between gap-3">
                <dt>Seat price</dt>
                <dd>{money(version.quote.priceCents)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Card processing fee</dt>
                <dd>{money(version.quote.cardFeeCents)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t pt-2 font-semibold">
                <dt>Total</dt>
                <dd>{money(version.quote.totalCents)}</dd>
              </div>
            </dl>
            {offer.canViewSellerQuote &&
              typeof version.quote.platformFeeCents === "number" &&
              typeof version.quote.sellerNetCents === "number" && (
                <section
                  aria-label={`Version ${version.revision} seller allocation`}
                  className="space-y-2 border-t pt-3"
                >
                  <h4 className="font-semibold text-sm">Seller allocation</h4>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <dt>Platform fee</dt>
                      <dd>{money(version.quote.platformFeeCents)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>Seller net</dt>
                      <dd>{money(version.quote.sellerNetCents)}</dd>
                    </div>
                  </dl>
                  <p className="text-muted-foreground text-xs">
                    The platform fee is deducted from the seat price. This is a quoted allocation,
                    not a payout or hold release.
                  </p>
                </section>
              )}
            <p className="text-muted-foreground text-xs">
              US card schedule: grossed-up 2.9% + $0.30. International card surcharges are not
              included. No payment is collected here.
            </p>
          </section>
          <section className="space-y-2 border-t pt-4">
            <h3 className="font-semibold">Cancellation rules</h3>
            <p className="text-sm">
              Driver cancellation: 100% at least 14 days before check-in; 50% at least 7 days before
              check-in; 0% within 7 days or for a documented no-show. Team or event cancellation
              before delivery: 100%. Refund percentages include the original disclosed card fee.
              Disputes require operator review.
            </p>
            <p className="text-muted-foreground text-sm">
              Team approval uses a combined signing/payment window of up to 48 hours, capped at
              check-in. Current inventory status and its deadline appear above. Final agreement
              wording and signing remain separately gated.
            </p>
          </section>
        </article>
      ))}
      <PaidSeatCheckout expectedRevision={offer.revision} offerId={offer._id} />
      <PaidSeatRefundStatus offerId={offer._id} />
      {offer.conversationIds.length > 0 && (
        <nav aria-label="Offer conversations" className="flex flex-wrap gap-3">
          {offer.conversationIds.map((conversationId) => (
            <Link
              className="text-primary underline"
              href={`/messages/${conversationId}`}
              key={conversationId}
            >
              Open original inquiry
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}
function Fact({ title, value }: { title: string; value?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-sm">{title}</dt>
      <dd className="whitespace-pre-wrap break-words">{value ?? "Unavailable"}</dd>
    </div>
  )
}
