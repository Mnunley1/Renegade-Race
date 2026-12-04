"use client"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { gridSeatsEnabled, paidSeatOffersEnabled } from "@/lib/grid-rollout"
import { SeatsUnavailable } from "./seat-announcements"
export function SeatWorkspace() {
  return gridSeatsEnabled() ? (
    <AccountAuthBoundary
      loadingLabel="Connecting to The Grid…"
      signedOutDescription="Sign in to manage your team’s open-seat announcements."
    >
      {() => <Workspace />}
    </AccountAuthBoundary>
  ) : (
    <SeatsUnavailable />
  )
}
function Workspace() {
  const data = useQuery(api.grid.workspace, {})
  const create = useMutation(api.grid.create),
    update = useMutation(api.grid.update),
    setStatus = useMutation(api.grid.setStatus)
  const [team, setTeam] = useState("")
  const [event, setEvent] = useState("")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [seats, setSeats] = useState("1")
  const [experience, setExperience] = useState("")
  const [editing, setEditing] = useState<Id<"seatAnnouncements"> | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const active = useAccountActivity()
  function reset() {
    setEditing(null)
    setTeam("")
    setEvent("")
    setTitle("")
    setDescription("")
    setSeats("1")
    setExperience("")
  }
  if (data === undefined) return <p role="status">Loading your teams…</p>
  const selected = data.teams.find((t) => t._id === team)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    const count = Number(seats)
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      setError("Choose 1–20 seats.")
      setBusy(false)
      return
    }
    try {
      const fields = {
        title,
        description,
        availableSeats: count,
        ...(experience
          ? { experience: experience as "beginner" | "intermediate" | "advanced" | "professional" }
          : {}),
      }
      if (editing) await update({ id: editing, ...fields })
      else
        await create({ ...fields, teamId: team as Id<"teams">, eventId: event as Id<"teamEvents"> })
      if (active()) reset()
    } catch {
      if (active()) setError("Unable to save this announcement. Check its event and try again.")
    } finally {
      if (active()) setBusy(false)
    }
  }
  async function changeStatus(id: Id<"seatAnnouncements">, status: "open" | "closed") {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await setStatus({ id, status })
    } catch {
      if (active())
        setError("Unable to change this announcement. Its event may no longer be available.")
    } finally {
      if (active()) setBusy(false)
    }
  }
  const inputClass = "min-h-11 w-full rounded-md border bg-background px-3 text-sm"
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <Link className="text-primary" href="/motorsports?view=seats">
          ← The Grid
        </Link>
        <h1 className="mt-3 font-bold text-3xl">Your seat announcements</h1>
        <p className="mt-2 text-muted-foreground">
          Connect with drivers for upcoming races. No bookings or payments are collected here.
        </p>
      </div>
      <nav className="flex flex-wrap gap-4 text-primary">
        <Link href="/motorsports/profile/team">Team profiles</Link>
        <Link href="/motorsports/profile/driver">Driver profile</Link>
        <Link href="/motorsports/applications">Applications</Link>
        <Link href="/messages">Inquiries in messages</Link>
        {paidSeatOffersEnabled() && <Link href="/motorsports/offers">Versioned seat offers</Link>}
        {paidSeatOffersEnabled() && <Link href="/motorsports/bookings">Seat workspace</Link>}
      </nav>
      {error && <p role="alert">{error}</p>}
      {data.teams.length === 0 ? (
        <p>
          Create a{" "}
          <Link className="text-primary underline" href="/motorsports/profile/team">
            team profile
          </Link>{" "}
          to publish announcements.
        </p>
      ) : (
        <form
          aria-label="Seat announcement"
          className="space-y-4 rounded-xl border p-4 sm:p-6"
          onSubmit={save}
        >
          <h2 className="font-semibold text-xl">
            {editing ? "Edit announcement" : "Publish an open seat"}
          </h2>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={busy}>
            <label className="space-y-2">
              Team
              <select
                aria-label="Team"
                className={inputClass}
                disabled={!!editing}
                onChange={(e) => {
                  setTeam(e.target.value)
                  setEvent("")
                }}
                required
                value={team}
              >
                <option value="">Choose your team</option>
                {data.teams.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-2">
              Race or practice event
              <select
                aria-label="Race or practice event"
                className={inputClass}
                disabled={!selected || !!editing}
                onChange={(e) => setEvent(e.target.value)}
                required
                value={event}
              >
                <option value="">Choose an event</option>
                {selected?.events.map((e) => (
                  <option key={e._id} value={e._id}>
                    {e.title} · {formatDateForDisplay(e.date)}
                  </option>
                ))}
              </select>
            </label>
            {selected && selected.events.length === 0 && (
              <p className="text-sm sm:col-span-2">
                Create an upcoming race or practice in{" "}
                <Link className="text-primary underline" href={`/motorsports/teams/${team}`}>
                  your team calendar
                </Link>{" "}
                first.
              </p>
            )}
            <label className="space-y-2 sm:col-span-2">
              Title
              <Input
                aria-label="Announcement title"
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                required
                value={title}
              />
            </label>
            <label className="space-y-2 sm:col-span-2">
              Description
              <Textarea
                aria-label="Announcement description"
                maxLength={3000}
                onChange={(e) => setDescription(e.target.value)}
                required
                value={description}
              />
            </label>
            <label className="space-y-2">
              Open seats
              <Input
                aria-label="Open seats"
                max={20}
                min={1}
                onChange={(e) => setSeats(e.target.value)}
                required
                step={1}
                type="number"
                value={seats}
              />
            </label>
            <label className="space-y-2">
              Experience
              <select
                aria-label="Experience"
                className={inputClass}
                onChange={(e) => setExperience(e.target.value)}
                value={experience}
              >
                <option value="">Any experience</option>
                {["beginner", "intermediate", "advanced", "professional"].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <p className="text-muted-foreground text-sm">
            Seat counts are informational. Confirm availability directly with each driver.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button disabled={busy || !team || !event} type="submit">
              {busy ? "Saving…" : editing ? "Save changes" : "Publish announcement"}
            </Button>
            {editing && (
              <Button disabled={busy} onClick={reset} type="button" variant="outline">
                Cancel edit
              </Button>
            )}
          </div>
        </form>
      )}
      <section className="space-y-4">
        <h2 className="font-semibold text-xl">Published announcements</h2>
        {data.announcements.length === 0 && (
          <p className="text-muted-foreground">Your announcements will appear here.</p>
        )}
        {data.announcements.map((a) => (
          <article className="min-w-0 space-y-3 rounded-xl border p-5" key={a._id}>
            <div className="flex flex-wrap justify-between gap-2">
              <Link
                className="break-words font-semibold text-primary"
                href={`/motorsports/seats/${a._id}`}
              >
                {a.title}
              </Link>
              <span className="capitalize">{a.status}</span>
            </div>
            <p className="text-sm">
              {a.event
                ? `${a.event.title} · ${formatDateForDisplay(a.event.date)}`
                : "Event unavailable"}{" "}
              · {a.availableSeats} {a.availableSeats === 1 ? "seat" : "seats"}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                disabled={busy}
                onClick={() => {
                  setEditing(a._id)
                  setTeam(a.teamId)
                  setEvent(a.eventId)
                  setTitle(a.title)
                  setDescription(a.description)
                  setSeats(String(a.availableSeats))
                  setExperience(a.experience ?? "")
                }}
                variant="outline"
              >
                Edit
              </Button>
              <Button
                disabled={busy}
                onClick={() => changeStatus(a._id, a.status === "open" ? "closed" : "open")}
                variant="outline"
              >
                {a.status === "open" ? "Close announcement" : "Reopen announcement"}
              </Button>
              {a.status === "open" && (
                <Button asChild variant="outline">
                  <Link href={`/paddock?seatAnnouncementId=${a._id}`}>Share in Paddock</Link>
                </Button>
              )}
            </div>
          </article>
        ))}
      </section>
    </div>
  )
}
