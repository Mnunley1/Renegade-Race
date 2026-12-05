"use client"

import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { useQuery } from "convex/react"
import { ArrowRight, Car, CreditCard, Search, Zap } from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMemo, useState } from "react"
import { VehicleCard } from "@/components/vehicle-card"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { r2Url } from "@/lib/r2-url"
import { formatVehicleTitle } from "@/lib/vehicle-year"

const TRACKS = [
  "Laguna Seca",
  "Watkins Glen",
  "Road America",
  "Circuit of the Americas",
  "Sebring",
  "VIR",
  "Road Atlanta",
  "Sonoma Raceway",
  "Barber Motorsports",
  "Lime Rock Park",
]

const STEPS = [
  {
    icon: Search,
    title: "Search & Browse",
    body: "Find your perfect track car from our extensive collection of verified vehicles. Filter by location, price, and specifications.",
  },
  {
    icon: CreditCard,
    title: "Request to Book",
    body: "Send a booking request for the dates that fit your schedule. Once the host approves, your rental is confirmed with secure, protected payments.",
  },
  {
    icon: Car,
    title: "Hit the Track",
    body: "Pick up your vehicle and experience the ultimate track day with peace of mind. We provide full support throughout your rental.",
  },
]

export default function HomePage() {
  const heroVideoUrl = r2Url("site-media/renegade-hero-video.mp4")
  const promoVideoUrl = r2Url("site-media/Renegade_promo_video.mp4")
  const router = useRouter()
  // Track video load error for hero section
  const [heroVideoFailed, setHeroVideoFailed] = useState(false)
  // Track video load error for about section
  const [videoError, setVideoError] = useState(false)
  // Hero quick-search query
  const [searchQuery, setSearchQuery] = useState("")

  // Fetch vehicles from Convex
  const vehiclesData = useQuery(api.vehicles.getAllWithOptimizedImages, { limit: 6 })

  // Fetch vehicle stats for featured vehicles
  const featuredVehicleIds = useMemo(() => {
    if (!vehiclesData) return []
    return vehiclesData.slice(0, 6).map((v: any) => v._id as Id<"vehicles">)
  }, [vehiclesData])

  const featuredVehicleStats = useQuery(
    api.reviews.getVehicleStatsBatch,
    featuredVehicleIds.length > 0 ? { vehicleIds: featuredVehicleIds } : "skip"
  )

  const featuredVehicles = useMemo(() => {
    if (!vehiclesData) return []
    return vehiclesData.slice(0, 6).map((vehicle: any) => {
      const primaryImage = vehicle.images?.find((img: any) => img.isPrimary) || vehicle.images?.[0]
      const stats = featuredVehicleStats?.[vehicle._id]

      // Build location string from vehicle address (city, state) or fall back to track location
      const locationParts = []
      if (vehicle.address?.city) locationParts.push(vehicle.address.city)
      if (vehicle.address?.state) locationParts.push(vehicle.address.state)
      const location =
        locationParts.length > 0 ? locationParts.join(", ") : vehicle.track?.location || ""

      return {
        id: vehicle._id,
        image: "",
        imageKey: primaryImage?.r2Key ?? undefined,
        name: formatVehicleTitle(vehicle),
        year: vehicle.year,
        make: vehicle.make,
        model: vehicle.model,
        pricePerDay: vehicle.dailyRate,
        location,
        track: vehicle.track?.name || "",
        rating: stats?.averageRating || 0,
        reviews: stats?.totalReviews || 0,
        horsepower: vehicle.horsepower,
        transmission: vehicle.transmission,
        drivetrain: vehicle.drivetrain,
      }
    })
  }, [vehiclesData, featuredVehicleStats])

  const benefits = [
    "Host-approved booking requests",
    "Verified host vehicles",
    "Responsive email support",
  ]

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const q = searchQuery.trim()
    router.push(q ? `/vehicles?q=${encodeURIComponent(q)}` : "/vehicles")
  }

  return (
    <div className="pb-12 sm:pb-20">
      {/* Keep the search at the edge of the footage, with its own readable surface. */}
      <section aria-labelledby="home-hero-title">
        <div className="relative isolate overflow-hidden bg-zinc-950 text-white">
          {(heroVideoFailed || !heroVideoUrl) && (
            <Image
              alt="Racing on track"
              className="object-cover"
              fill
              priority
              sizes="100vw"
              src="/images/clement-delacre-JuEQI7nssh0-unsplash.jpg"
            />
          )}
          {!heroVideoFailed && heroVideoUrl && (
            <video
              autoPlay
              className="absolute inset-0 h-full w-full object-cover"
              loop
              muted
              onAbort={() => setHeroVideoFailed(true)}
              onError={() => setHeroVideoFailed(true)}
              playsInline
              poster="/images/hero-vid-thumbnail.png"
              src={heroVideoUrl}
            />
          )}
          <div className="absolute inset-0 bg-black/60" />
          <div className="container relative mx-auto flex min-h-[460px] items-center px-4 pt-14 pb-24 sm:min-h-[560px] sm:px-6 sm:pt-20 sm:pb-28 lg:min-h-[620px] lg:pt-24 lg:pb-32">
            <div className="w-full max-w-5xl">
              <p className="mb-6 font-semibold text-xs uppercase tracking-[0.2em] sm:mb-8">
                Track-Ready Rentals
              </p>
              <h1
                className="max-w-5xl font-bold text-5xl uppercase leading-none tracking-tight sm:text-7xl xl:text-8xl"
                id="home-hero-title"
              >
                Track cars.
                <span className="block">Real track days.</span>
              </h1>
              <p className="mt-6 max-w-xl text-base text-white/90 leading-relaxed sm:mt-8 sm:text-lg">
                Rent high-performance track cars from verified hosts. Book your dream car today and
                feel the adrenaline rush on the world's best tracks.
              </p>
            </div>
          </div>
        </div>
        <div className="container relative z-10 mx-auto -mt-10 px-4 sm:px-6">
          <form
            aria-label="Find a track car"
            className="flex min-w-0 flex-col gap-3 rounded-lg border bg-background p-4 text-foreground sm:flex-row sm:items-center sm:gap-6 sm:p-5"
            onSubmit={handleSearch}
          >
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <Search
                aria-hidden="true"
                className="hidden size-5 shrink-0 text-muted-foreground sm:block"
              />
              <div className="min-w-0 flex-1">
                <label
                  className="font-semibold text-xs uppercase tracking-wider"
                  htmlFor="home-vehicle-search"
                >
                  Search vehicles
                </label>
                <input
                  className="mt-1 h-11 w-full min-w-0 rounded-sm bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  id="home-vehicle-search"
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by make, model, or track…"
                  type="search"
                  value={searchQuery}
                />
              </div>
            </div>
            <Button className="min-h-12 shrink-0 sm:px-8" size="lg" type="submit">
              Find Cars
              <ArrowRight aria-hidden="true" className="ml-3 size-5" />
            </Button>
          </form>
          <ul className="grid gap-3 py-6 text-muted-foreground text-sm sm:grid-cols-3 sm:gap-6 sm:py-8">
            {benefits.map((benefit) => (
              <li className="border-primary border-l-2 pl-3" key={benefit}>
                {benefit}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Tracks" className="border-b bg-muted/40">
        <div className="container mx-auto flex flex-wrap gap-x-6 gap-y-2 px-4 py-5 text-muted-foreground text-xs sm:px-6">
          {TRACKS.map((track) => (
            <span key={track}>{track}</span>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section className="container mx-auto px-4 py-12 sm:px-6 sm:py-20">
        <div className="mb-8 sm:mb-12">
          <span className="font-semibold text-primary text-xs uppercase tracking-[0.15em]">
            Simple Process
          </span>
          <h2 className="mt-3 mb-4 text-balance font-bold text-2xl uppercase tracking-tight sm:text-3xl lg:text-4xl">
            How It Works
          </h2>
          <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
            Get on the track in three simple steps
          </p>
        </div>
        <div className="relative">
          <div className="grid gap-8 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <div key={step.title}>
                <Card className="h-full border bg-card shadow-none">
                  <CardContent className="p-5 sm:p-6">
                    <step.icon className="mb-5 size-6 text-primary" />
                    <span className="font-medium font-mono text-muted-foreground text-xs uppercase tracking-[0.25em]">
                      Step {String(i + 1).padStart(2, "0")}
                    </span>
                    <h3 className="mt-2 mb-3 font-semibold text-xl transition-colors group-hover:text-primary">
                      {step.title}
                    </h3>
                    <p className="text-muted-foreground leading-relaxed">{step.body}</p>
                  </CardContent>
                </Card>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Featured Vehicles - light garage */}
      <section className="border-y bg-muted/40 py-12 sm:py-20">
        <div className="container relative mx-auto px-4 sm:px-6">
          <div className="mb-8 sm:mb-12">
            <span className="font-semibold text-primary text-xs uppercase tracking-[0.15em]">
              The Garage
            </span>
            <h2 className="mt-3 mb-4 text-balance font-bold text-2xl uppercase tracking-tight sm:text-3xl lg:text-4xl">
              Premium Track Vehicles
            </h2>
            <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
              Hand-picked selection of top-rated track cars from verified hosts
            </p>
          </div>
          {vehiclesData ? (
            featuredVehicles.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-muted-foreground">No vehicles available yet</p>
              </div>
            ) : (
              <div className="grid auto-rows-fr gap-6 md:grid-cols-2 lg:grid-cols-3">
                {featuredVehicles.slice(0, 3).map((vehicle: any) => (
                  <div key={vehicle.id}>
                    <VehicleCard {...vehicle} />
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="py-16 text-center">
              <div className="mb-4 inline-block size-8 animate-spin rounded-full border-4 border-primary/30 border-t-primary" />
              <p className="text-muted-foreground">Loading featured vehicles...</p>
            </div>
          )}
          <div className="mt-8 text-center">
            <Link href="/vehicles">
              <Button className="group" size="lg">
                View All Vehicles
                <ArrowRight className="ml-2 size-4 transition-transform group-hover:translate-x-1" />
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* About Section */}
      <section className="container mx-auto px-4 py-12 sm:px-6 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-12">
          {/* Text Content */}
          <div className="space-y-6">
            <span className="font-semibold text-primary text-xs uppercase tracking-[0.15em]">
              Who We Are
            </span>
            <h2 className="text-balance font-bold text-2xl uppercase tracking-tight sm:text-3xl lg:text-4xl">
              Your Gateway to Track Day Excellence
            </h2>
            <div className="space-y-4 text-base text-muted-foreground leading-relaxed sm:text-lg">
              <p>
                Renegade Rentals connects passionate drivers with high-performance track cars from
                verified hosts. Whether you're a seasoned racer looking to experience a new vehicle
                or a track enthusiast wanting to push your limits, we make it easy to find and rent
                the perfect track car for your next event.
              </p>
              <p>
                Our platform ensures every vehicle meets strict quality and safety standards. Join
                our community of drivers and hosts who share a passion for motorsports and
                performance.
              </p>
            </div>
          </div>

          {/* Video Content */}
          <div>
            <div className="relative aspect-video overflow-hidden rounded-lg border bg-muted">
              {videoError || !promoVideoUrl ? (
                <Image
                  alt="Racing on track"
                  className="h-full w-full object-cover"
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  src="/images/clement-delacre-JuEQI7nssh0-unsplash.jpg"
                />
              ) : (
                <video
                  className="h-full w-full object-cover"
                  controls
                  loop
                  muted
                  onError={() => setVideoError(true)}
                  playsInline
                  src={promoVideoUrl}
                >
                  Your browser does not support the video tag.
                </video>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="container mx-auto px-4 sm:px-6">
        <div>
          <div className="relative overflow-hidden rounded-lg bg-zinc-950 px-5 py-10 text-center text-background sm:p-12">
            <div className="relative z-10 text-white">
              <div className="mb-5 flex items-center justify-center gap-3">
                <span className="h-px w-8 bg-primary" />
                <span className="font-semibold text-primary text-xs uppercase tracking-[0.15em]">
                  Start Your Engine
                </span>
                <span className="h-px w-8 bg-primary" />
              </div>
              <h2 className="mb-4 text-balance font-bold text-3xl uppercase leading-tight tracking-tight sm:text-4xl">
                Ready to <span className="text-primary">Race?</span>
              </h2>
              <p className="mx-auto mb-6 max-w-2xl text-base text-white/80 leading-relaxed sm:text-lg">
                Experience the thrill of track car rentals. Start your journey today.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
                <Link href="/vehicles">
                  <Button className="group w-full sm:w-auto" size="lg">
                    <Car className="mr-2 size-5" />
                    Browse Available Vehicles
                    <ArrowRight className="ml-2 size-4 transition-transform group-hover:translate-x-1" />
                  </Button>
                </Link>
                <Link href="/host/dashboard">
                  <Button
                    className="w-full border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white sm:w-auto"
                    size="lg"
                    variant="outline"
                  >
                    <Zap className="mr-2 size-5" />
                    Become a Host
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
