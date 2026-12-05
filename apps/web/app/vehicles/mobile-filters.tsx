"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@workspace/ui/components/sheet"
import { SlidersHorizontal } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { FilterSections } from "./filter-sections"
import type { FilterActions, FilterState, TrackItem, VehicleItem } from "./types"

type MobileFiltersProps = {
  filters: FilterState
  actions: FilterActions
  tracks: TrackItem[]
  vehicles: VehicleItem[]
  activeFiltersCount: number
  filteredCount?: number
  isLoading?: boolean
  searchControls?: ReactNode
  onOpenChange?: (open: boolean) => void
}

export function MobileFilters({
  filters,
  actions,
  tracks,
  vehicles,
  activeFiltersCount,
  filteredCount = 0,
  isLoading = false,
  searchControls,
  onOpenChange,
}: MobileFiltersProps) {
  const [open, setOpen] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    onOpenChange?.(nextOpen)
  }

  useEffect(() => {
    if (!open) return
    const closeAtDesktop = () => {
      if (window.innerWidth >= 1280) {
        setOpen(false)
        onOpenChange?.(false)
      }
    }
    window.addEventListener("resize", closeAtDesktop)
    closeAtDesktop()
    return () => window.removeEventListener("resize", closeAtDesktop)
  }, [open, onOpenChange])

  return (
    <Sheet onOpenChange={handleOpenChange} open={open}>
      <SheetTrigger asChild>
        <Button
          aria-label={`Search and filters${activeFiltersCount > 0 ? `, ${activeFiltersCount} active` : ""}`}
          className="h-11 min-w-0 justify-center gap-2 px-3"
          variant="outline"
        >
          <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />
          Filters
          {activeFiltersCount > 0 && (
            <Badge aria-hidden="true" className="text-xs" variant="secondary">
              {activeFiltersCount}
            </Badge>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent
        className="flex w-[calc(100vw-1rem)] max-w-sm flex-col gap-0 overflow-hidden rounded-none p-0 sm:w-[26rem] sm:max-w-[26rem] [&>button]:top-3 [&>button]:right-3"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          titleRef.current?.focus()
        }}
        side="left"
      >
        <SheetHeader className="shrink-0 space-y-0 border-b px-5 py-3 pr-16 text-left">
          <SheetTitle className="flex h-11 items-center gap-2 text-lg" ref={titleRef} tabIndex={-1}>
            Search and filters
            {activeFiltersCount > 0 && <Badge variant="secondary">{activeFiltersCount}</Badge>}
          </SheetTitle>
          <SheetDescription className="sr-only">
            Search vehicles and adjust filters. Changes update results immediately.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5">
          {searchControls}
          <div className={searchControls ? "border-t pt-6" : undefined}>
            <FilterSections
              actions={actions}
              filters={filters}
              tracks={tracks}
              vehicles={vehicles}
            />
          </div>
        </div>

        {/* Sticky footer with result count */}
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t bg-background px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            className="h-11 px-2"
            disabled={activeFiltersCount === 0}
            onClick={actions.clearFilters}
            variant="ghost"
          >
            Clear all
          </Button>
          <Button
            className="min-h-11 min-w-0 flex-1 whitespace-normal"
            disabled={isLoading}
            onClick={() => handleOpenChange(false)}
            size="lg"
          >
            {isLoading
              ? "Loading listings…"
              : `Show ${filteredCount} matching ${filteredCount === 1 ? "listing" : "listings"}`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
