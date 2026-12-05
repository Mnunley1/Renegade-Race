"use client"

import { useUser } from "@clerk/nextjs"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { cn } from "@workspace/ui/lib/utils"
import { useMutation, useQuery } from "convex/react"
import type { LucideIcon } from "lucide-react"
import { ArrowUpRight, Car, Cog, Gauge, Heart, LogIn, MapPin, Star, UserPlus } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import type { ComponentProps } from "react"
import { useRef, useState } from "react"
import Image from "@/components/public-image"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import { r2Url } from "@/lib/r2-url"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { vehicleRequestState } from "@/lib/vehicle-request-state"
import { formatVehicleTitle } from "@/lib/vehicle-year"

interface VehicleCardProps extends ComponentProps<"div"> {
  id: string
  image: string
  imageKey?: string
  name: string
  year: number
  make: string
  model: string
  /** Daily rental rate in integer cents. */
  pricePerDay: number
  location?: string
  track?: string
  rating?: number
  reviews?: number
  horsepower?: number
  transmission?: string
  drivetrain?: string
  datesSelected?: boolean
  bookingCount?: number
  hostStripeReady?: boolean
  layout?: "grid" | "list"
  appearance?: "default" | "rental"
}

export function VehicleCard({
  id,
  image,
  imageKey,
  name: _name,
  year,
  make,
  model,
  pricePerDay,
  location,
  track,
  rating,
  reviews,
  horsepower,
  transmission,
  drivetrain,
  datesSelected: _datesSelected,
  bookingCount,
  hostStripeReady,
  layout = "grid",
  appearance = "default",
  className,
  ...props
}: VehicleCardProps) {
  const rental = appearance === "rental"
  const { isSignedIn, user } = useUser()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [showLoginDialog, setShowLoginDialog] = useState(false)
  const loginOpener = useRef<HTMLButtonElement | null>(null)

  const startDate = searchParams.get("startDate")
  const endDate = searchParams.get("endDate")

  const vehicleUrl =
    startDate && endDate
      ? `/vehicles/${id}?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`
      : `/vehicles/${id}`

  const isFavorite = useQuery(
    api.favorites.isVehicleFavorited,
    isSignedIn && id ? { vehicleId: id as Id<"vehicles"> } : "skip"
  )

  const toggleFavorite = useMutation(api.favorites.toggleFavorite)

  const handleFavoriteClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    loginOpener.current = e.currentTarget
    e.preventDefault()
    e.stopPropagation()

    if (!isSignedIn) {
      setShowLoginDialog(true)
      return
    }

    if (isFavorite === undefined) {
      return
    }

    if (!user?.id) {
      setShowLoginDialog(true)
      return
    }

    try {
      await toggleFavorite({ vehicleId: id as Id<"vehicles"> })
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      if (errorMessage.includes("Not authenticated") || errorMessage.includes("authentication")) {
        setShowLoginDialog(true)
      } else {
        handleErrorWithContext(error, {
          action: "update favorites",
          customMessages: {
            generic: "Failed to update favorites. Please try again.",
          },
        })
      }
    }
  }

  const handleLogin = () => {
    setShowLoginDialog(false)
    router.push(`/sign-in?redirect_url=${encodeURIComponent(window.location.pathname)}`)
  }

  const requestState = vehicleRequestState(hostStripeReady)

  const weekendPrice = Math.round(pricePerDay * 2.5)

  // Keep specification values identical in both card appearances.
  const specs: { icon: LucideIcon; label: string }[] = []
  if (horsepower && horsepower > 0) specs.push({ icon: Gauge, label: `${horsepower} HP` })
  if (transmission) specs.push({ icon: Cog, label: transmission })
  if (drivetrain) specs.push({ icon: Car, label: drivetrain })

  const favoriteButton = (
    <Button
      aria-label={`${isFavorite === true ? "Remove" : "Add"} ${formatVehicleTitle({ year, make, model })} ${isFavorite === true ? "from" : "to"} favorites`}
      aria-pressed={isFavorite === true}
      className="absolute top-3 right-3 z-40 size-11 rounded-full border bg-background text-foreground transition-colors hover:bg-muted"
      onClick={handleFavoriteClick}
      size="icon"
      variant="ghost"
    >
      <Heart
        className={cn(
          "size-5 transition-all",
          isFavorite === true ? "scale-110 fill-red-500 text-red-500" : "text-foreground"
        )}
      />
    </Button>
  )

  // Rental cards keep the favorite button outside the navigation link.
  const mediaInner = (
    <>
      {imageKey || image ? (
        <Image
          alt={formatVehicleTitle({ year, make, model })}
          className="object-cover"
          fallback={rental ? <span className="text-sm">Photo not available</span> : undefined}
          fill
          quality={80}
          sizes={
            rental
              ? "(max-width: 639px) 100vw, (max-width: 1535px) 50vw, 33vw"
              : "(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
          }
          src={r2Url(imageKey) ?? image}
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-muted">
          <Car
            aria-hidden="true"
            className={cn("text-muted-foreground/50", rental ? "size-12" : "size-16")}
          />
          {rental && <span className="text-muted-foreground text-sm">Photo not available</span>}
        </div>
      )}

      {rental && hostStripeReady !== undefined && (
        <Badge
          className="absolute bottom-3 left-3 max-w-[calc(100%-1.5rem)] whitespace-normal rounded-md border bg-background px-2.5 py-1 text-foreground"
          variant="outline"
        >
          {requestState.label}
        </Badge>
      )}
      {!rental && favoriteButton}
    </>
  )

  // Shared rating element
  const ratingEl =
    rating !== undefined && rating > 0 ? (
      <div className="flex shrink-0 items-center gap-1 pt-0.5">
        <Star className="size-4 fill-amber-400 text-amber-400" />
        <span className="font-medium text-sm">{rating.toFixed(1)}</span>
        {reviews !== undefined && reviews > 0 && (
          <span className="text-muted-foreground text-xs">({reviews})</span>
        )}
      </div>
    ) : null

  // Shared spec items
  const specItems = specs.map((spec, i) => (
    <div
      className={cn("flex min-w-0 items-center gap-1.5", i > 0 && "border-border border-l pl-3")}
      key={spec.label}
    >
      {!rental && <spec.icon aria-hidden="true" className="size-4 shrink-0 text-primary/70" />}
      <span className="break-words font-medium text-foreground text-xs">{spec.label}</span>
    </div>
  ))

  const listingBadges = rental ? (
    <div className="space-y-1 text-muted-foreground text-sm">
      {track && <p className="break-words text-foreground">{track}</p>}
      {bookingCount !== undefined && bookingCount > 0 && <p>Booked {bookingCount}x</p>}
    </div>
  ) : (
    <div className="flex flex-wrap gap-2">
      {track && (
        <Badge className="max-w-full whitespace-normal" variant="secondary">
          {track}
        </Badge>
      )}
      {hostStripeReady !== undefined && (
        <Badge className="max-w-full whitespace-normal" variant="outline">
          {requestState.label}
        </Badge>
      )}
      {bookingCount !== undefined && bookingCount > 0 && (
        <Badge variant="secondary">Booked {bookingCount}x</Badge>
      )}
    </div>
  )

  const cardBody = (
    <Card
      className={cn(
        "group relative flex h-full min-w-0 cursor-pointer flex-col gap-0 overflow-hidden border bg-card p-0 shadow-none transition-colors hover:border-primary/50",
        rental && "rounded-xl",
        layout === "list" && "sm:flex-row",
        className
      )}
      {...props}
    >
      <div
        className={cn(
          "relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-muted",
          rental && "aspect-[16/10]",
          layout === "list" && "sm:aspect-auto sm:w-56 lg:w-64"
        )}
      >
        {mediaInner}
      </div>
      <CardContent
        className={cn("flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5", rental && "gap-3")}
      >
        <div>
          <div
            className={cn(
              "flex items-start justify-between gap-3",
              rental && layout === "list" && "sm:pr-12"
            )}
          >
            <h3
              className={cn(
                "min-w-0 text-balance break-words font-semibold text-base leading-snug tracking-tight group-hover:text-primary sm:text-lg",
                rental && "text-lg sm:text-xl"
              )}
            >
              {formatVehicleTitle({ year, make, model })}
            </h3>
            {ratingEl}
          </div>
          {location && (
            <div className="mt-2 flex min-w-0 items-start gap-1.5 text-muted-foreground">
              <MapPin className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words text-sm">{location}</span>
            </div>
          )}
        </div>
        {listingBadges}
        {specs.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{specItems}</div>
        )}
        <div
          className={cn(
            "mt-auto flex flex-wrap items-end justify-between gap-3 border-t pt-4",
            rental && "-mx-4 -mb-4 bg-muted/30 px-4 pb-4 sm:-mx-5 sm:-mb-5 sm:px-5 sm:pb-5"
          )}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-1">
              <span className={cn("font-semibold text-xl tracking-tight", rental && "text-2xl")}>
                {formatRentalUsd(pricePerDay)}
              </span>
              <span className="text-muted-foreground text-sm">/day</span>
            </div>
            <p className="mt-1 text-muted-foreground text-xs">
              Est. weekend {formatRentalUsd(weekendPrice)}
            </p>
          </div>
          <span className="flex items-center gap-1.5 font-medium text-primary text-sm">
            View details
            {rental && <ArrowUpRight aria-hidden="true" className="size-4" />}
          </span>
        </div>
      </CardContent>
    </Card>
  )

  return (
    <>
      <div className={cn("relative min-w-0", layout === "grid" && "h-full")}>
        <Link
          aria-label={`View ${formatVehicleTitle({ year, make, model })}`}
          className="absolute inset-0 z-30 rounded-xl focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
          href={vehicleUrl}
        />
        {cardBody}
        {rental && favoriteButton}
      </div>

      {/* Login Dialog - Outside Link to fix nesting bug */}
      <Dialog onOpenChange={setShowLoginDialog} open={showLoginDialog}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-border bg-background p-0 sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            loginOpener.current?.focus()
          }}
        >
          <Card className="border-0 shadow-none">
            <CardContent className="p-8">
              <div className="mb-6 text-center">
                <div className="mb-4 flex items-center justify-center gap-2">
                  <Car className="size-8 text-primary" />
                  <span className="font-bold text-2xl text-foreground">Renegade Rentals</span>
                </div>
                <DialogTitle className="mb-2 font-bold text-2xl text-foreground">
                  Sign In Required
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  Please sign in to save your favorite vehicles and access them anytime.
                </DialogDescription>
              </div>

              <div className="space-y-3">
                <Button className="w-full" onClick={handleLogin} size="lg">
                  <LogIn className="mr-2 size-4" />
                  Sign In
                </Button>

                <Button
                  className="w-full border-border hover:bg-muted"
                  onClick={() => {
                    setShowLoginDialog(false)
                    router.push("/sign-up")
                  }}
                  size="lg"
                  variant="outline"
                >
                  <UserPlus className="mr-2 size-4" />
                  Create Account
                </Button>
              </div>

              <div className="mt-6 text-center">
                <p className="text-muted-foreground text-sm">
                  Join a community of racing enthusiasts
                </p>
              </div>
            </CardContent>
          </Card>
        </DialogContent>
      </Dialog>
    </>
  )
}
