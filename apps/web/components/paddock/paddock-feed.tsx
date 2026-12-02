"use client"

import { useUser } from "@clerk/nextjs"
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/ui/components/avatar"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import {
  ArrowRight,
  CalendarDays,
  CarFront,
  GraduationCap,
  Heart,
  Loader2,
  MessageCircle,
  Plus,
  X,
} from "lucide-react"
import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import {
  attachmentLabels,
  type PaddockAttachment,
  PaddockAttachmentCard,
} from "@/components/paddock/paddock-attachment"
import { PublicAuthorLink } from "@/components/paddock/public-author-link"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import { useDebounce } from "@/hooks/useDebounce"
import { api, type Id } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { gridSeatsEnabled } from "@/lib/grid-rollout"
import { paddockConnectionsEnabled } from "@/lib/paddock-rollout"
import { r2Url } from "@/lib/r2-url"

function avatarSrc(person?: { profileImage?: string | null; profileImageR2Key?: string | null }) {
  return r2Url(person?.profileImageR2Key) ?? person?.profileImage ?? undefined
}

const ANNOUNCEMENT_ID = /^[a-z0-9]{32}$/
const connectionPlurals = {
  vehicle: "vehicles",
  coach: "coaches",
  event: "track events",
  seat: "open seats",
}

type FeedScope = "for_you" | "following" | "global"
const SCOPE_TABS: { id: FeedScope; label: string }[] = [
  { id: "for_you", label: "Latest" },
  { id: "following", label: "Following" },
  { id: "global", label: "Posts" },
]

export function PaddockFeed() {
  const auth = useAccountAuth()
  return <FeedSession auth={auth} key={JSON.stringify([auth.accountKey, auth.isReady])} />
}

function FeedSession({ auth }: { auth: ReturnType<typeof useAccountAuth> }) {
  const [scope, setScope] = useState<FeedScope>("for_you")
  // Following is private; public scopes stay readable while authentication settles.
  const feed = useQuery(
    api.posts.listFeed,
    scope === "following" && !auth.isReady
      ? "skip"
      : {
          scope,
          limit: 50,
          ...(gridSeatsEnabled() && paddockConnectionsEnabled()
            ? { includeSeatAnnouncements: true }
            : {}),
        }
  )
  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-8">
      <div className="min-w-0">
        <div aria-label="Feed scope" className="mb-4 flex border-b" role="group">
          {SCOPE_TABS.map((tab) => (
            <button
              aria-pressed={scope === tab.id}
              className={`min-h-12 flex-1 border-b-2 px-3 py-3 font-medium text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${scope === tab.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              key={tab.id}
              onClick={() => setScope(tab.id)}
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
        {auth.isReady ? (
          <Composer />
        ) : auth.isLoading ? (
          <output className="mb-4 block p-4 text-muted-foreground text-sm">
            Connecting to your account…
          </output>
        ) : (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
            <p className="text-muted-foreground text-sm">
              {auth.isSignedIn
                ? "Reconnect to your account to post."
                : "Join the conversation at the track."}
            </p>
            <Button asChild className="min-h-11" size="sm" variant="outline">
              <Link href="/sign-in?redirect_url=%2Fpaddock">Sign in</Link>
            </Button>
          </div>
        )}
        <details className="mb-4 rounded-xl border p-4 lg:hidden">
          <summary className="cursor-pointer font-semibold text-sm">
            Explore cars, coaches & track events
          </summary>
          <div className="mt-4">
            <DiscoveryBoundary />
          </div>
        </details>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="font-semibold text-sm">
            {scope === "following"
              ? "From your paddock"
              : scope === "global"
                ? "Community posts"
                : "Around the paddock"}
          </h2>
          <span className="text-muted-foreground text-xs">Newest first</span>
        </div>
        {scope === "following" && !auth.isReady ? (
          <div className="rounded-xl border p-6 text-sm">
            <p>
              {auth.isLoading
                ? "Connecting to your following feed…"
                : "Sign in to see updates from people and teams you follow."}
            </p>
          </div>
        ) : feed === undefined ? (
          <FeedSkeleton />
        ) : feed.length === 0 ? (
          <div className="rounded-xl border border-dashed px-5 py-8">
            <h3 className="font-semibold">
              {scope === "following" ? "Build your paddock" : "Start the conversation"}
            </h3>
            <p className="mt-2 text-muted-foreground text-sm leading-relaxed">
              {scope === "following"
                ? "Follow drivers from their profiles to see their posts and team updates here."
                : "Share a track-day question, a build update or a car you’re excited to drive."}
            </p>
            <Link
              className="mt-4 inline-flex min-h-11 items-center gap-2 text-primary text-sm hover:underline"
              href={scope === "following" ? "/motorsports/teams" : "/vehicles"}
            >
              {scope === "following" ? "Explore teams" : "Explore vehicles"}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-background">
            {feed.map((item) => (
              <FeedItem auth={auth} item={item} key={item._id} />
            ))}
          </div>
        )}
      </div>
      <aside
        aria-label="Paddock discovery"
        className="hidden min-w-0 space-y-7 lg:sticky lg:top-24 lg:block"
      >
        <DiscoveryBoundary />
        <OnlineNow />
      </aside>
    </div>
  )
}

function Composer() {
  const seatsEnabled = gridSeatsEnabled() && paddockConnectionsEnabled()
  const [preset, setPreset] = useState<string | null>(null)
  useEffect(() => {
    if (!seatsEnabled) return
    const value = new URLSearchParams(window.location.search).get("seatAnnouncementId")
    if (value && ANNOUNCEMENT_ID.test(value)) setPreset(value)
  }, [seatsEnabled])
  const presetSeat = useQuery(
    api.grid.get,
    seatsEnabled && preset ? { id: preset as Id<"seatAnnouncements"> } : "skip"
  )
  const connectionsEnabled = paddockConnectionsEnabled()
  const { user } = useUser()
  const active = useAccountActivity()
  const createPost = useMutation(api.posts.createPost)
  const [text, setText] = useState("")
  const [attachment, setAttachment] = useState<PaddockAttachment | null>(null)
  const presetApplied = useRef(false)
  useEffect(() => {
    if (presetApplied.current || !presetSeat || presetSeat.status !== "open") return
    presetApplied.current = true
    setAttachment({
      type: "seat",
      id: presetSeat._id,
      title: presetSeat.title,
      href: `/motorsports/seats/${presetSeat._id}`,
      subtitle: `${presetSeat.team.name} · ${presetSeat.availableSeats} open seats`,
      date: presetSeat.event.date,
    })
  }, [presetSeat])
  const [picker, setPicker] = useState(false)
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const [posted, setPosted] = useState(false)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!text.trim() || text.trim().length > 5000 || inFlight.current) return
    if (attachment && (!connectionsEnabled || (attachment.type === "seat" && !seatsEnabled))) {
      setError(
        "Linked items are unavailable right now. Remove the linked item to share a text update."
      )
      return
    }
    inFlight.current = true
    setPosting(true)
    setError(null)
    setPosted(false)
    try {
      await createPost({
        content: text.trim(),
        ...(attachment?.type === "vehicle" ? { vehicleId: attachment.id as Id<"vehicles"> } : {}),
        ...(attachment?.type === "coach"
          ? { coachProfileId: attachment.id as Id<"coachProfiles"> }
          : {}),
        ...(attachment?.type === "event" ? { eventId: attachment.id as Id<"teamEvents"> } : {}),
        ...(seatsEnabled && attachment?.type === "seat"
          ? { seatAnnouncementId: attachment.id as Id<"seatAnnouncements"> }
          : {}),
      })
      if (!active()) return
      setText("")
      setAttachment(null)
      setPosted(true)
    } catch {
      if (active())
        setError(
          "Your post could not be shared. Your draft is still here. The linked item may no longer be available; remove it or choose another and try again."
        )
    } finally {
      inFlight.current = false
      if (active()) setPosting(false)
    }
  }
  return (
    <>
      <form
        aria-label="Share a Paddock update"
        className="mb-5 rounded-xl border bg-background p-4 sm:p-5"
        onSubmit={submit}
      >
        <div className="flex min-w-0 gap-3">
          <Avatar className="hidden size-9 shrink-0 sm:flex">
            <AvatarImage alt="" src={user?.imageUrl} />
            <AvatarFallback>{user?.firstName?.[0] ?? "R"}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <label className="font-semibold text-sm" htmlFor="paddock-post">
              What’s happening at the track?
            </label>
            <Textarea
              className="mt-2 min-h-24 resize-y border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              disabled={posting}
              id="paddock-post"
              maxLength={5000}
              onChange={(event) => {
                setText(event.target.value)
                setPosted(false)
              }}
              placeholder="Share a build update, ask a question, or plan your next track day…"
              value={text}
            />
          </div>
        </div>
        {attachment && (
          <div className="relative mt-2 pr-12">
            <PaddockAttachmentCard attachment={attachment} compact />
            <Button
              aria-label="Remove linked item"
              className="absolute top-0 right-0 size-11"
              disabled={posting}
              onClick={() => setAttachment(null)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>
        )}
        {error && (
          <p className="mt-3 text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        {posted && (
          <p className="mt-3 text-muted-foreground text-sm" role="status">
            Your update is in the paddock.
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Button
            aria-label="Link a car, coach or event"
            className="min-h-11 px-2 text-muted-foreground"
            disabled={posting || !connectionsEnabled}
            onClick={() => setPicker(true)}
            size="sm"
            title={connectionsEnabled ? undefined : "Linked items are temporarily unavailable"}
            type="button"
            variant="ghost"
          >
            <Plus aria-hidden="true" className="size-4" />
            <span className="sm:hidden">Add link</span>
            <span className="hidden sm:inline">Link a car, coach or event</span>
          </Button>
          <div className="flex items-center gap-3">
            {text.length > 4500 && (
              <span className="text-muted-foreground text-xs">{text.length}/5000</span>
            )}
            <Button className="min-h-11" disabled={!text.trim() || posting} size="sm" type="submit">
              {posting && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
              {posting ? "Posting…" : "Post update"}
            </Button>
          </div>
        </div>
      </form>
      <Dialog onOpenChange={setPicker} open={picker}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Link to your update</DialogTitle>
            <DialogDescription>
              Choose a recently listed vehicle, active coach or track event. Everyone who reads your
              post can open it.
            </DialogDescription>
          </DialogHeader>
          {picker && connectionsEnabled && (
            <ErrorBoundary
              fallback={
                <p className="text-muted-foreground text-sm">
                  Linked items are unavailable right now. You can still share a text update.
                </p>
              }
            >
              <AttachmentPicker
                onSelect={(item) => {
                  setAttachment(item)
                  setPicker(false)
                }}
              />
            </ErrorBoundary>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function AttachmentPicker({ onSelect }: { onSelect: (item: PaddockAttachment) => void }) {
  const [type, setType] = useState<PaddockAttachment["type"]>("vehicle")
  const [search, setSearch] = useState("")
  const debouncedSearch = useDebounce(search.trim(), 300)
  const options = useQuery(
    api.posts.listAttachmentOptions,
    debouncedSearch === search.trim() ? { type, search: debouncedSearch } : "skip"
  )
  return (
    <div className="min-w-0 space-y-4">
      <div aria-label="Connection type" className="flex border-b" role="group">
        {(
          ["vehicle", "coach", "event", ...(gridSeatsEnabled() ? ["seat" as const] : [])] as const
        ).map((kind) => (
          <button
            aria-pressed={type === kind}
            className={`min-h-11 flex-1 border-b-2 px-2 text-sm ${type === kind ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}
            key={kind}
            onClick={() => {
              setType(kind)
              setSearch("")
            }}
            type="button"
          >
            {attachmentLabels[kind]}
          </button>
        ))}
      </div>
      <Input
        aria-label="Search connections"
        className="min-h-11"
        onChange={(event) => setSearch(event.target.value)}
        placeholder={`Search ${connectionPlurals[type]}…`}
        value={search}
      />
      {options === undefined ? (
        <output className="block py-4 text-muted-foreground text-sm">Finding connections…</output>
      ) : options.length === 0 ? (
        <p className="py-4 text-muted-foreground text-sm">
          No matching {connectionPlurals[type]} in recent listings.
        </p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {options.map((item) => (
            <li key={item.id}>
              <button
                className="w-full rounded-lg border p-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => onSelect(item)}
                type="button"
              >
                <span className="block break-words font-medium text-sm">{item.title}</span>
                {item.date && (
                  <span className="mt-1 block text-muted-foreground text-xs">
                    {formatDateForDisplay(item.date)}
                  </span>
                )}
                {item.subtitle && (
                  <span className="mt-1 block break-words text-muted-foreground text-xs">
                    {item.subtitle}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function DiscoveryBoundary() {
  if (!paddockConnectionsEnabled()) return <ExploreLinks />
  return (
    <ErrorBoundary fallback={<ExploreLinks />}>
      <Discovery />
    </ErrorBoundary>
  )
}
function ExploreLinks() {
  return (
    <nav aria-label="Explore Renegade" className="space-y-2">
      {[
        { href: "/vehicles", label: "Find a track car", Icon: CarFront },
        { href: "/coaches", label: "Find a coach", Icon: GraduationCap },
        { href: "/motorsports/teams", label: "Explore teams & events", Icon: CalendarDays },
      ].map(({ href, label, Icon }) => (
        <Link
          className="flex min-h-11 items-center gap-2 text-sm hover:text-primary"
          href={href}
          key={href}
        >
          <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
          {label}
          <ArrowRight aria-hidden="true" className="ml-auto size-4 text-muted-foreground" />
        </Link>
      ))}
    </nav>
  )
}
function Discovery() {
  const items = useQuery(api.posts.discover, {})
  return (
    <div className="space-y-6">
      <ExploreLinks />
      {items === undefined ? (
        <output className="block text-muted-foreground text-sm">Loading the paddock…</output>
      ) : (
        [
          { title: "Next track days", rows: items.events },
          { title: "Cars to discover", rows: items.vehicles },
          ...(gridSeatsEnabled() ? [{ title: "Open seats", rows: items.seats ?? [] }] : []),
          { title: "Coaches to meet", rows: items.coaches },
        ].map((group) =>
          group.rows.length > 0 ? (
            <section className="space-y-3" key={group.title}>
              <h2 className="font-semibold text-sm">{group.title}</h2>
              {group.rows.map((item) => (
                <PaddockAttachmentCard attachment={item} compact key={item.id} />
              ))}
            </section>
          ) : null
        )
      )}
    </div>
  )
}
function OnlineNow() {
  const online = useQuery(api.posts.listOnlineNow, { limit: 8 })
  return (
    <section className="space-y-3 border-t pt-5">
      <h2 className="font-semibold text-sm">Recently active</h2>
      <p className="text-muted-foreground text-xs">Seen in the last 5 minutes</p>
      {online === undefined ? (
        <output className="text-muted-foreground text-sm">Loading…</output>
      ) : online.length === 0 ? (
        <p className="text-muted-foreground text-sm">The paddock is quiet right now.</p>
      ) : (
        <ul className="space-y-3">
          {online.map((person) => (
            <li className="flex min-w-0 items-center gap-2" key={person.userId}>
              <Avatar className="size-7 shrink-0">
                <AvatarImage alt="" src={avatarSrc(person)} />
                <AvatarFallback>{person.name?.[0] ?? "R"}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 break-words text-sm">{person.name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Existing feed payloads remain valid while older text-only posts are backfilled naturally.
type FeedItemData = {
  _id: string
  _kind: "post" | "activity"
  createdAt: number
  content?: string
  author?: {
    name: string
    profileHref?: string
    profileImage?: string
    profileImageR2Key?: string
  } | null
  actor?: { name: string } | null
  type?: string
  reactionCount?: number
  commentCount?: number
  userReaction?: string | null
  featuredUntil?: number
  attachments?: PaddockAttachment[]
}
function FeedItem({ item, auth }: { item: FeedItemData; auth: ReturnType<typeof useAccountAuth> }) {
  const react = useMutation(api.posts.toggleReaction)
  const active = useAccountActivity()
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const relative = useMemo(() => formatRelative(new Date(item.createdAt)), [item.createdAt])
  async function toggleReaction() {
    if (!auth.isReady || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(false)
    try {
      await react({ postId: item._id as Id<"posts">, type: "fire" })
    } catch {
      if (active()) setError(true)
    } finally {
      busyRef.current = false
      if (active()) setBusy(false)
    }
  }
  if (item._kind === "activity")
    return (
      <article className="space-y-3 border-b p-4 last:border-0 sm:p-5">
        <p className="break-words text-sm">
          <strong>{item.actor?.name ?? "Someone"}</strong>{" "}
          {activityLabels[item.type ?? ""] ?? "shared a paddock update"}
        </p>
        <time
          className="text-muted-foreground text-xs"
          dateTime={new Date(item.createdAt).toISOString()}
        >
          {relative}
        </time>
        {item.attachments?.map((attachment) => (
          <PaddockAttachmentCard attachment={attachment} key={attachment.id} />
        ))}
      </article>
    )
  return (
    <article className="min-w-0 space-y-3 border-b p-4 last:border-0 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar className="size-9 shrink-0">
          <AvatarImage alt="" src={avatarSrc(item.author ?? undefined)} />
          <AvatarFallback>{item.author?.name?.[0] ?? "R"}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 break-words">
          <PublicAuthorLink author={item.author} />
          <time
            className="mt-0.5 block text-muted-foreground text-xs"
            dateTime={new Date(item.createdAt).toISOString()}
          >
            {relative}
          </time>
        </div>
        {item.featuredUntil && item.featuredUntil > Date.now() ? (
          <span className="text-muted-foreground text-xs">Featured</span>
        ) : null}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{item.content}</p>
      {item.attachments?.map((attachment) => (
        <PaddockAttachmentCard attachment={attachment} key={attachment.id} />
      ))}
      <div className="flex flex-wrap items-center gap-4 border-t pt-1">
        <button
          aria-label={`${item.userReaction ? "Remove reaction" : "React to post"} (${item.reactionCount ?? 0})`}
          aria-pressed={!!item.userReaction}
          className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-xs hover:text-foreground disabled:opacity-50"
          disabled={!auth.isReady || busy}
          onClick={toggleReaction}
          type="button"
        >
          <Heart
            aria-hidden="true"
            className={`size-4 ${item.userReaction ? "fill-primary text-primary" : ""}`}
          />
          {item.reactionCount ?? 0}
        </button>
        <Link
          aria-label={`View discussion (${item.commentCount ?? 0} comments)`}
          className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-xs hover:text-foreground"
          href={`/paddock/${item._id}`}
        >
          <MessageCircle aria-hidden="true" className="size-4" />
          {item.commentCount ?? 0} comments
        </Link>
      </div>
      {error && (
        <p className="text-destructive text-xs" role="alert">
          Reaction could not be saved. Try again.
        </p>
      )}
    </article>
  )
}
const activityLabels: Record<string, string> = {
  driver_joined_team: "joined a team",
  team_event_created: "announced a team event",
  coach_listing_created: "shared a coaching profile",
  vehicle_listed: "listed a vehicle",
  race_result_posted: "posted a race result",
  user_verified: "got verified",
  driver_endorsed: "received an endorsement",
}
function FeedSkeleton() {
  return (
    <div aria-label="Loading paddock posts" className="space-y-3" role="status">
      {[0, 1, 2].map((id) => (
        <div className="space-y-4 rounded-xl border p-5" key={id}>
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="h-16 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  )
}
function formatRelative(date: Date) {
  const diff = Math.max(0, Date.now() - date.getTime())
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return date.toLocaleDateString()
}
