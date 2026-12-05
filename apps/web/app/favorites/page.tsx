"use client"

import { useUser } from "@clerk/nextjs"
import { Button } from "@workspace/ui/components/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { useQuery } from "convex/react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useMemo, useState } from "react"
import { VehicleCard } from "@/components/vehicle-card"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { formatVehicleTitle } from "@/lib/vehicle-year"

type SortOption = "newest" | "price-asc" | "price-desc" | "rating"

const sortOptions: Array<{ value: SortOption; label: string }> = [
  { value: "newest", label: "Newest" },
  { value: "price-asc", label: "Price: Low-High" },
  { value: "price-desc", label: "Price: High-Low" },
  { value: "rating", label: "Top Rated" },
]

export default function FavoritesPage() {
  const { isSignedIn, isLoaded: userLoaded } = useUser()
  const router = useRouter()
  const pathname = usePathname()
  const [sortBy, setSortBy] = useState<SortOption>("newest")

  // Fetch user's favorites from Convex
  const favoritesData = useQuery(api.favorites.getUserFavorites, isSignedIn ? {} : "skip")

  // Fetch vehicle stats for favorited vehicles
  const favoriteVehicleIds = useMemo(() => {
    if (!favoritesData) {
      return []
    }
    return favoritesData
      .map((fav) => fav?.vehicle?._id as Id<"vehicles"> | undefined)
      .filter((id: Id<"vehicles"> | undefined): id is Id<"vehicles"> => Boolean(id))
  }, [favoritesData])

  const favoriteVehicleStats = useQuery(
    api.reviews.getVehicleStatsBatch,
    favoriteVehicleIds.length > 0 ? { vehicleIds: favoriteVehicleIds } : "skip"
  )

  // Map favorites to the format expected by VehicleCard
  const favorites = useMemo(() => {
    if (!favoritesData?.length) {
      return []
    }
    return favoritesData
      .map((fav) => {
        const vehicle = fav?.vehicle
        if (!vehicle) {
          return null
        }
        const primaryImage = vehicle.images?.find((img) => img.isPrimary) || vehicle.images?.[0]
        const stats = favoriteVehicleStats?.[vehicle._id]
        return {
          id: vehicle._id,
          image: primaryImage?.imageUrl ?? "",
          imageKey: primaryImage?.r2Key ?? undefined,
          name: formatVehicleTitle(vehicle),
          year: vehicle.year,
          make: vehicle.make,
          model: vehicle.model,
          pricePerDay: vehicle.dailyRate,
          location: vehicle.track?.location || "",
          track: vehicle.track?.name || "",
          rating: stats?.averageRating || 0,
          reviews: stats?.totalReviews || 0,
          horsepower: vehicle.horsepower,
          transmission: vehicle.transmission || "",
          favoritedAt: fav?._creationTime ?? 0,
        }
      })
      .filter(Boolean) as Array<{
      id: string
      image: string
      imageKey?: string
      name: string
      year: number
      make: string
      model: string
      pricePerDay: number
      location: string
      track?: string
      rating: number
      reviews: number
      horsepower?: number
      transmission?: string
      favoritedAt?: number
    }>
  }, [favoritesData, favoriteVehicleStats])

  // Sort favorites client-side
  const sortedFavorites = useMemo(() => {
    const sorted = [...favorites]
    switch (sortBy) {
      case "newest":
        return sorted.sort((a, b) => (b.favoritedAt ?? 0) - (a.favoritedAt ?? 0))
      case "price-asc":
        return sorted.sort((a, b) => a.pricePerDay - b.pricePerDay)
      case "price-desc":
        return sorted.sort((a, b) => b.pricePerDay - a.pricePerDay)
      case "rating":
        return sorted.sort((a, b) => b.rating - a.rating)
      default:
        return sorted
    }
  }, [favorites, sortBy])

  // Stats calculations
  const stats = useMemo(() => {
    if (favorites.length === 0) {
      return null
    }
    const prices = favorites.map((v) => v.pricePerDay)
    const minPrice = Math.min(...prices)
    const maxPrice = Math.max(...prices)
    const avgRating = favorites.reduce((sum, v) => sum + v.rating, 0) / favorites.length
    return { minPrice, maxPrice, avgRating, count: favorites.length }
  }, [favorites])

  // Loading skeleton
  if (!userLoaded || (isSignedIn && favoritesData === undefined)) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="mb-6 font-bold text-2xl tracking-tight sm:text-3xl">Favorites</h1>
        <output className="sr-only">Loading saved vehicles...</output>
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="animate-pulse overflow-hidden rounded-xl border bg-card" key={i}>
              <div className="aspect-[16/10] bg-muted" />
              <div className="space-y-3 p-4">
                <div className="h-5 w-3/4 rounded bg-muted" />
                <div className="h-4 w-1/2 rounded bg-muted" />
                <div className="flex justify-between">
                  <div className="h-4 w-1/3 rounded bg-muted" />
                  <div className="h-4 w-1/4 rounded bg-muted" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Not signed in
  if (!isSignedIn) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="mb-6 font-bold text-2xl tracking-tight sm:text-3xl">Favorites</h1>
        <div className="rounded-xl border border-dashed px-5 py-10 text-center sm:py-14">
          <h2 className="mb-2 font-semibold text-xl">Sign in to view favorites</h2>
          <p className="mx-auto mb-6 max-w-sm text-muted-foreground text-sm leading-relaxed">
            Sign in to save vehicles and return to them later.
          </p>
          <Button
            className="min-h-11"
            onClick={() =>
              router.push(`/sign-in?redirect_url=${encodeURIComponent(pathname || "/")}`)
            }
          >
            Sign In
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b pb-6">
        <div>
          <h1 className="break-words font-bold text-2xl tracking-tight sm:text-3xl">Favorites</h1>
          <p className="mt-2 text-muted-foreground text-sm">
            {favorites.length} saved {favorites.length === 1 ? "vehicle" : "vehicles"}
          </p>
        </div>
        <Button asChild className="min-h-11" variant="outline">
          <Link href="/vehicles">Browse vehicles</Link>
        </Button>
      </header>

      {favorites.length === 0 ? (
        <div className="rounded-xl border border-dashed px-5 py-10 text-center sm:py-14">
          <h2 className="mb-2 font-semibold text-xl">No favorites yet</h2>
          <p className="mx-auto max-w-sm text-muted-foreground text-sm leading-relaxed">
            Use the heart on a vehicle to save it here for later.
          </p>
        </div>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            {stats && (
              <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-3 text-sm">
                <div className="min-w-0">
                  <dt className="text-muted-foreground text-xs">Daily price range</dt>
                  <dd className="mt-1 font-medium">
                    {formatRentalUsd(stats.minPrice)}
                    {stats.minPrice !== stats.maxPrice && ` – ${formatRentalUsd(stats.maxPrice)}`}
                  </dd>
                </div>
                {stats.avgRating > 0 && (
                  <div>
                    <dt className="text-muted-foreground text-xs">Average rating</dt>
                    <dd className="mt-1 font-medium">{stats.avgRating.toFixed(1)}</dd>
                  </div>
                )}
              </dl>
            )}
            <div className="w-full min-w-0 sm:w-auto">
              <label className="mb-2 block text-muted-foreground text-xs" htmlFor="favorites-sort">
                Sort by
              </label>
              <Select onValueChange={(value: SortOption) => setSortBy(value)} value={sortBy}>
                <SelectTrigger
                  aria-label="Sort saved vehicles"
                  className="h-11 w-full sm:w-48"
                  id="favorites-sort"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sortOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Vehicle Grid */}
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {sortedFavorites.map((vehicle) => (
              <VehicleCard
                appearance="rental"
                horsepower={vehicle.horsepower}
                id={vehicle.id}
                image={vehicle.image}
                imageKey={vehicle.imageKey}
                key={vehicle.id}
                location={vehicle.location}
                make={vehicle.make}
                model={vehicle.model}
                name={vehicle.name}
                pricePerDay={vehicle.pricePerDay}
                rating={vehicle.rating}
                reviews={vehicle.reviews}
                track={vehicle.track}
                transmission={vehicle.transmission}
                year={vehicle.year}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
