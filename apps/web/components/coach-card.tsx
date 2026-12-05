import { Badge } from "@workspace/ui/components/badge"
import { Card, CardContent } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import { ArrowUpRight, Check, Star } from "lucide-react"
import Link from "next/link"
import type { ComponentProps } from "react"
import Image from "@/components/public-image"
import { formatRentalUsd } from "@/lib/rental-checkout"

type RacingType = "real-world" | "sim-racing" | "both"

interface CoachCardProps extends ComponentProps<"div"> {
  id: string
  name: string
  avatarUrl?: string
  location: string
  headline?: string
  bio: string
  specialties: string[]
  yearsExperience?: number
  hourlyRate?: number
  halfDayRate?: number
  fullDayRate?: number
  rating?: number
  reviewCount?: number
  verificationStatus?: "pending" | "verified" | "rejected"
  racingType?: RacingType
}

const MAX_BIO_PREVIEW_LENGTH = 90
const NAME_PARTS = /\s+/
const RACING_TYPE_LABELS: Record<RacingType, string> = {
  "real-world": "Real-World",
  "sim-racing": "Sim Racing",
  both: "Real + Sim",
}

function startingRate(props: Pick<CoachCardProps, "hourlyRate" | "halfDayRate" | "fullDayRate">) {
  if (props.hourlyRate !== undefined) return { cents: props.hourlyRate, unit: "/ hour" }
  if (props.halfDayRate !== undefined) return { cents: props.halfDayRate, unit: "/ half-day" }
  if (props.fullDayRate !== undefined) return { cents: props.fullDayRate, unit: "/ full-day" }
  return null
}

export function CoachCard({
  id,
  name,
  avatarUrl,
  location,
  headline,
  bio,
  specialties,
  yearsExperience,
  hourlyRate,
  halfDayRate,
  fullDayRate,
  rating,
  reviewCount,
  verificationStatus,
  racingType,
  className,
  ...props
}: CoachCardProps) {
  const displayText =
    headline ||
    (bio
      ? `${bio.substring(0, MAX_BIO_PREVIEW_LENGTH)}${bio.length > MAX_BIO_PREVIEW_LENGTH ? "..." : ""}`
      : "")
  const rate = startingRate({ hourlyRate, halfDayRate, fullDayRate })
  const isVerified = verificationStatus === "verified"
  const hasReviews = reviewCount !== undefined && reviewCount > 0
  const racingLabel = racingType ? RACING_TYPE_LABELS[racingType] : null
  const initials =
    name
      .trim()
      .split(NAME_PARTS)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "C"
  const avatarFallback = <span className="font-semibold text-2xl text-primary">{initials}</span>

  return (
    <Link
      className="group flex h-full min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-4"
      href={`/coaches/${id}`}
    >
      <Card
        className={cn(
          "flex h-full w-full min-w-0 flex-col gap-0 overflow-hidden rounded-xl border bg-card py-0 shadow-none transition-colors group-hover:border-primary/50",
          className
        )}
        {...props}
      >
        <CardContent className="flex min-w-0 flex-1 flex-col p-5 sm:p-6">
          {(racingLabel || isVerified) && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {racingLabel && (
                <span className="font-medium text-muted-foreground">{racingLabel}</span>
              )}
              {isVerified && (
                <span className="inline-flex items-center gap-1 text-primary">
                  <Check aria-hidden="true" className="size-3.5" />
                  Verified coach
                </span>
              )}
            </div>
          )}

          <div className="flex min-w-0 items-start gap-4">
            <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary/10">
              {avatarUrl?.trim() ? (
                <Image
                  alt={name}
                  className="object-cover"
                  fallback={avatarFallback}
                  fill
                  sizes="64px"
                  src={avatarUrl}
                />
              ) : (
                avatarFallback
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="break-words font-semibold text-xl leading-snug tracking-tight group-hover:text-primary">
                {name}
              </h3>
              {location && (
                <p className="mt-1 break-words text-muted-foreground text-sm">{location}</p>
              )}
              {hasReviews ? (
                <p className="mt-2 flex flex-wrap items-center gap-1 text-sm">
                  <Star aria-hidden="true" className="size-3.5 fill-primary text-primary" />
                  <span className="font-medium">{(rating ?? 0).toFixed(1)}</span>
                  <span className="text-muted-foreground">
                    ({reviewCount} {reviewCount === 1 ? "review" : "reviews"})
                  </span>
                </p>
              ) : (
                <p className="mt-2 text-muted-foreground text-xs">No reviews yet</p>
              )}
            </div>
          </div>

          <div className="pb-5">
            {displayText && (
              <p
                className={cn(
                  "mt-5 break-words leading-relaxed",
                  headline
                    ? "font-medium text-base text-foreground"
                    : "line-clamp-2 text-muted-foreground text-sm"
                )}
              >
                {displayText}
              </p>
            )}
            {yearsExperience !== undefined && (
              <p className="mt-3 text-muted-foreground text-sm">
                {yearsExperience}+ years of experience
              </p>
            )}
            {specialties.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {specialties.slice(0, 2).map((specialty) => (
                  <Badge
                    className="max-w-full whitespace-normal break-words rounded-md font-normal text-xs"
                    key={specialty}
                    variant="secondary"
                  >
                    {specialty}
                  </Badge>
                ))}
                {specialties.length > 2 && (
                  <span className="self-center text-muted-foreground text-xs">
                    +{specialties.length - 2} more
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="-mx-5 mt-auto -mb-5 flex flex-wrap items-end justify-between gap-3 border-t bg-muted/30 px-5 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
            {rate ? (
              <div className="min-w-0">
                <p className="mb-1 text-muted-foreground text-xs">From</p>
                <p className="flex flex-wrap items-baseline gap-1">
                  <span className="font-semibold text-2xl tracking-tight">
                    {formatRentalUsd(rate.cents)}
                  </span>
                  <span className="text-muted-foreground text-xs">{rate.unit}</span>
                </p>
              </div>
            ) : (
              <span className="text-muted-foreground text-sm">Contact for rates</span>
            )}
            <span className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary text-sm">
              View profile
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}
