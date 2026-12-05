"use client"

import { Avatar, AvatarFallback, AvatarImage } from "@workspace/ui/components/avatar"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs"
import { cn } from "@workspace/ui/lib/utils"
import { useQuery } from "convex/react"
import { ArrowLeft, Car, Check, ChevronRight, Loader2, Star, Users } from "lucide-react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useMemo, useState } from "react"
import { VehicleCard } from "@/components/vehicle-card"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { r2Url } from "@/lib/r2-url"
import { formatVehicleTitle } from "@/lib/vehicle-year"

// Time constants
const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24
const DAYS_PER_MONTH = 30
const DAYS_PER_YEAR = 365
const MS_PER_DAY = MS_PER_SECOND * SECONDS_PER_MINUTE * MINUTES_PER_HOUR * HOURS_PER_DAY

// Rating thresholds
const RATING_ONE = 1
const RATING_TWO = 2
const RATING_THREE = 3
const RATING_FOUR = 4
const RATING_FIVE = 5
const STAR_RATINGS = [RATING_ONE, RATING_TWO, RATING_THREE, RATING_FOUR, RATING_FIVE] as const
const ALL_STAR_HOST_MIN_RATING = 4.5
const ALL_STAR_HOST_MIN_TRIPS = 10
const SUPER_HOST_MIN_RATING = 4.8
const SUPER_HOST_MIN_TRIPS = 25
const PERCENTAGE_MULTIPLIER = 100

// Helper function to format date
function formatDate(dateString: string | number) {
  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString("en-US", { month: "short", year: "numeric" })
}

// Helper function to format relative time
function formatRelativeTime(timestamp: number) {
  const now = Date.now()
  const diff = now - timestamp
  const days = Math.floor(diff / MS_PER_DAY)
  const months = Math.floor(days / DAYS_PER_MONTH)
  const years = Math.floor(days / DAYS_PER_YEAR)

  if (years > 0) {
    return `${years} year${years > 1 ? "s" : ""} ago`
  }
  if (months > 0) {
    return `${months} month${months > 1 ? "s" : ""} ago`
  }
  if (days > 0) {
    return `${days} day${days > 1 ? "s" : ""} ago`
  }
  return "Recently"
}

// Star rating component
function StarRating({ rating, size = "sm" }: { rating: number; size?: "sm" | "md" | "lg" }) {
  const sizeClasses = {
    sm: "size-3.5",
    md: "size-4",
    lg: "size-5",
  }

  return (
    <div
      aria-label={`${rating.toFixed(1)} out of 5 stars`}
      className="flex shrink-0 items-center gap-0.5"
      role="img"
    >
      {STAR_RATINGS.map((star) => (
        <Star
          aria-hidden="true"
          className={cn(
            sizeClasses[size],
            star <= Math.round(rating) ? "fill-amber-400 text-amber-400" : "fill-muted text-muted"
          )}
          key={star}
        />
      ))}
    </div>
  )
}

// Rating bar component for breakdown
function RatingBar({ rating, count, total }: { rating: number; count: number; total: number }) {
  const percentage = total > 0 ? (count / total) * PERCENTAGE_MULTIPLIER : 0

  return (
    <div className="flex items-center gap-3">
      <span className="w-3 text-muted-foreground text-sm">{rating}</span>
      <Star className="size-3.5 fill-amber-400 text-amber-400" />
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-amber-400 transition-all duration-500"
          style={{ width: `${percentage}%` }}
        />
      </div>
      <span className="w-8 text-right text-muted-foreground text-sm">{count}</span>
    </div>
  )
}

// Types for components
type UserData = {
  _id?: Id<"users">
  name?: string
  profileImage?: string
  profileImageR2Key?: string
  location?: string
  bio?: string
  memberSince?: string
  totalRentals?: number
  rating?: number
  experience?: string
  interests?: string[]
  externalId?: string
  isEmailVerified?: boolean
  isPhoneVerified?: boolean
}

type ReviewStats = {
  averageRating: number
  totalReviews: number
  ratingBreakdown?: Record<number, number>
}

type VehicleData = {
  id: string
  image: string
  imageKey?: string
  name: string
  year: number
  make: string
  model: string
  pricePerDay: number
  location: string
  track: string
  rating: number
  reviews: number
  horsepower?: number
  transmission: string
  drivetrain?: string
}

// Public identity and activity stay compact so listings lead on narrow screens.
function ProfileHero({
  user,
  userRating,
  totalReviews,
  totalRentals,
  vehicleCount,
  memberSinceDate,
  isSuperHost,
  isAllStarHost,
}: {
  user: UserData
  userRating: number
  totalReviews: number
  totalRentals: number
  vehicleCount: number
  memberSinceDate: string | null
  isSuperHost: boolean
  isAllStarHost: boolean
}) {
  return (
    <header className="border-b pb-6 sm:pb-8">
      <Link
        className="mb-5 inline-flex min-h-11 items-center gap-2 text-muted-foreground text-sm hover:text-foreground"
        href="/vehicles"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to rentals
      </Link>
      <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="flex min-w-0 items-start gap-4 sm:items-center sm:gap-6">
          <Avatar className="size-20 shrink-0 sm:size-24">
            <AvatarImage
              alt={user.name || "User"}
              src={r2Url(user.profileImageR2Key) ?? user.profileImage}
            />
            <AvatarFallback className="bg-primary/10 font-semibold text-2xl text-primary sm:text-3xl">
              {user.name?.[0]?.toUpperCase() || "U"}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <h1 className="break-words font-bold text-2xl leading-tight tracking-tight sm:text-3xl lg:text-4xl">
              {user.name || "User"}
            </h1>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-sm">
              {user.location && <span className="min-w-0 break-words">{user.location}</span>}
              {memberSinceDate && <span>Joined {memberSinceDate}</span>}
            </div>
            {(isSuperHost || isAllStarHost || user.isEmailVerified || user.isPhoneVerified) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(isSuperHost || isAllStarHost) && (
                  <Badge variant="outline">{isSuperHost ? "Super Host" : "All-Star Host"}</Badge>
                )}
                {user.isEmailVerified && (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                    <Check aria-hidden="true" className="size-3.5" />
                    Email provided
                  </span>
                )}
                {user.isPhoneVerified && (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                    <Check aria-hidden="true" className="size-3.5" />
                    Phone provided
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-3 sm:gap-6 md:min-w-80">
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Vehicles</dt>
            <dd className="mt-1 font-semibold text-xl sm:text-2xl">{vehicleCount}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Reviews</dt>
            <dd className="mt-1 font-semibold text-xl sm:text-2xl">
              {totalReviews > 0 ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    <Star aria-hidden="true" className="size-4 fill-primary text-primary" />
                    {userRating.toFixed(1)}
                  </span>
                  <span className="ml-1.5 font-normal text-muted-foreground text-sm">
                    ({totalReviews})
                  </span>
                </>
              ) : (
                "0"
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs sm:text-sm">Completed rentals</dt>
            <dd className="mt-1 font-semibold text-xl sm:text-2xl">{totalRentals}</dd>
          </div>
        </dl>
      </div>
    </header>
  )
}

function ProfileSidebar({
  user,
  firstName,
  userRating,
  totalReviews,
  totalRentals,
  reviewStats,
  isSuperHost,
  isAllStarHost,
}: {
  user: UserData
  firstName: string
  userRating: number
  totalReviews: number
  totalRentals: number
  reviewStats: ReviewStats | null | undefined
  isSuperHost: boolean
  isAllStarHost: boolean
}) {
  const hasAbout = Boolean(user.bio || user.experience || user.interests?.length)
  return (
    <aside aria-label="Profile details" className="min-w-0 space-y-8 lg:col-start-1 lg:row-start-1">
      {hasAbout && (
        <section aria-labelledby="profile-about-heading" className="space-y-4 border-b pb-8">
          <h2 className="break-words font-semibold text-xl" id="profile-about-heading">
            About {firstName}
          </h2>
          {user.bio && (
            <p className="whitespace-pre-line break-words text-muted-foreground text-sm leading-relaxed">
              {user.bio}
            </p>
          )}
          {user.experience && (
            <dl className="text-sm">
              <dt className="text-muted-foreground">Experience level</dt>
              <dd className="mt-1 break-words font-medium">{user.experience}</dd>
            </dl>
          )}
          {user.interests && user.interests.length > 0 && (
            <div>
              <h3 className="mb-3 font-medium text-sm">Interests</h3>
              <div className="flex flex-wrap gap-2">
                {user.interests.map((interest) => (
                  <Badge
                    className="max-w-full whitespace-normal break-words"
                    key={interest}
                    variant="secondary"
                  >
                    {interest}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
      {totalReviews > 0 && reviewStats && (
        <section aria-labelledby="rating-breakdown-heading" className="space-y-4 border-b pb-8">
          <h2 className="font-semibold text-xl" id="rating-breakdown-heading">
            Rating breakdown
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-3xl">{userRating.toFixed(1)}</span>
            <div>
              <StarRating rating={userRating} size="md" />
              <p className="mt-1 text-muted-foreground text-xs">{totalReviews} reviews</p>
            </div>
          </div>
          <div className="space-y-2">
            {[...STAR_RATINGS].reverse().map((rating) => (
              <RatingBar
                count={reviewStats.ratingBreakdown?.[rating] || 0}
                key={rating}
                rating={rating}
                total={totalReviews}
              />
            ))}
          </div>
        </section>
      )}
      {(isAllStarHost || isSuperHost) && (
        <section aria-labelledby="host-highlights-heading" className="space-y-4">
          <h2 className="font-semibold text-xl" id="host-highlights-heading">
            Host highlights
          </h2>
          {isSuperHost && (
            <div>
              <h3 className="font-medium text-sm">Super Host</h3>
              <p className="mt-1 text-muted-foreground text-sm">
                One of our highest-rated and most experienced hosts with 25+ rentals
              </p>
            </div>
          )}
          <div>
            <h3 className="font-medium text-sm">Experienced Host</h3>
            <p className="mt-1 text-muted-foreground text-sm">
              {totalRentals}+ successful rentals completed
            </p>
          </div>
        </section>
      )}
    </aside>
  )
}

// Review card component
type ReviewData = {
  _id: string
  rating: number
  title?: string
  review: string
  createdAt: number
  vehicleId: string
  reviewer?: { name?: string; profileImage?: string; profileImageR2Key?: string }
  vehicle?: { year: number; make: string; model: string }
  response?: { text: string }
}

function ReviewCard({ review, firstName }: { review: ReviewData; firstName: string }) {
  return (
    <Card>
      <CardContent className="p-6">
        <div className="flex items-start gap-4">
          <Avatar className="size-10 shrink-0 sm:size-12">
            <AvatarImage
              alt={review.reviewer?.name || "Reviewer"}
              src={r2Url(review.reviewer?.profileImageR2Key) ?? review.reviewer?.profileImage}
            />
            <AvatarFallback>{review.reviewer?.name?.[0]?.toUpperCase() || "R"}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="break-words font-semibold">{review.reviewer?.name || "Guest"}</p>
                <p className="text-muted-foreground text-sm">
                  {formatRelativeTime(review.createdAt)}
                </p>
              </div>
              <StarRating rating={review.rating} size="sm" />
            </div>
            {review.title && <h4 className="mb-2 break-words font-medium">{review.title}</h4>}
            <p className="whitespace-pre-line break-words text-muted-foreground leading-relaxed">
              {review.review}
            </p>
            {review.vehicle && (
              <Link
                className="mt-3 flex min-w-0 flex-wrap items-center gap-2 break-words text-primary text-sm hover:underline"
                href={`/vehicles/${review.vehicleId}`}
              >
                <Car className="size-4" />
                {formatVehicleTitle(review.vehicle)}
                <ChevronRight className="size-4" />
              </Link>
            )}
            {review.response && (
              <div className="mt-4 rounded-lg bg-muted/50 p-4">
                <p className="mb-2 font-medium text-sm">Response from {firstName}</p>
                <p className="whitespace-pre-line break-words text-muted-foreground text-sm">
                  {review.response.text}
                </p>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// Main page component
export default function UserProfilePage() {
  const params = useParams()
  const router = useRouter()
  const convexUserId = params.id as Id<"users"> // Convex document ID from URL
  const [activeTab, setActiveTab] = useState("vehicles")

  // Fetch user by Convex document ID
  const user = useQuery(api.users.getById, convexUserId ? { userId: convexUserId } : "skip")

  // Use externalId (Clerk ID) for fetching related data (vehicles, reviews)
  const externalId = user?.externalId

  // Fetch vehicles and review stats using the externalId
  const vehicles = useQuery(api.vehicles.getByOwner, externalId ? { ownerId: externalId } : "skip")
  const reviewStats = useQuery(
    api.reviews.getUserStats,
    externalId ? { userId: externalId } : "skip"
  )
  const reviews = useQuery(
    api.reviews.getByUser,
    externalId ? { userId: externalId, role: "reviewed" } : "skip"
  )

  // Fetch vehicle stats for user's vehicles
  const userVehicleIds = useMemo(() => {
    if (!vehicles) {
      return []
    }
    return vehicles.map((v) => v._id as Id<"vehicles">)
  }, [vehicles])

  const userVehicleStats = useQuery(
    api.reviews.getVehicleStatsBatch,
    userVehicleIds.length > 0 ? { vehicleIds: userVehicleIds } : "skip"
  )

  // Map vehicles to the format expected by VehicleCard
  const mappedVehicles: VehicleData[] = useMemo(() => {
    if (!vehicles) {
      return []
    }
    return vehicles.map((vehicle) => {
      const primaryImage = vehicle.images?.find((img) => img.isPrimary) || vehicle.images?.[0]
      const stats = userVehicleStats?.[vehicle._id]
      return {
        id: vehicle._id,
        image: "",
        imageKey: primaryImage?.r2Key,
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
        drivetrain: vehicle.drivetrain || "",
      }
    })
  }, [vehicles, userVehicleStats])

  // Get rating from review stats or user rating
  const userRating = reviewStats?.averageRating || user?.rating || 0
  const totalReviews = reviewStats?.totalReviews || 0
  const totalRentals = user?.totalRentals || 0
  const memberSinceDate = user?.memberSince ? formatDate(user.memberSince) : null

  // Determine badges
  const isAllStarHost =
    userRating >= ALL_STAR_HOST_MIN_RATING && totalRentals >= ALL_STAR_HOST_MIN_TRIPS
  const isSuperHost = userRating >= SUPER_HOST_MIN_RATING && totalRentals >= SUPER_HOST_MIN_TRIPS

  // Show loading state
  if (user === undefined || (user !== null && externalId && vehicles === undefined)) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-center">
            <Loader2 className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
            <p className="text-muted-foreground">Loading profile...</p>
          </div>
        </div>
      </div>
    )
  }

  // Show not found state
  if (user === null) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] flex-col items-center justify-center">
          <div className="mb-6 flex size-20 items-center justify-center rounded-full bg-muted">
            <Users className="size-10 text-muted-foreground" />
          </div>
          <h1 className="mb-2 break-words font-bold text-2xl">User Not Found</h1>
          <p className="mb-6 text-center text-muted-foreground">
            The user you're looking for doesn't exist or may have been removed.
          </p>
          <Button onClick={() => router.push("/vehicles")} variant="default">
            Browse Vehicles
          </Button>
        </div>
      </div>
    )
  }

  const firstName = user.name?.split(" ")[0] || "User"
  const hasProfileDetails = Boolean(
    user.bio ||
      user.experience ||
      user.interests?.length ||
      (totalReviews > 0 && reviewStats) ||
      isAllStarHost ||
      isSuperHost
  )

  return (
    <div className="container mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <ProfileHero
        isAllStarHost={isAllStarHost}
        isSuperHost={isSuperHost}
        memberSinceDate={memberSinceDate}
        totalRentals={totalRentals}
        totalReviews={totalReviews}
        user={user}
        userRating={userRating}
        vehicleCount={mappedVehicles.length}
      />

      {/* Main Content */}
      <div className="py-6 sm:py-8">
        <div
          className={cn(
            "grid min-w-0 gap-8 xl:gap-12",
            hasProfileDetails &&
              "lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)]"
          )}
        >
          {/* Main Content Area */}
          <div className={cn("min-w-0", hasProfileDetails && "lg:col-start-2 lg:row-start-1")}>
            <Tabs defaultValue="vehicles" onValueChange={setActiveTab} value={activeTab}>
              <TabsList
                aria-label="Profile content"
                className="mb-6 grid h-auto w-full grid-cols-2 rounded-none border-b bg-transparent p-0"
              >
                <TabsTrigger
                  className="min-h-12 gap-2 rounded-none border-transparent border-b-2 px-2 py-3 text-sm data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  value="vehicles"
                >
                  <Car className="size-4" />
                  Vehicles ({mappedVehicles.length})
                </TabsTrigger>
                <TabsTrigger
                  className="min-h-12 gap-2 rounded-none border-transparent border-b-2 px-2 py-3 text-sm data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  value="reviews"
                >
                  <Star className="size-4" />
                  Reviews ({totalReviews})
                </TabsTrigger>
              </TabsList>

              {/* Vehicles Tab */}
              <TabsContent className="mt-0" value="vehicles">
                {mappedVehicles.length > 0 ? (
                  <div className="grid min-w-0 gap-6 md:grid-cols-2">
                    {mappedVehicles.map((vehicle) => (
                      <VehicleCard appearance="rental" key={vehicle.id} {...vehicle} />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-5 py-10 text-center">
                    <h3 className="mb-2 font-semibold text-lg">No Vehicles Listed</h3>
                    <p className="text-muted-foreground">
                      {firstName} hasn't listed any vehicles yet.
                    </p>
                  </div>
                )}
              </TabsContent>

              {/* Reviews Tab */}
              <TabsContent className="mt-0" value="reviews">
                {reviews === undefined && externalId ? (
                  <output className="block py-10 text-muted-foreground text-sm">
                    Loading reviews...
                  </output>
                ) : reviews && reviews.length > 0 ? (
                  <div className="space-y-4">
                    {reviews.map((review) => (
                      <ReviewCard
                        firstName={firstName}
                        key={review._id}
                        review={review as ReviewData}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-5 py-10 text-center">
                    <h3 className="mb-2 font-semibold text-lg">No Reviews Yet</h3>
                    <p className="text-muted-foreground">
                      {firstName} hasn't received any reviews yet. Be the first to rent and leave a
                      review!
                    </p>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
          {hasProfileDetails && (
            <ProfileSidebar
              firstName={firstName}
              isAllStarHost={isAllStarHost}
              isSuperHost={isSuperHost}
              reviewStats={reviewStats}
              totalRentals={totalRentals}
              totalReviews={totalReviews}
              user={user}
              userRating={userRating}
            />
          )}
        </div>
      </div>
    </div>
  )
}
