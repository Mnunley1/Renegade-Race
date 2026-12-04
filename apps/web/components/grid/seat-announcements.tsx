"use client"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { useState } from "react"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { gridSeatsEnabled, paidSeatOffersEnabled } from "@/lib/grid-rollout"

export function SeatsUnavailable() {
  return (
    <div className="rounded-xl border p-6">
      <h2 className="font-semibold text-xl">Open Seats</h2>
      <p className="mt-2 text-muted-foreground">
        Race-specific announcements are being prepared. You can browse teams and drivers today.
      </p>
    </div>
  )
}
export function SeatAnnouncements() {
  return gridSeatsEnabled() ? (
    <>
      {paidSeatOffersEnabled() && (
        <Link
          className="mb-4 inline-flex min-h-11 items-center text-primary underline"
          href="/motorsports/offers"
        >
          Priced seat offers · review only
        </Link>
      )}
      <SeatList />
    </>
  ) : (
    <SeatsUnavailable />
  )
}
function SeatList() {
  const [search, setSearch] = useState("")
  const rows = useQuery(api.grid.list, { search })
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-2xl">Open Seats</h2>
          <p className="text-muted-foreground text-sm">
            Find a team for your next race. Inquiries do not reserve a seat.
          </p>
        </div>
        <Button asChild>
          <Link href="/motorsports/manage">Manage announcements</Link>
        </Button>
      </div>
      <Input
        aria-label="Search open seats"
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search announcements, teams or events"
        value={search}
      />
      <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows === undefined ? (
          <p role="status">Loading open seats…</p>
        ) : rows.length === 0 ? (
          <p>No open seats match your search.</p>
        ) : (
          rows
            .filter((row) => row !== null)
            .map((row) => (
              <Link
                className="min-w-0 space-y-3 rounded-xl border p-5 transition-colors hover:border-primary"
                href={`/motorsports/seats/${row._id}`}
                key={row._id}
              >
                <p className="text-primary text-xs uppercase tracking-widest">
                  {row.availableSeats} open {row.availableSeats === 1 ? "seat" : "seats"}
                </p>
                <h3 className="break-words font-semibold text-xl">{row.title}</h3>
                <p className="break-words">{row.team.name}</p>
                <p className="text-muted-foreground text-sm">
                  {row.event.title} · {formatDateForDisplay(row.event.date)}
                </p>
                <p className="break-words text-muted-foreground text-sm">
                  {row.event.location || row.team.location}
                </p>
                <p className="text-primary text-sm">View announcement →</p>
              </Link>
            ))
        )}
      </div>
    </section>
  )
}
export function SeatDetail({ id }: { id: Id<"seatAnnouncements"> }) {
  return gridSeatsEnabled() ? <SessionDetail id={id} /> : <SeatsUnavailable />
}
function SessionDetail({ id }: { id: Id<"seatAnnouncements"> }) {
  const auth = useAccountAuth()
  return <Detail id={id} key={`${auth.accountKey}:${id}`} />
}
function Detail({ id }: { id: Id<"seatAnnouncements"> }) {
  const row = useQuery(api.grid.get, { id })
  const auth = useAccountAuth()
  const workspace = useQuery(api.grid.workspace, auth.isReady ? {} : "skip")
  const inquire = useMutation(api.grid.inquire)
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [conversation, setConversation] = useState<string | null>(null)
  const active = useAccountActivity()
  if (row === undefined) return <p role="status">Loading announcement…</p>
  if (!row) return <p>This announcement is unavailable.</p>
  const own = workspace?.teams.some((t) => t._id === row.teamId)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !auth.isReady) return
    setBusy(true)
    setError("")
    try {
      const result = await inquire({ id, message })
      if (active()) setConversation(String(result.conversationId))
    } catch {
      if (active()) setError("Could not send your inquiry. Please try again.")
    } finally {
      if (active()) setBusy(false)
    }
  }
  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <Link className="text-primary" href="/motorsports?view=seats">
        ← Open Seats
      </Link>
      <div className="space-y-3">
        <p className="text-primary text-xs uppercase tracking-widest">
          {row.status === "open"
            ? `${row.availableSeats} open ${row.availableSeats === 1 ? "seat" : "seats"}`
            : "Announcement closed"}
        </p>
        <h1 className="break-words font-bold text-3xl sm:text-4xl">{row.title}</h1>
        <Link className="text-primary" href={`/motorsports/teams/${row.teamId}`}>
          {row.team.name}
        </Link>
        <p>
          {formatDateForDisplay(row.event.date)} · {row.event.location || row.team.location}
        </p>
        <Link
          className="inline-block text-primary"
          href={`/motorsports/teams/${row.teamId}#event-${row.eventId}`}
        >
          {row.event.title} →
        </Link>
        <p className="whitespace-pre-wrap break-words">{row.description}</p>
        {row.experience && <p className="capitalize">Experience: {row.experience}</p>}
      </div>
      <p className="rounded-xl border p-4 text-muted-foreground text-sm">
        Availability is confirmed by the team. An inquiry does not reserve a seat, create a booking
        or collect payment.
      </p>
      {own ? (
        <Button asChild>
          <Link href="/motorsports/manage">Manage announcement</Link>
        </Button>
      ) : row.status !== "open" ? (
        <p>This announcement is closed to new inquiries.</p>
      ) : auth.isLoading ? (
        <p role="status">Connecting to your account…</p>
      ) : auth.isSignedIn ? (
        auth.isReady ? (
          workspace === undefined ? (
            <p role="status">Loading your driver profile…</p>
          ) : workspace.driverProfileId ? (
            conversation ? (
              <Link className="text-primary" href={`/messages/${conversation}`}>
                Open your conversation →
              </Link>
            ) : (
              <form className="space-y-3" onSubmit={submit}>
                <label className="block font-medium" htmlFor="seat-inquiry">
                  Introduce yourself to the team
                </label>
                <Textarea
                  disabled={busy}
                  id="seat-inquiry"
                  maxLength={2000}
                  minLength={20}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Your racing experience, availability and questions"
                  required
                  value={message}
                />
                {error && <p role="alert">{error}</p>}
                <Button disabled={busy || message.trim().length < 20} type="submit">
                  {busy ? "Sending…" : "Send inquiry"}
                </Button>
              </form>
            )
          ) : (
            <Link className="text-primary" href="/motorsports/profile/driver">
              Create a driver profile to inquire
            </Link>
          )
        ) : (
          <p role="alert">Unable to connect to your account. Refresh to try again.</p>
        )
      ) : (
        <Link
          className="text-primary"
          href={`/sign-in?redirect_url=${encodeURIComponent(`/motorsports/seats/${id}`)}`}
        >
          Sign in to inquire
        </Link>
      )}
    </article>
  )
}
