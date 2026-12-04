"use client"

import { useParams } from "next/navigation"
import { PaidSeatBookingDetail } from "@/components/grid/paid-seat-workspace"
import type { Id } from "@/lib/convex"

export default function SeatBookingHistoryPage() {
  const { id } = useParams<{ id: string }>()
  return (
    <main className="container mx-auto min-w-0 px-4 py-8 sm:px-6">
      <PaidSeatBookingDetail id={id as Id<"seatBookings">} key={id} />
    </main>
  )
}
