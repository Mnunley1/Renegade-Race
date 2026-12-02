"use client"

import { ArrowUpRight, CalendarDays, CarFront, GraduationCap } from "lucide-react"
import Link from "next/link"
import PublicImage from "@/components/public-image"
import { formatDateForDisplay } from "@/lib/date-utils"
import { r2Url } from "@/lib/r2-url"

export type PaddockAttachment = {
  type: "vehicle" | "coach" | "event" | "seat"
  id: string
  title: string
  href: string
  subtitle?: string
  imageR2Key?: string
  imageUrl?: string
  date?: string
}
export const attachmentLabels = {
  vehicle: "Vehicle",
  coach: "Coach",
  event: "Track event",
  seat: "Open seat",
}
const attachmentIcons = {
  vehicle: CarFront,
  coach: GraduationCap,
  event: CalendarDays,
  seat: CarFront,
}

export function PaddockAttachmentCard({
  attachment,
  compact = false,
}: {
  attachment: PaddockAttachment
  compact?: boolean
}) {
  const image = r2Url(attachment.imageR2Key) ?? attachment.imageUrl
  const Icon = attachmentIcons[attachment.type]
  return (
    <Link
      className={`group flex min-w-0 items-center gap-3 rounded-xl border bg-background transition-colors hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-ring ${compact ? "p-3" : "p-3 sm:p-4"}`}
      href={attachment.href}
    >
      <div
        className={`relative shrink-0 overflow-hidden rounded-lg bg-muted ${compact ? "size-12" : "size-16 sm:size-20"}`}
      >
        {image ? (
          <PublicImage
            alt=""
            className="object-cover"
            fill
            sizes={compact ? "48px" : "80px"}
            src={image}
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-muted-foreground text-xs">{attachmentLabels[attachment.type]}</p>
        <p className="break-words font-semibold text-sm leading-snug">{attachment.title}</p>
        {attachment.date && (
          <p className="text-muted-foreground text-xs">{formatDateForDisplay(attachment.date)}</p>
        )}
        {attachment.subtitle && (
          <p className="break-words text-muted-foreground text-xs leading-relaxed">
            {attachment.subtitle}
          </p>
        )}
      </div>
      <ArrowUpRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
      />
    </Link>
  )
}
