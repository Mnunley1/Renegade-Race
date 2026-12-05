"use client"

import { api } from "@renegade/backend/convex/_generated/api"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { useQuery } from "convex/react"
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  format,
  getDay,
  isSameMonth,
  parseISO,
  startOfMonth,
  subMonths,
} from "date-fns"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useMemo, useState } from "react"
import { LoadingState } from "@/components/loading-state"
import { PageHeader } from "@/components/page-header"

export default function ReservationCalendarPage() {
  const [currentMonth, setCurrentMonth] = useState(new Date())

  const monthStart = startOfMonth(currentMonth)
  const monthEnd = endOfMonth(currentMonth)

  const result = useQuery(api.admin.getAllReservations, {
    startDate: format(monthStart, "yyyy-MM-dd"),
    endDate: format(monthEnd, "yyyy-MM-dd"),
    limit: 500,
  })

  const days = eachDayOfInterval({ start: monthStart, end: monthEnd })
  const startDayOfWeek = getDay(monthStart) // 0 = Sunday

  const reservationsByDay = useMemo(() => {
    if (!result?.reservations) return {}
    const map: Record<string, { confirmed: number; pending: number; completed: number }> = {}

    for (const res of result.reservations) {
      try {
        const start = parseISO(res.startDate)
        const end = parseISO(res.endDate)
        const daysInRange = eachDayOfInterval({ start, end })

        for (const day of daysInRange) {
          if (!isSameMonth(day, currentMonth)) continue
          const key = format(day, "yyyy-MM-dd")
          if (!map[key]) map[key] = { confirmed: 0, pending: 0, completed: 0 }
          if (res.status === "confirmed") map[key].confirmed++
          else if (res.status === "pending") map[key].pending++
          else if (res.status === "completed") map[key].completed++
        }
      } catch {
        /* skip invalid dates */
      }
    }
    return map
  }, [result?.reservations, currentMonth])

  if (result === undefined) return <LoadingState message="Loading calendar..." />

  return (
    <div className="space-y-6">
      <PageHeader description="Monthly view of all reservations" title="Reservation Calendar" />
      <Card>
        <CardHeader className="flex flex-col items-start justify-between gap-3 space-y-0 sm:flex-row sm:items-center">
          <CardTitle>{format(currentMonth, "MMMM yyyy")}</CardTitle>
          <div className="flex gap-2">
            <Button
              aria-label="Previous month"
              className="size-11"
              onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
              size="sm"
              variant="outline"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button onClick={() => setCurrentMonth(new Date())} size="sm" variant="outline">
              Today
            </Button>
            <Button
              aria-label="Next month"
              className="size-11"
              onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
              size="sm"
              variant="outline"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap gap-x-4 gap-y-2 text-xs">
            <div className="flex items-center gap-1">
              <div className="h-2 w-2 rounded-full bg-blue-500" /> Confirmed
            </div>
            <div className="flex items-center gap-1">
              <div className="h-2 w-2 rounded-full bg-yellow-500" /> Pending
            </div>
            <div className="flex items-center gap-1">
              <div className="h-2 w-2 rounded-full bg-emerald-500" /> Completed
            </div>
          </div>
          <section
            aria-label="Reservation calendar, scroll horizontally to see all days"
            className="overflow-x-auto overscroll-x-contain rounded-lg focus-visible:outline-ring"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: this overflow region must be scrollable from the keyboard.
            tabIndex={0}
          >
            <div className="grid min-w-[560px] grid-cols-7 gap-px rounded-lg border bg-muted">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div
                  className="bg-background p-2 text-center font-medium text-muted-foreground text-xs"
                  key={d}
                >
                  {d}
                </div>
              ))}
              {Array.from({ length: startDayOfWeek }).map((_, i) => (
                <div className="bg-background p-2" key={`empty-${i}`} />
              ))}
              {days.map((day) => {
                const key = format(day, "yyyy-MM-dd")
                const counts = reservationsByDay[key]
                return (
                  <div className="min-h-[80px] bg-background p-2" key={key}>
                    <span className="text-sm">{format(day, "d")}</span>
                    {counts && (
                      <div className="mt-1 space-y-0.5">
                        {counts.confirmed > 0 && (
                          <div className="rounded bg-blue-100 px-1 text-[10px] text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                            {counts.confirmed} confirmed
                          </div>
                        )}
                        {counts.pending > 0 && (
                          <div className="rounded bg-yellow-100 px-1 text-[10px] text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400">
                            {counts.pending} pending
                          </div>
                        )}
                        {counts.completed > 0 && (
                          <div className="rounded bg-emerald-100 px-1 text-[10px] text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                            {counts.completed} completed
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </CardContent>
      </Card>
    </div>
  )
}
