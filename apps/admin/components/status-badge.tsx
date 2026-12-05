import { Badge } from "@workspace/ui/components/badge"

const statusConfig: Record<
  string,
  { variant: "default" | "secondary" | "destructive" | "outline"; className?: string }
> = {
  pending: {
    variant: "outline",
    className: "border-yellow-500 text-yellow-700 dark:text-yellow-400",
  },
  confirmed: { variant: "default", className: "bg-blue-600" },
  completed: { variant: "default", className: "bg-emerald-600" },
  cancelled: { variant: "destructive" },
  declined: { variant: "destructive" },
  open: { variant: "outline", className: "border-red-500 text-red-700 dark:text-red-400" },
  resolved: { variant: "default", className: "bg-emerald-600" },
  closed: { variant: "secondary" },
  approved: { variant: "default", className: "bg-emerald-600" },
  rejected: { variant: "destructive" },
  denied: { variant: "destructive" },
  succeeded: { variant: "default", className: "bg-emerald-600" },
  failed: { variant: "destructive" },
  processing: { variant: "outline", className: "border-blue-500 text-blue-700 dark:text-blue-400" },
  refunded: { variant: "secondary" },
  partially_refunded: {
    variant: "outline",
    className: "border-orange-500 text-orange-700 dark:text-orange-400",
  },
  enabled: { variant: "default", className: "bg-emerald-600" },
  restricted: {
    variant: "outline",
    className: "border-orange-500 text-orange-700 dark:text-orange-400",
  },
  disabled: { variant: "destructive" },
  active: { variant: "default", className: "bg-emerald-600" },
  inactive: { variant: "secondary" },
  banned: { variant: "destructive" },
  published: { variant: "default", className: "bg-emerald-600" },
  hidden: { variant: "secondary" },
  moderated: { variant: "default", className: "bg-blue-600" },
  unmoderated: {
    variant: "outline",
    className: "border-yellow-500 text-yellow-700 dark:text-yellow-400",
  },
  sending: { variant: "outline", className: "border-blue-500 text-blue-700 dark:text-blue-400" },
  archived: { variant: "secondary" },
  pending_review: {
    variant: "outline",
    className: "border-yellow-500 text-yellow-700 dark:text-yellow-400",
  },
  payment_pending: {
    variant: "outline",
    className: "border-orange-500 text-orange-700 dark:text-orange-400",
  },
  paid: { variant: "default", className: "bg-emerald-600" },
  suspended: { variant: "destructive" },
}

interface StatusBadgeProps {
  status?: string | null
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  // Missing optional payment state must never imply paid or unpaid.
  const displayStatus = status || "Unknown"
  const config = statusConfig[displayStatus] ?? { variant: "secondary" as const }
  return (
    <Badge
      className={`shrink-0 whitespace-nowrap ${config.className ?? ""} ${className ?? ""}`}
      variant={config.variant}
    >
      {displayStatus.replace(/_/g, " ")}
    </Badge>
  )
}
