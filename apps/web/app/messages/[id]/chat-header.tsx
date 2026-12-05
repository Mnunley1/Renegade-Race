"use client"

import { Button } from "@workspace/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import { cn } from "@workspace/ui/lib/utils"
import { Archive, ArrowLeft, Calendar, Car, MoreVertical, Trash2 } from "lucide-react"
import Link from "next/link"
import Image from "@/components/public-image"
import { UserAvatar } from "@/components/user-avatar"
import { r2Url } from "@/lib/r2-url"
import { formatBookingDateRange, getReservationStatusMeta } from "@/lib/reservation-status"
import { formatVehicleTitle } from "@/lib/vehicle-year"

interface VehicleInfo {
  year?: number
  make?: string
  model?: string
}

interface ParticipantInfo {
  name?: string | null
  profileImage?: string | null
  profileImageR2Key?: string | null
}

interface CoachProfileInfo {
  _id: string
}

interface ReservationInfo {
  status: string
  startDate: string
  endDate: string
}

interface ChatHeaderProps {
  participant: ParticipantInfo | null | undefined
  vehicle: VehicleInfo | null | undefined
  vehicleImageKey?: string | null
  vehicleHref?: string | null
  bookingHref?: string | null
  reservation?: ReservationInfo | null
  seatAnnouncementId?: string | null
  coachProfile?: CoachProfileInfo | null
  isPending: boolean
  onArchive: () => void
  onDelete: () => void
}

export function ChatHeader({
  participant,
  vehicle,
  vehicleImageKey,
  vehicleHref,
  bookingHref,
  reservation,
  coachProfile,
  seatAnnouncementId,
  isPending,
  onArchive,
  onDelete,
}: ChatHeaderProps) {
  const name = participant?.name || "Unknown User"
  const avatarUrl = r2Url(participant?.profileImageR2Key) ?? participant?.profileImage
  const statusMeta = getReservationStatusMeta(reservation?.status)
  const dateRange = formatBookingDateRange(reservation?.startDate, reservation?.endDate)

  const subtitle = (() => {
    if (seatAnnouncementId) {
      return (
        <Link
          className="underline-offset-2 hover:underline"
          href={`/motorsports/seats/${seatAnnouncementId}`}
        >
          Open seat inquiry · view announcement
        </Link>
      )
    }
    if (coachProfile) {
      return (
        <Link className="underline-offset-2 hover:underline" href={`/coaches/${coachProfile._id}`}>
          Coaching session · view coach profile
        </Link>
      )
    }
    if (vehicle) {
      if (!(vehicle.make && vehicle.model)) return "Vehicle details"
      return formatVehicleTitle({ year: vehicle.year, make: vehicle.make, model: vehicle.model })
    }
    return "Conversation"
  })()

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Button asChild className="size-11 shrink-0" size="icon" variant="ghost">
            <Link aria-label="Back to messages" href="/messages">
              <ArrowLeft aria-hidden="true" className="size-4" />
            </Link>
          </Button>
          {/* Lead with the vehicle photo when present; person avatar as a badge */}
          {vehicleImageKey ? (
            <div className="relative flex-shrink-0">
              <Image
                alt={typeof subtitle === "string" ? subtitle : name}
                className="size-10 rounded-lg object-cover sm:size-12"
                height={48}
                src={r2Url(vehicleImageKey)}
                width={48}
              />
              <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-card">
                <UserAvatar
                  className="h-6 w-6 text-xs"
                  imageUrl={avatarUrl}
                  name={name}
                  size="sm"
                />
              </span>
            </div>
          ) : (
            <UserAvatar imageUrl={avatarUrl} name={name} size="md" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="line-clamp-2 break-words font-semibold text-base text-foreground sm:text-lg">
                {name}
              </h1>
            </div>
            <p className="mt-0.5 line-clamp-2 break-words text-muted-foreground text-xs sm:text-sm">
              {subtitle}
            </p>
          </div>
        </div>
        {!isPending && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="Conversation options"
                className="size-11 shrink-0"
                size="icon"
                variant="ghost"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onArchive}>
                <Archive className="mr-2 h-4 w-4" />
                Archive Conversation
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onClick={onDelete}>
                <Trash2 className="mr-2 h-4 w-4" />
                Delete Conversation
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Quick actions to the listing and booking */}
      {(vehicleHref || bookingHref || dateRange || statusMeta) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
          {statusMeta && (
            <span className={cn("rounded-md px-2 py-1 font-medium text-xs", statusMeta.className)}>
              {statusMeta.label}
            </span>
          )}
          {dateRange && <p className="break-words text-muted-foreground text-xs">{dateRange}</p>}
          {vehicleHref && (
            <Button asChild className="min-h-11" size="sm" variant="outline">
              <Link href={vehicleHref}>
                <Car className="mr-1.5 h-3.5 w-3.5" />
                View listing
              </Link>
            </Button>
          )}
          {bookingHref && (
            <Button asChild className="min-h-11" size="sm" variant="outline">
              <Link href={bookingHref}>
                <Calendar className="mr-1.5 h-3.5 w-3.5" />
                View booking
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
