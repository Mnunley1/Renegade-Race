"use client"
import { useParams } from "next/navigation"
import { SeatDetail } from "@/components/grid/seat-announcements"
import type { Id } from "@/lib/convex"
export default function SeatAnnouncementPage() {
  const params = useParams<{ id: string }>()
  return (
    <main className="container mx-auto min-w-0 px-4 py-8 sm:px-6">
      <SeatDetail id={params.id as Id<"seatAnnouncements">} key={params.id} />
    </main>
  )
}
