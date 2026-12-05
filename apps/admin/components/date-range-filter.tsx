"use client"

import { Button } from "@workspace/ui/components/button"
import { Calendar } from "@workspace/ui/components/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@workspace/ui/components/popover"
import { cn } from "@workspace/ui/lib/utils"
import { format } from "date-fns"
import { CalendarIcon, X } from "lucide-react"
import type { DateRange } from "react-day-picker"

interface DateRangeFilterProps {
  dateRange: DateRange | undefined
  onDateRangeChange: (range: DateRange | undefined) => void
  className?: string
}

export function DateRangeFilter({ dateRange, onDateRangeChange, className }: DateRangeFilterProps) {
  return (
    <div className={cn("flex w-full min-w-0 items-center gap-2 sm:w-auto", className)}>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            className={cn(
              "h-auto min-h-11 w-full min-w-0 flex-1 shrink justify-start whitespace-normal text-left font-normal sm:w-[280px]",
              !dateRange && "text-muted-foreground"
            )}
            variant="outline"
          >
            <CalendarIcon className="mr-2 size-4" />
            {dateRange?.from ? (
              dateRange.to ? (
                <>
                  {format(dateRange.from, "LLL dd, y")} - {format(dateRange.to, "LLL dd, y")}
                </>
              ) : (
                format(dateRange.from, "LLL dd, y")
              )
            ) : (
              <span>Pick a date range</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
        >
          <Calendar
            className="p-2 [--cell-size:clamp(2rem,calc((100vw-4rem)/7),2.5rem)]"
            defaultMonth={dateRange?.from}
            initialFocus
            mode="range"
            numberOfMonths={2}
            onSelect={onDateRangeChange}
            selected={dateRange}
          />
        </PopoverContent>
      </Popover>
      {dateRange && (dateRange.from || dateRange.to) && (
        <Button
          aria-label="Clear date range"
          className="size-11 shrink-0"
          onClick={() => onDateRangeChange(undefined)}
          size="sm"
          variant="ghost"
        >
          <X className="size-4" />
        </Button>
      )}
    </div>
  )
}
