"use client"
import { useParams } from "next/navigation"
import { PaidSeatOfferDetail } from "@/components/grid/paid-seat-offers"
import type { Id } from "@/lib/convex"
export default function SeatOfferPage() {
  const params = useParams<{ id: string }>()
  return (
    <main className="container mx-auto min-w-0 px-4 py-8 sm:px-6">
      <PaidSeatOfferDetail id={params.id as Id<"paidSeatOffers">} key={params.id} />
    </main>
  )
}
