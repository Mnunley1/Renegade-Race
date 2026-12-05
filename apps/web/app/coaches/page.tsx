"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { cn } from "@workspace/ui/lib/utils"
import { useQuery } from "convex/react"
import { ArrowUpRight, Search, SlidersHorizontal, X } from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { CoachCard } from "@/components/coach-card"
import { useDebounce } from "@/hooks/useDebounce"
import { api } from "@/lib/convex"

const ITEMS_PER_PAGE = 12
const RACING_TYPES = [
  { value: "all", label: "All coaches" },
  { value: "real-world", label: "On track" },
  { value: "sim-racing", label: "Sim racing" },
  { value: "both", label: "Track + sim" },
] as const

type RacingFilter = (typeof RACING_TYPES)[number]["value"]

export default function CoachesPage() {
  const [racingTypeFilter, setRacingTypeFilter] = useState<RacingFilter>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [locationFilter, setLocationFilter] = useState("")
  const [specialtyFilter, setSpecialtyFilter] = useState("all")
  const [page, setPage] = useState(1)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const debouncedSearchQuery = useDebounce(searchQuery, 300)

  // Keep choices available while narrowing results. This public query still enforces
  // active-profile visibility; local predicates mirror its racing/location rules.
  const coachesData = useQuery(api.coachProfiles.list, {})
  const userCoachProfile = useQuery(api.coachProfiles.getByUser)
  const allCoaches = useMemo(
    () =>
      (coachesData ?? []).map((coach) => ({
        id: coach._id as string,
        name: coach.user?.name || "Unknown Coach",
        avatarUrl: coach.avatarUrl || coach.user?.avatarUrl,
        location: coach.location,
        headline: coach.headline,
        bio: coach.bio,
        specialties: coach.specialties,
        yearsExperience: coach.yearsExperience,
        hourlyRate: coach.hourlyRate,
        halfDayRate: coach.halfDayRate,
        fullDayRate: coach.fullDayRate,
        rating: coach.rating,
        reviewCount: coach.reviewCount,
        verificationStatus: coach.verificationStatus,
        racingType: coach.racingType,
      })),
    [coachesData]
  )
  const uniqueLocations = useMemo(
    () => Array.from(new Set(allCoaches.map((coach) => coach.location).filter(Boolean))).sort(),
    [allCoaches]
  )
  const uniqueSpecialties = useMemo(
    () => Array.from(new Set(allCoaches.flatMap((coach) => coach.specialties))).sort(),
    [allCoaches]
  )
  const coaches = useMemo(() => {
    const query = debouncedSearchQuery.trim().toLowerCase()
    return allCoaches.filter((coach) => {
      if (
        racingTypeFilter !== "all" &&
        coach.racingType !== racingTypeFilter &&
        coach.racingType !== "both"
      )
        return false
      if (locationFilter && coach.location !== locationFilter) return false
      if (specialtyFilter !== "all" && !coach.specialties.includes(specialtyFilter)) return false
      return (
        !query ||
        [coach.name, coach.location, coach.headline, coach.bio, ...coach.specialties].some(
          (value) => value?.toLowerCase().includes(query)
        )
      )
    })
  }, [allCoaches, debouncedSearchQuery, racingTypeFilter, locationFilter, specialtyFilter])
  const paginatedCoaches = coaches.slice(0, page * ITEMS_PER_PAGE)
  const activeFilterCount =
    Number(racingTypeFilter !== "all") +
    Number(Boolean(searchQuery.trim())) +
    Number(Boolean(locationFilter)) +
    Number(specialtyFilter !== "all")
  const hasActiveFilters = activeFilterCount > 0
  const isLoading = coachesData === undefined
  useEffect(() => {
    setPage(1)
  }, [debouncedSearchQuery, racingTypeFilter, locationFilter, specialtyFilter])
  useEffect(() => {
    if (!filtersOpen) return
    const closeOnDesktop = () => {
      if (window.innerWidth >= 1024) setFiltersOpen(false)
    }
    window.addEventListener("resize", closeOnDesktop)
    closeOnDesktop()
    return () => window.removeEventListener("resize", closeOnDesktop)
  }, [filtersOpen])
  const resetFilters = () => {
    setSearchQuery("")
    setLocationFilter("")
    setRacingTypeFilter("all")
    setSpecialtyFilter("all")
    setPage(1)
  }

  const searchControl = (
    <div className="relative min-w-0">
      <Search
        aria-hidden="true"
        className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        aria-label="Search coaches"
        className="h-12 pr-12 pl-10 text-base"
        onChange={(event) => setSearchQuery(event.target.value)}
        placeholder="Name, specialty or location"
        value={searchQuery}
      />
      {searchQuery && (
        <Button
          aria-label="Clear coach search"
          className="absolute top-1/2 right-1 size-11 -translate-y-1/2"
          onClick={() => setSearchQuery("")}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      )}
    </div>
  )
  const racingControl = (
    <fieldset className="min-w-0">
      <legend className="sr-only">Coaching type</legend>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {RACING_TYPES.map((type) => (
          <button
            aria-pressed={racingTypeFilter === type.value}
            className={cn(
              "min-h-11 rounded-md border px-3 py-2 font-medium text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              racingTypeFilter === type.value
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
            )}
            key={type.value}
            onClick={() => setRacingTypeFilter(type.value)}
            type="button"
          >
            {type.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
  const locationControl = (
    <Select
      onValueChange={(value) => setLocationFilter(value === "all" ? "" : value)}
      value={locationFilter || "all"}
    >
      <SelectTrigger aria-label="Coach location" className="h-12 w-full min-w-0">
        <SelectValue placeholder="Location" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All locations</SelectItem>
        {uniqueLocations.map((location) => (
          <SelectItem key={location} value={location}>
            {location}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
  const specialtyControl = (
    <Select onValueChange={setSpecialtyFilter} value={specialtyFilter}>
      <SelectTrigger aria-label="Coaching specialty" className="h-12 w-full min-w-0">
        <SelectValue placeholder="Specialty" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All specialties</SelectItem>
        {uniqueSpecialties.map((specialty) => (
          <SelectItem key={specialty} value={specialty}>
            {specialty}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 grid items-center gap-8 border-b pb-6 sm:mb-8 sm:pb-8 md:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)] lg:gap-12">
        <div className="min-w-0">
          <p className="mb-3 font-medium text-primary text-xs uppercase tracking-[0.2em]">
            Driver coaching
          </p>
          <h1 className="break-words font-bold text-3xl leading-tight tracking-tight sm:text-5xl lg:text-6xl">
            Find your <span className="text-primary">coach.</span>
          </h1>
          <p className="mt-4 max-w-lg text-muted-foreground text-sm leading-relaxed sm:text-base">
            Build confidence on track or sharpen your sim racing. Find a coach for your experience,
            goals and next session.
          </p>
          {userCoachProfile !== undefined && (
            <Button asChild className="mt-4 min-h-11 gap-2 px-0 text-foreground" variant="link">
              <Link
                href={userCoachProfile ? `/coaches/${userCoachProfile._id}` : "/coach/onboarding"}
              >
                {userCoachProfile ? "Manage your coaching profile" : "Become a coach"}
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          )}
        </div>
        <div className="relative hidden aspect-[16/9] overflow-hidden rounded-xl bg-muted md:block">
          <Image
            alt=""
            className="object-cover object-[center_65%]"
            fill
            priority
            sizes="(max-width:767px) 0px, (max-width:1279px) 45vw, 550px"
            src="/images/christian-palazzolo-UF0QX-zaNXc-unsplash.jpg"
          />
        </div>
      </header>

      <div className="mb-6 hidden space-y-4 lg:block">
        <div className="grid grid-cols-[minmax(0,1fr)_220px_220px] gap-3">
          {searchControl}
          {locationControl}
          {specialtyControl}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {racingControl}
          {hasActiveFilters && (
            <Button className="min-h-11" onClick={resetFilters} variant="ghost">
              Clear all
            </Button>
          )}
        </div>
      </div>

      <section aria-labelledby="coaching-results-heading">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold text-xl" id="coaching-results-heading">
              {hasActiveFilters ? "Matching coaches" : "Meet your next coach"}
            </h2>
            <p aria-live="polite" className="mt-1 text-muted-foreground text-sm">
              {isLoading
                ? "Loading coaches..."
                : `Showing ${paginatedCoaches.length} of ${coaches.length} ${coaches.length === 1 ? "coach" : "coaches"}`}
            </p>
          </div>
          <div className="lg:hidden">
            <Sheet onOpenChange={setFiltersOpen} open={filtersOpen}>
              <SheetTrigger asChild>
                <Button
                  aria-label={`Search and filters${activeFilterCount ? `, ${activeFilterCount} active` : ""}`}
                  className="min-h-11 gap-2"
                  variant="outline"
                >
                  <SlidersHorizontal aria-hidden="true" className="size-4" />
                  Filters
                  {activeFilterCount > 0 && <Badge variant="secondary">{activeFilterCount}</Badge>}
                </Button>
              </SheetTrigger>
              <SheetContent
                className="flex w-[calc(100vw-1rem)] max-w-sm flex-col gap-0 overflow-hidden rounded-none p-0 [&>button]:top-4 [&>button]:right-4"
                side="left"
              >
                <SheetHeader className="shrink-0 border-b p-5 pr-16 text-left">
                  <SheetTitle>Find a coach</SheetTitle>
                  <SheetDescription>
                    Search and filter coaches. Results update as you choose.
                  </SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-5">
                  <div className="space-y-2">
                    <p className="font-medium text-sm">Search</p>
                    {searchControl}
                  </div>
                  <div className="space-y-3">
                    <p className="font-medium text-sm">Coaching type</p>
                    {racingControl}
                  </div>
                  <div className="space-y-2">
                    <p className="font-medium text-sm">Location</p>
                    {locationControl}
                  </div>
                  <div className="space-y-2">
                    <p className="font-medium text-sm">Specialty</p>
                    {specialtyControl}
                  </div>
                </div>
                <div className="flex shrink-0 gap-3 border-t bg-background px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <Button
                    className="min-h-11"
                    disabled={!hasActiveFilters}
                    onClick={resetFilters}
                    variant="ghost"
                  >
                    Clear all
                  </Button>
                  <Button
                    className="min-h-11 min-w-0 flex-1 whitespace-normal"
                    disabled={isLoading}
                    onClick={() => setFiltersOpen(false)}
                  >
                    {isLoading
                      ? "Loading..."
                      : `Show ${coaches.length} ${coaches.length === 1 ? "coach" : "coaches"}`}
                  </Button>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
        {isLoading ? (
          <div
            aria-label="Loading coaches"
            className="grid gap-6 md:grid-cols-2 xl:grid-cols-3"
            role="status"
          >
            {Array.from({ length: 6 }).map((_, index) => (
              <div aria-hidden="true" className="space-y-5 rounded-xl border p-5" key={index}>
                <div className="flex gap-4">
                  <Skeleton className="size-16 rounded-lg" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                </div>
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-12 w-full" />
              </div>
            ))}
          </div>
        ) : coaches.length === 0 ? (
          <div className="rounded-xl border border-dashed px-5 py-12 text-center">
            <h3 className="font-semibold text-lg">
              {hasActiveFilters ? "No coaches match your search" : "No coaches available yet"}
            </h3>
            <p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
              {hasActiveFilters
                ? "Try a different location, specialty or coaching type."
                : "Coaches will appear here as they join Renegade."}
            </p>
            {hasActiveFilters ? (
              <Button className="mt-5 min-h-11" onClick={resetFilters} variant="outline">
                Clear all filters
              </Button>
            ) : (
              <Button asChild className="mt-5 min-h-11" variant="outline">
                <Link href="/coach/onboarding">Become a coach</Link>
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="grid min-w-0 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {paginatedCoaches.map((coach) => (
                <CoachCard key={coach.id} {...coach} />
              ))}
            </div>
            {paginatedCoaches.length < coaches.length && (
              <div className="flex justify-center pt-8">
                <Button
                  className="min-h-11"
                  onClick={() => setPage((value) => value + 1)}
                  variant="outline"
                >
                  Load more ({coaches.length - paginatedCoaches.length} remaining)
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
