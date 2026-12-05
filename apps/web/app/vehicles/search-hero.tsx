"use client"

import { Button } from "@workspace/ui/components/button"
import { Calendar as CalendarComponent } from "@workspace/ui/components/calendar"
import { Input } from "@workspace/ui/components/input"
import { Popover, PopoverContent, PopoverTrigger } from "@workspace/ui/components/popover"
import { cn } from "@workspace/ui/lib/utils"
import { format } from "date-fns"
import { CalendarDays, Loader2, MapPin, Navigation, Search, X } from "lucide-react"
import * as React from "react"
import type { DateRange } from "react-day-picker"
import type { FilterActions, FilterState, TrackItem } from "./types"

type SearchHeroProps = {
  embedded?: boolean
  filters: FilterState
  actions: FilterActions
  tracks: TrackItem[]
  searchSuggestions: string[]
  activeFiltersCount: number
  dateRange: DateRange | undefined
  datePickerOpen: boolean
  setDatePickerOpen: (open: boolean) => void
  isMobile: boolean
  getCurrentLocation: () => void
  geocodeZipCode: (zip: string) => void
  isGeocodingZip: boolean
  isGettingLocation: boolean
  locationError: string | null
}

type QuickChip = {
  label: string
  isActive: (f: FilterState) => boolean
  apply: (a: FilterActions, active: boolean) => void
}

const QUICK_CHIPS: QuickChip[] = [
  {
    label: "RWD",
    isActive: (f) => f.selectedDriveType === "RWD",
    apply: (a, active) => a.setSelectedDriveType(active ? "all" : "RWD"),
  },
  {
    label: "AWD",
    isActive: (f) => f.selectedDriveType === "AWD",
    apply: (a, active) => a.setSelectedDriveType(active ? "all" : "AWD"),
  },
  {
    label: "Manual",
    isActive: (f) => f.selectedTransmission === "Manual",
    apply: (a, active) => a.setSelectedTransmission(active ? "all" : "Manual"),
  },
  {
    label: "500+ HP",
    isActive: (f) => f.minHorsepower === "500",
    apply: (a, active) => a.setMinHorsepower(active ? "" : "500"),
  },
  {
    label: "$500/day or less",
    isActive: (f) => f.selectedPriceRange === "0-50000",
    apply: (a, active) => {
      a.setSelectedPriceRange(active ? "any" : "0-50000")
      a.setCustomPriceRange(null)
    },
  },
  {
    label: "Track Ready",
    isActive: (f) => f.selectedTireType === "R-Compound",
    apply: (a, active) => a.setSelectedTireType(active ? "all" : "R-Compound"),
  },
]

export function SearchHero({
  embedded = false,
  filters,
  actions,
  tracks: _tracks,
  searchSuggestions: _searchSuggestions,
  activeFiltersCount: _activeFiltersCount,
  dateRange,
  datePickerOpen,
  setDatePickerOpen,
  isMobile,
  getCurrentLocation,
  geocodeZipCode,
  isGeocodingZip,
  isGettingLocation,
  locationError,
}: SearchHeroProps) {
  const [zipInput, setZipInput] = React.useState(filters.locationZipCode)

  // Keep local zip in sync when cleared/changed elsewhere
  React.useEffect(() => {
    setZipInput(filters.locationZipCode)
  }, [filters.locationZipCode])

  const submitLocation = () => {
    const zip = zipInput.trim()
    if (zip) {
      geocodeZipCode(zip)
    }
  }

  const hasLocation = Boolean(filters.locationLabel || filters.userLocation)
  const getDatesLabel = () => {
    if (dateRange?.from && dateRange?.to) {
      return `${format(dateRange.from, "MMM d")} – ${format(dateRange.to, "MMM d")}`
    }
    if (dateRange?.from) {
      return format(dateRange.from, "MMM d")
    }
    return "Any dates"
  }
  const datesLabel = getDatesLabel()

  return (
    <div className={cn("bg-background", !embedded && "border-border border-b")}>
      <div className={embedded ? "min-w-0" : "container mx-auto px-4 py-3 sm:px-6 sm:py-4"}>
        {/* Search bar */}
        <div
          className={cn(
            "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-xl border bg-card p-1.5 min-[375px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]",
            !embedded && "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
          )}
        >
          {/* Keyword */}
          <div
            className={cn(
              "col-span-2 flex min-w-0 items-center gap-2 border-b px-2 py-1 min-[375px]:col-span-3",
              !embedded && "lg:col-span-1 lg:border-0"
            )}
          >
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              aria-label="Search vehicles"
              className="h-11 min-w-0 border-0 bg-transparent p-0 text-base shadow-none focus-visible:ring-2 lg:text-sm"
              onChange={(e) => actions.setSearchQuery(e.target.value)}
              placeholder="Search make, model, or track…"
              value={filters.searchQuery}
            />
            {filters.searchQuery && (
              <button
                aria-label="Clear search"
                className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-ring"
                onClick={() => actions.setSearchQuery("")}
                type="button"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          {/* Location */}
          <div className="col-span-2 flex min-w-0 items-center gap-1 px-2 py-1 lg:border-l lg:px-3 min-[375px]:col-span-1">
            <MapPin className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
            {hasLocation ? (
              <div className="flex min-w-0 flex-1 items-center justify-between">
                <span className="truncate text-sm">
                  {filters.locationLabel || "Current location"}
                </span>
                <button
                  aria-label="Clear location"
                  className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-ring"
                  onClick={() => actions.clearLocationFilter()}
                  type="button"
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <>
                <Input
                  aria-label="Location ZIP code"
                  className="h-11 min-w-0 border-0 bg-transparent p-0 text-base shadow-none focus-visible:ring-2 lg:text-sm"
                  inputMode="numeric"
                  onChange={(e) => setZipInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitLocation()
                  }}
                  placeholder="ZIP code"
                  value={zipInput}
                />
                <button
                  aria-label="Use current location"
                  className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-ring"
                  onClick={getCurrentLocation}
                  type="button"
                >
                  {isGettingLocation ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Navigation className="size-4" />
                  )}
                </button>
              </>
            )}
          </div>

          {/* Dates */}
          <Popover onOpenChange={setDatePickerOpen} open={datePickerOpen}>
            <PopoverTrigger asChild>
              <button
                className="flex h-11 min-w-0 items-center gap-2 rounded-md border-l px-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-ring lg:px-3"
                type="button"
              >
                <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
                <span
                  className={cn("truncate text-sm", !dateRange?.from && "text-muted-foreground")}
                >
                  {datesLabel}
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
              sideOffset={8}
            >
              <div className="p-3">
                <CalendarComponent
                  className="p-2 [--cell-size:clamp(2rem,calc((100vw-5rem)/7),2.5rem)]"
                  disabled={(date) => {
                    const today = new Date()
                    today.setHours(0, 0, 0, 0)
                    return date < today
                  }}
                  initialFocus
                  mode="range"
                  numberOfMonths={isMobile ? 1 : 2}
                  onSelect={(range) => actions.setDateRange(range)}
                  selected={dateRange}
                />
                {dateRange?.from && (
                  <div className="border-t p-3">
                    <Button
                      className="w-full"
                      onClick={() => {
                        actions.setDateRange(undefined)
                        actions.setSelectedDates({ start: "", end: "" })
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <X className="mr-2 size-4" />
                      Clear dates
                    </Button>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          {/* Search button */}
          <Button
            aria-label="Search"
            className="size-11 shrink-0 gap-2 p-0 sm:w-auto sm:px-4"
            onClick={submitLocation}
            size="lg"
          >
            {isGeocodingZip ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            <span className="sr-only sm:not-sr-only">Search</span>
          </Button>
        </div>

        {locationError && <p className="mt-2 px-3 text-destructive text-xs">{locationError}</p>}

        {/* Quick filter chips */}
        <div className="mt-3 flex flex-wrap gap-2">
          {QUICK_CHIPS.map((chip) => {
            const active = chip.isActive(filters)
            return (
              <Button
                aria-pressed={active}
                className={cn(
                  "h-11 shrink-0 whitespace-nowrap rounded-md border px-3 font-medium text-xs transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
                )}
                key={chip.label}
                onClick={() => chip.apply(actions, active)}
                size="sm"
                type="button"
                variant="outline"
              >
                {chip.label}
              </Button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
