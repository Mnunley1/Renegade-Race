"use client"

import { useUser } from "@clerk/nextjs"
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/ui/components/avatar"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Calendar, type DateRange } from "@workspace/ui/components/calendar"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { cn } from "@workspace/ui/lib/utils"
import { useMutation, useQuery } from "convex/react"
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  ChevronDown,
  Edit,
  Eye,
  EyeOff,
  Globe,
  Instagram,
  Linkedin,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Star,
  Twitter,
} from "lucide-react"
import Link from "next/link"
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { CoachBookingDialog } from "@/components/coach-booking-dialog"
import { CoachContactDialog } from "@/components/coach-contact-dialog"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatRentalUsd } from "@/lib/rental-checkout"

const NAME_PARTS = /\s+/

type Props = {
  params: Promise<{ id: string }>
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function fmtShort(d: Date) {
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function fmtLong(d: Date) {
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
}

// Static so the Calendar receives a stable prop and doesn't re-render on hover.
const MODIFIER_CLASSES = {
  blocked: "text-muted-foreground line-through",
  reserved: "text-muted-foreground line-through",
}

function socialUrl(prefix: string, value: string) {
  if (value.startsWith("http")) return value
  if (value.startsWith("@")) return `${prefix}${value.slice(1)}`
  return `${prefix}${value}`
}

export default function CoachDetailPage({ params }: Props) {
  const { id } = use(params)
  const coachId = id as Id<"coachProfiles">
  const { isSignedIn } = useUser()

  const coach = useQuery(api.coachProfiles.getById, { profileId: coachId })

  const [bookingOpen, setBookingOpen] = useState(false)
  const [calendarExpanded, setCalendarExpanded] = useState(false)
  const [range, setRange] = useState<DateRange | undefined>()
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })

  const calendarData = useQuery(
    api.coachAvailability.getCalendarData,
    coach && !coach.isOwner
      ? {
          coachProfileId: coachId,
          year: calendarMonth.getFullYear(),
          month: calendarMonth.getMonth() + 1,
        }
      : "skip"
  )

  const coachReviews = useQuery(
    api.coachingReviews.getByCoach,
    coach ? { coachProfileId: coachId } : "skip"
  )
  const reviews = coachReviews?.reviews

  const incrementView = useMutation(api.coachProfiles.incrementViewCount)
  const toggleVisibility = useMutation(api.coachProfiles.toggleVisibility)
  const [contactOpen, setContactOpen] = useState(false)

  // Count the view exactly once per visit. Guarded by a ref because
  // incrementView mutates viewCount, which changes `coach` and would otherwise
  // re-trigger this effect in an infinite loop (re-rendering the whole page).
  const viewCounted = useRef(false)
  useEffect(() => {
    if (coach && !coach.isOwner && !viewCounted.current) {
      viewCounted.current = true
      incrementView({ profileId: coachId }).catch(() => {
        // best-effort view tracking
      })
    }
  }, [coach, coachId, incrementView])

  const averageRating =
    coachReviews && coachReviews.stats.totalReviews > 0 ? coachReviews.stats.averageRating : null
  const reviewCount = coachReviews?.stats.totalReviews ?? 0

  // Dates the coach has marked unavailable, and dates held by confirmed bookings.
  const blockedDates = useMemo<Date[]>(() => {
    if (!calendarData) return []
    return calendarData.availability
      .filter((a: any) => !a.isAvailable)
      .map((a: any) => new Date(`${a.date}T00:00:00`))
  }, [calendarData])

  const reservedDates = useMemo<Date[]>(() => {
    if (!calendarData) return []
    const out: Date[] = []
    for (const b of calendarData.bookings) {
      const start = new Date(`${b.startDate}T00:00:00`)
      const end = new Date(`${b.endDate}T00:00:00`)
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        out.push(startOfLocalDay(d))
      }
    }
    return out
  }, [calendarData])

  // Fast lookup for unavailable days, shared by the `disabled` matcher and the
  // range-selection guard below.
  const unavailableKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const d of blockedDates) keys.add(d.toDateString())
    for (const d of reservedDates) keys.add(d.toDateString())
    return keys
  }, [blockedDates, reservedDates])

  // Stable identities so react-day-picker doesn't re-render the day cells (which
  // is what made the hover state flicker).
  const isDisabledDay = useCallback(
    (date: Date) => {
      if (!calendarData) return true
      const day = startOfLocalDay(date)
      return day < startOfLocalDay(new Date()) || unavailableKeys.has(day.toDateString())
    },
    [unavailableKeys, calendarData]
  )
  const modifiers = useMemo(
    () => ({ blocked: blockedDates, reserved: reservedDates }),
    [blockedDates, reservedDates]
  )

  const handleToggleVisibility = async () => {
    try {
      const result = await toggleVisibility({ profileId: coachId })
      toast.success(result ? "Profile is now visible" : "Profile hidden")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update profile")
    }
  }

  if (coach === undefined) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <Skeleton className="mb-4 h-8 w-32" />
        <div className="grid min-w-0 gap-6 lg:grid-cols-3">
          <Skeleton className="h-64 md:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    )
  }

  if (coach === null) {
    return (
      <div className="container mx-auto max-w-5xl px-4 py-16 text-center">
        <h1 className="break-words font-bold text-2xl">Coach not found</h1>
        <p className="mt-2 text-muted-foreground">This profile may have been removed.</p>
        <Button asChild className="mt-6">
          <Link href="/coaches">Browse all coaches</Link>
        </Button>
      </div>
    )
  }

  const avatarUrl = coach.avatarUrl || coach.user.avatarUrl
  const displayName = coach.user.name

  const canBook =
    coach.hourlyRate !== undefined ||
    coach.halfDayRate !== undefined ||
    coach.fullDayRate !== undefined

  const isUnavailable = (date: Date) => unavailableKeys.has(startOfLocalDay(date).toDateString())

  // Reject a range that spans an unavailable day on selection (a click) rather
  // than via `excludeDisabled`, which recomputes during hover preview.
  const handleRangeSelect = (selected: DateRange | undefined) => {
    if (selected?.from && selected.to) {
      for (let d = new Date(selected.from); d <= selected.to; d.setDate(d.getDate() + 1)) {
        if (isUnavailable(d)) {
          toast.error("That range includes an unavailable day — pick dates that are all open.")
          setRange({ from: selected.from })
          return
        }
      }
    }
    setRange(selected)
  }

  let rangeLabel: string | null = null
  if (range?.from) {
    const isMultiDay = range.to && range.to.getTime() !== range.from.getTime()
    rangeLabel = isMultiDay
      ? `${fmtShort(range.from)} – ${fmtShort(range.to as Date)}`
      : fmtLong(range.from)
  }

  const initials =
    displayName
      .trim()
      .split(NAME_PARTS)
      .slice(0, 2)
      .map((part: string) => part[0]?.toUpperCase())
      .join("") || "C"
  const racingLabel = {
    "real-world": "On-track coaching",
    "sim-racing": "Sim racing coaching",
    both: "Track + sim coaching",
  }[coach.racingType as "real-world" | "sim-racing" | "both"]
  const rates = [
    { label: "Hourly", value: coach.hourlyRate },
    { label: "Half-day", value: coach.halfDayRate },
    { label: "Full-day", value: coach.fullDayRate },
  ].filter((rate) => rate.value !== undefined)
  const hasContact = Boolean(
    coach.contactInfo?.email ||
      coach.contactInfo?.phone ||
      Object.values(coach.socialLinks ?? {}).some(Boolean)
  )

  return (
    <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <Link
        className="mb-5 inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
        href="/coaches"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        All coaches
      </Link>
      <header className="mb-6 border-b pb-6 sm:mb-8 sm:pb-8">
        {racingLabel && (
          <p className="mb-4 font-medium text-primary text-xs uppercase tracking-[0.15em]">
            {racingLabel}
          </p>
        )}
        <div className="flex min-w-0 items-start gap-4 sm:gap-6">
          <Avatar className="size-20 shrink-0 rounded-xl sm:size-24">
            {avatarUrl && (
              <AvatarImage alt={displayName} className="object-cover" src={avatarUrl} />
            )}
            <AvatarFallback className="rounded-xl bg-primary/10 font-semibold text-2xl text-primary sm:text-3xl">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <h1 className="min-w-0 break-words font-bold text-2xl leading-tight tracking-tight sm:text-4xl">
                {displayName}
              </h1>
              {coach.isOwner && (
                <div className="flex flex-wrap gap-2">
                  <Button asChild className="min-h-11" size="sm" variant="outline">
                    <Link href="/coach/onboarding">
                      <Edit aria-hidden="true" className="mr-2 size-4" />
                      Edit profile
                    </Link>
                  </Button>
                  <Button
                    className="min-h-11"
                    onClick={handleToggleVisibility}
                    size="sm"
                    variant="outline"
                  >
                    {coach.isActive ? (
                      <>
                        <EyeOff aria-hidden="true" className="mr-2 size-4" />
                        Hide profile
                      </>
                    ) : (
                      <>
                        <Eye aria-hidden="true" className="mr-2 size-4" />
                        Show profile
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>
            {coach.headline && (
              <p className="mt-2 max-w-3xl break-words text-muted-foreground text-sm leading-relaxed sm:text-lg">
                {coach.headline}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-muted-foreground text-sm">
              {coach.location && (
                <span className="inline-flex min-w-0 items-start gap-1.5">
                  <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="break-words">{coach.location}</span>
                </span>
              )}
              {coach.yearsExperience !== undefined && (
                <span>{coach.yearsExperience}+ years of experience</span>
              )}
              {averageRating !== null && (
                <a
                  className="inline-flex items-center gap-1 hover:text-foreground"
                  href="#coach-reviews"
                >
                  <Star aria-hidden="true" className="size-4 fill-primary text-primary" />
                  {averageRating.toFixed(1)} ({reviewCount}{" "}
                  {reviewCount === 1 ? "review" : "reviews"})
                </a>
              )}
              {coach.verificationStatus === "verified" && (
                <span className="inline-flex items-center gap-1 text-primary">
                  <BadgeCheck aria-hidden="true" className="size-4" />
                  Verified coach
                </span>
              )}
              {!coach.isActive && <Badge variant="secondary">Profile hidden</Badge>}
            </div>
          </div>
        </div>
      </header>

      <div className="grid min-w-0 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-12">
        <aside
          aria-label="Session planning"
          className="min-w-0 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1"
        >
          <Card className="gap-0 overflow-hidden rounded-xl py-0 shadow-none">
            <CardContent className="space-y-5 p-4 sm:p-5">
              <div>
                <h2 className="font-semibold text-xl">Plan a session</h2>
                <p className="mt-2 text-muted-foreground text-sm leading-relaxed">
                  {canBook
                    ? "Choose dates and review session options before sending your request."
                    : "Message the coach to discuss session options and rates."}
                </p>
              </div>
              {canBook && (
                <dl className="divide-y border-y">
                  {rates.map((rate) => (
                    <div
                      className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 py-3"
                      key={rate.label}
                    >
                      <dt className="text-muted-foreground text-sm">{rate.label}</dt>
                      <dd className="break-words font-semibold text-xl tracking-tight">
                        {formatRentalUsd(rate.value as number)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {coach.isOwner ? (
                <p className="text-muted-foreground text-sm leading-relaxed">
                  This is your profile. Bookings will appear in your{" "}
                  <Link
                    className="font-medium text-foreground underline underline-offset-4"
                    href="/coach/dashboard"
                  >
                    coach dashboard
                  </Link>
                  .
                </p>
              ) : (
                <div className="space-y-3">
                  {canBook && (
                    <>
                      <Button
                        aria-controls="coach-calendar"
                        aria-expanded={calendarExpanded}
                        className="min-h-11 w-full justify-between gap-2 lg:hidden"
                        onClick={() => setCalendarExpanded((value) => !value)}
                        variant="outline"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
                          {rangeLabel ? "Change dates" : "Choose dates"}
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "size-4 shrink-0 transition-transform",
                            calendarExpanded && "rotate-180"
                          )}
                        />
                      </Button>
                      <div
                        className={cn("min-w-0 space-y-2 lg:block", !calendarExpanded && "hidden")}
                        id="coach-calendar"
                      >
                        <p className="font-medium text-sm">Session dates</p>
                        <div className="flex min-w-0 justify-center">
                          <Calendar
                            className="[--cell-size:clamp(2rem,calc((100vw-6rem)/7),2.25rem)]"
                            disabled={isDisabledDay}
                            mode="range"
                            modifiers={modifiers}
                            modifiersClassNames={MODIFIER_CLASSES}
                            month={calendarMonth}
                            onMonthChange={setCalendarMonth}
                            onSelect={handleRangeSelect}
                            selected={range}
                          />
                        </div>
                        {!calendarData && (
                          <output className="block text-muted-foreground text-xs">
                            Loading availability...
                          </output>
                        )}
                        <p className="text-muted-foreground text-xs leading-relaxed">
                          Unavailable dates are crossed out. Half-day and full-day sessions can span
                          multiple days.
                        </p>
                      </div>
                      {rangeLabel && (
                        <div className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-muted px-3 py-1">
                          <p className="min-w-0 break-words text-sm">{rangeLabel}</p>
                          <Button
                            aria-label="Clear session dates"
                            className="min-h-11 shrink-0 px-2"
                            onClick={() => setRange(undefined)}
                            size="sm"
                            variant="ghost"
                          >
                            Clear
                          </Button>
                        </div>
                      )}
                      <Button
                        className="min-h-12 w-full"
                        disabled={!(isSignedIn && coach.isActive && range?.from && calendarData)}
                        onClick={() => setBookingOpen(true)}
                        size="lg"
                      >
                        Request session
                      </Button>
                    </>
                  )}
                  <Button
                    className="min-h-12 w-full"
                    disabled={!(isSignedIn && coach.isActive)}
                    onClick={() => setContactOpen(true)}
                    size="lg"
                    variant={canBook ? "outline" : "default"}
                  >
                    <MessageSquare aria-hidden="true" className="mr-2 size-4" />
                    {canBook ? "Message coach" : "Contact coach"}
                  </Button>
                  {canBook && (
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      The coach reviews your request. Payment follows approval.
                    </p>
                  )}
                  {!isSignedIn && (
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      <Link
                        className="font-medium text-foreground underline underline-offset-4"
                        href="/sign-in"
                      >
                        Sign in
                      </Link>{" "}
                      to request a session or message this coach.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </aside>

        <div className="min-w-0 space-y-8 lg:col-start-1 lg:row-start-1">
          <section aria-labelledby="coach-about-heading" className="space-y-4 border-b pb-8">
            <h2 className="font-semibold text-xl" id="coach-about-heading">
              About {displayName.split(" ")[0]}
            </h2>
            <p className="whitespace-pre-line break-words text-muted-foreground leading-relaxed">
              {coach.bio}
            </p>
          </section>
          {coach.specialties.length > 0 && (
            <section
              aria-labelledby="coach-specialties-heading"
              className="space-y-4 border-b pb-8"
            >
              <h2 className="font-semibold text-xl" id="coach-specialties-heading">
                Coaching specialties
              </h2>
              <div className="flex flex-wrap gap-2">
                {coach.specialties.map((specialty: string) => (
                  <Badge
                    className="max-w-full whitespace-normal break-words rounded-md px-3 py-1.5 font-normal text-sm"
                    key={specialty}
                    variant="secondary"
                  >
                    {specialty}
                  </Badge>
                ))}
              </div>
            </section>
          )}
          {coach.certifications && coach.certifications.length > 0 && (
            <section
              aria-labelledby="coach-certifications-heading"
              className="space-y-4 border-b pb-8"
            >
              <h2 className="font-semibold text-xl" id="coach-certifications-heading">
                Certifications
              </h2>
              <ul className="space-y-3">
                {coach.certifications.map((certification: string) => (
                  <li className="break-words text-muted-foreground text-sm" key={certification}>
                    {certification}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {coach.tracksCoachedAt && coach.tracksCoachedAt.length > 0 && (
            <section aria-labelledby="coach-tracks-heading" className="space-y-4 border-b pb-8">
              <h2 className="font-semibold text-xl" id="coach-tracks-heading">
                Tracks coached
              </h2>
              <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {coach.tracksCoachedAt.map((track: string) => (
                  <li className="break-words text-muted-foreground text-sm" key={track}>
                    {track}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section
            aria-labelledby="coach-reviews-heading"
            className="scroll-mt-24 space-y-4"
            id="coach-reviews"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold text-xl" id="coach-reviews-heading">
                Reviews
              </h2>
              {averageRating !== null && (
                <p className="text-muted-foreground text-sm">
                  {averageRating.toFixed(1)} from {reviewCount}{" "}
                  {reviewCount === 1 ? "review" : "reviews"}
                </p>
              )}
            </div>
            {reviews === undefined ? (
              <>
                <output className="sr-only">Loading reviews...</output>
                <Skeleton className="h-24 w-full" />
              </>
            ) : reviews.length === 0 ? (
              <p className="text-muted-foreground text-sm">No reviews yet.</p>
            ) : (
              <div className="divide-y">
                {reviews.slice(0, 5).map((review: any) => (
                  <article className="py-5 first:pt-0" key={review._id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="min-w-0 break-words font-semibold text-sm">
                        {review.reviewer?.name || "Anonymous"}
                      </h3>
                      <span
                        aria-label={`${review.rating} out of 5 stars`}
                        className="inline-flex shrink-0 items-center gap-1 text-sm"
                        role="img"
                      >
                        <Star aria-hidden="true" className="size-4 fill-primary text-primary" />
                        {review.rating}
                      </span>
                    </div>
                    {review.title && (
                      <p className="mt-2 break-words font-medium text-sm">{review.title}</p>
                    )}
                    <p className="mt-1 whitespace-pre-line break-words text-muted-foreground text-sm leading-relaxed">
                      {review.review}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
          {hasContact && (
            <section aria-labelledby="coach-contact-heading" className="space-y-3 border-t pt-8">
              <h2 className="font-semibold text-xl" id="coach-contact-heading">
                Contact and social
              </h2>
              {coach.contactInfo?.email && (
                <a
                  className="flex min-h-11 min-w-0 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                  href={`mailto:${coach.contactInfo.email}`}
                >
                  <Mail aria-hidden="true" className="size-4 shrink-0" />
                  <span className="break-all">{coach.contactInfo.email}</span>
                </a>
              )}
              {coach.contactInfo?.phone && (
                <a
                  className="flex min-h-11 min-w-0 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                  href={`tel:${coach.contactInfo.phone}`}
                >
                  <Phone aria-hidden="true" className="size-4 shrink-0" />
                  <span className="break-words">{coach.contactInfo.phone}</span>
                </a>
              )}
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {coach.socialLinks?.instagram && (
                  <a
                    className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                    href={socialUrl("https://instagram.com/", coach.socialLinks.instagram)}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Instagram aria-hidden="true" className="size-4" />
                    Instagram
                  </a>
                )}
                {coach.socialLinks?.twitter && (
                  <a
                    className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                    href={socialUrl("https://twitter.com/", coach.socialLinks.twitter)}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Twitter aria-hidden="true" className="size-4" />
                    Twitter
                  </a>
                )}
                {coach.socialLinks?.linkedin && (
                  <a
                    className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                    href={socialUrl("https://linkedin.com/in/", coach.socialLinks.linkedin)}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Linkedin aria-hidden="true" className="size-4" />
                    LinkedIn
                  </a>
                )}
                {coach.socialLinks?.website && (
                  <a
                    className="inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
                    href={
                      coach.socialLinks.website.startsWith("http")
                        ? coach.socialLinks.website
                        : `https://${coach.socialLinks.website}`
                    }
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Globe aria-hidden="true" className="size-4" />
                    Website
                  </a>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
      {!coach.isOwner && (
        <CoachContactDialog
          coachName={displayName}
          coachProfileId={coachId}
          onOpenChange={setContactOpen}
          open={contactOpen}
        />
      )}
      {!coach.isOwner && range?.from && (
        <CoachBookingDialog
          coachName={displayName}
          coachProfileId={coachId}
          endDate={range.to ?? range.from}
          fullDayRate={coach.fullDayRate}
          halfDayRate={coach.halfDayRate}
          hourlyRate={coach.hourlyRate}
          onOpenChange={setBookingOpen}
          open={bookingOpen}
          startDate={range.from}
        />
      )}
    </div>
  )
}
