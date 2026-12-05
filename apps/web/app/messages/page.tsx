"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { cn } from "@workspace/ui/lib/utils"
import { useMutation, useQuery } from "convex/react"
import { MessageSquare, Search } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import Image from "@/components/public-image"
import { UserAvatar } from "@/components/user-avatar"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import { formatTime } from "@/lib/format-time"
import { r2Url } from "@/lib/r2-url"
import { getReservationStatusMeta } from "@/lib/reservation-status"
import { formatVehicleTitle } from "@/lib/vehicle-year"

type FilterTab = "all" | "unread" | "archived"

function MessagesPageContent({ user }: { user: { id: string } }) {
  const isCurrentAccount = useAccountActivity()
  const [searchQuery, setSearchQuery] = useState("")
  const [filterTab, setFilterTab] = useState<FilterTab>("all")
  const searchParams = useSearchParams()
  const router = useRouter()

  // Bulk operations states
  const [selectedConversations, setSelectedConversations] = useState<string[]>([])
  const [isBulkMode, setIsBulkMode] = useState(false)
  const [isPerformingBulkAction, setIsPerformingBulkAction] = useState(false)

  // Handle query parameters - redirect to chat page if needed
  useEffect(() => {
    const conversationId = searchParams.get("conversationId")
    const vehicleId = searchParams.get("vehicleId")
    const renterId = searchParams.get("renterId")
    const ownerId = searchParams.get("ownerId")

    if (conversationId) {
      // If there's a conversationId, navigate to the chat page
      router.replace(`/messages/${conversationId}`)
    } else if (vehicleId && renterId && ownerId) {
      // If there are pending conversation parameters, navigate to chat page
      router.replace(`/messages?vehicleId=${vehicleId}&renterId=${renterId}&ownerId=${ownerId}`)
    }
  }, [searchParams, router])

  // Fetch user's conversations
  const renterConversations = useQuery(
    api.conversations.getByUser,
    user?.id ? { userId: user.id, role: "renter" as const } : "skip"
  )

  const ownerConversations = useQuery(
    api.conversations.getByUser,
    user?.id ? { userId: user.id, role: "owner" as const } : "skip"
  )

  // Combine conversations
  const conversations = [...(renterConversations || []), ...(ownerConversations || [])].sort(
    (a, b) => b.lastMessageAt - a.lastMessageAt
  )

  // Filter conversations based on filter tab
  const tabFilteredConversations = conversations.filter((conversation) => {
    const unreadCount =
      user?.id === conversation.renterId
        ? conversation.unreadCountRenter
        : conversation.unreadCountOwner

    if (filterTab === "unread") return unreadCount > 0
    if (filterTab === "archived") return conversation.isActive === false
    // "all" = active non-deleted
    return conversation.isActive !== false
  })

  // Filter conversations based on search query
  const filteredConversations = tabFilteredConversations.filter((conversation) => {
    if (!searchQuery.trim()) return true

    const otherUser = user?.id === conversation.renterId ? conversation.owner : conversation.renter

    const searchLower = searchQuery.trim().toLowerCase()
    return (
      otherUser?.name?.toLowerCase().includes(searchLower) ||
      conversation.vehicle?.make?.toLowerCase().includes(searchLower) ||
      conversation.vehicle?.model?.toLowerCase().includes(searchLower) ||
      conversation.lastMessageText?.toLowerCase().includes(searchLower) ||
      conversation.team?.name?.toLowerCase().includes(searchLower)
    )
  })

  // Selection is scoped to the rows currently visible, including live query updates.
  const visibleSelection = selectedConversations.filter((id) =>
    filteredConversations.some((conversation) => conversation._id === id)
  )
  const allVisibleSelected =
    filteredConversations.length > 0 && visibleSelection.length === filteredConversations.length

  // Mutations
  const bulkConversationActions = useMutation(api.conversations.bulkHostConversationActions)

  // Bulk operations handlers
  const handleBulkSelect = (conversationId: string) => {
    setSelectedConversations((prev) =>
      prev.includes(conversationId)
        ? prev.filter((id) => id !== conversationId)
        : [...prev, conversationId]
    )
  }

  const handleSelectAll = () => {
    setSelectedConversations(allVisibleSelected ? [] : filteredConversations.map((c) => c._id))
  }

  const handleBulkAction = async (action: "archive" | "delete" | "mark_read") => {
    if (!isCurrentAccount() || visibleSelection.length === 0) return
    setIsPerformingBulkAction(true)
    try {
      await bulkConversationActions({
        hostId: user?.id || "",
        conversationIds: visibleSelection.map((id) => id as Id<"conversations">),
        action,
      })
      if (!isCurrentAccount()) return
      setSelectedConversations([])
      setIsBulkMode(false)
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, {
        action: `${action} conversations`,
        customMessages: {
          generic: `Failed to ${action.replace("_", " ")} conversations. Please try again.`,
        },
      })
    } finally {
      if (isCurrentAccount()) setIsPerformingBulkAction(false)
    }
  }

  const isLoading = renterConversations === undefined || ownerConversations === undefined

  const filterTabs: { label: string; value: FilterTab }[] = [
    { label: "All", value: "all" },
    { label: "Unread", value: "unread" },
    { label: "Archived", value: "archived" },
  ]

  const emptyStates = {
    all: {
      heading: "No conversations yet",
      description: "Contact a host from a listing, or connect with drivers and teams.",
    },
    unread: {
      heading: "You're all caught up",
      description: "New unread messages will appear here.",
    },
    archived: {
      heading: "No archived conversations",
      description: "Conversations you archive will appear here.",
    },
  }
  const emptyState = searchQuery.trim()
    ? { heading: "No conversations found", description: "Try another name, vehicle or message." }
    : emptyStates[filterTab]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="mx-auto flex min-h-0 w-full min-w-0 max-w-5xl flex-1 flex-col px-4 py-4 sm:px-6 sm:py-6">
        <header className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <h1 className="break-words font-bold text-2xl tracking-tight sm:text-3xl">Messages</h1>
          <div className="flex flex-wrap items-center gap-2">
            {isBulkMode ? (
              <>
                <Button
                  className="min-h-11"
                  disabled={isPerformingBulkAction}
                  onClick={() => {
                    setIsBulkMode(false)
                    setSelectedConversations([])
                  }}
                  size="sm"
                  variant="outline"
                >
                  Cancel
                </Button>
                <Button
                  className="min-h-11"
                  disabled={isPerformingBulkAction || filteredConversations.length === 0}
                  onClick={handleSelectAll}
                  size="sm"
                  variant="outline"
                >
                  {allVisibleSelected ? "Deselect all" : "Select all"}
                </Button>
              </>
            ) : (
              <Button
                className="min-h-11"
                disabled={isLoading || filteredConversations.length === 0}
                onClick={() => setIsBulkMode(true)}
                size="sm"
                variant="outline"
              >
                Select
              </Button>
            )}
          </div>
        </header>

        <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden rounded-xl py-0 shadow-none">
          <CardHeader className="shrink-0 gap-0 border-b p-4 pb-0 sm:px-5 sm:pt-5">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Search conversations"
                className="min-h-11 pl-10"
                disabled={isPerformingBulkAction}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setSelectedConversations([])
                }}
                placeholder="Search conversations..."
                type="search"
                value={searchQuery}
              />
            </div>
            <fieldset className="mt-2 flex gap-5">
              <legend className="sr-only">Conversation filters</legend>
              {filterTabs.map((tab) => (
                <button
                  aria-pressed={filterTab === tab.value}
                  className={cn(
                    "min-h-12 border-transparent border-b-2 px-1 font-medium text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    filterTab === tab.value
                      ? "border-primary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  disabled={isPerformingBulkAction}
                  key={tab.value}
                  onClick={() => {
                    setFilterTab(tab.value)
                    setSelectedConversations([])
                  }}
                  type="button"
                >
                  {tab.label}
                </button>
              ))}
            </fieldset>
            {isBulkMode && visibleSelection.length > 0 && (
              <div className="-mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-muted/40 px-4 py-3 sm:-mx-5 sm:px-5">
                <span aria-live="polite" className="text-muted-foreground text-sm">
                  {visibleSelection.length} selected
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    className="min-h-11"
                    disabled={isPerformingBulkAction}
                    onClick={() => handleBulkAction("mark_read")}
                    size="sm"
                    variant="outline"
                  >
                    Mark read
                  </Button>
                  <Button
                    className="min-h-11"
                    disabled={isPerformingBulkAction}
                    onClick={() => handleBulkAction("archive")}
                    size="sm"
                    variant="outline"
                  >
                    Archive
                  </Button>
                  <Button
                    className="min-h-11"
                    disabled={isPerformingBulkAction}
                    onClick={() => handleBulkAction("delete")}
                    size="sm"
                    variant="destructive"
                  >
                    Delete
                  </Button>
                </div>
              </div>
            )}
          </CardHeader>
          <CardContent className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-0">
            {isLoading ? (
              // Loading state
              <div aria-label="Loading conversations" className="space-y-3 p-4" role="status">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div
                    className="flex animate-pulse items-center space-x-3 rounded-lg bg-muted p-3"
                    key={index}
                  >
                    <div className="h-12 w-12 rounded-full bg-muted-foreground/20" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-3/4 rounded bg-muted-foreground/20" />
                      <div className="h-3 w-1/2 rounded bg-muted-foreground/20" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="flex min-h-56 items-center justify-center px-5 py-10">
                <div className="max-w-sm text-center">
                  <MessageSquare
                    aria-hidden="true"
                    className="mx-auto mb-4 size-8 text-muted-foreground"
                  />
                  <h2 className="mb-2 font-semibold text-lg">{emptyState.heading}</h2>
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {emptyState.description}
                  </p>
                  {!searchQuery.trim() && filterTab === "all" && (
                    <Button
                      className="mt-5 min-h-11"
                      onClick={() => router.push("/vehicles")}
                      variant="outline"
                    >
                      Browse Vehicles
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              // Conversations list
              <div className="divide-y">
                {filteredConversations.map((conversation) => {
                  // Determine the other user (if current user is renter, show owner; if owner, show renter)
                  const otherUser =
                    user?.id === conversation.renterId ? conversation.owner : conversation.renter

                  const unreadCount =
                    user?.id === conversation.renterId
                      ? conversation.unreadCountRenter
                      : conversation.unreadCountOwner

                  const avatarUrl = r2Url(otherUser?.profileImageR2Key) ?? otherUser?.profileImage
                  const statusMeta = getReservationStatusMeta(conversation.reservation?.status)
                  const contextLabel = conversation.seatAnnouncementId
                    ? `Open seat inquiry${conversation.team?.name ? ` · ${conversation.team.name}` : ""}`
                    : conversation.vehicle
                      ? formatVehicleTitle(conversation.vehicle)
                      : conversation.coachProfile
                        ? "Coaching"
                        : conversation.team
                          ? `Team: ${conversation.team.name}`
                          : conversation.driverProfile
                            ? "Driver conversation"
                            : "Conversation"

                  const conversationContent = (
                    <div className="flex min-w-0 items-start gap-3 sm:gap-4">
                      {/* Lead with the vehicle photo when present; person avatar as a badge */}
                      {conversation.vehicleImageKey ? (
                        <div className="relative flex-shrink-0">
                          <Image
                            alt={contextLabel}
                            className="size-12 rounded-lg object-cover sm:size-14"
                            height={56}
                            src={r2Url(conversation.vehicleImageKey)}
                            width={56}
                          />
                          <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-card">
                            <UserAvatar
                              className="size-6 bg-primary/10 text-primary text-xs"
                              imageUrl={avatarUrl}
                              name={otherUser?.name || "Unknown"}
                              size="sm"
                            />
                          </span>
                        </div>
                      ) : (
                        <UserAvatar
                          className="size-12 bg-primary/10 text-primary sm:size-14"
                          imageUrl={avatarUrl}
                          name={otherUser?.name || "Unknown"}
                          size="md"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex min-w-0 items-start justify-between gap-2">
                          <h2
                            className={cn(
                              "min-w-0 truncate text-base leading-snug",
                              unreadCount > 0
                                ? "font-bold text-foreground"
                                : "font-semibold text-foreground"
                            )}
                          >
                            {otherUser?.name || "Unknown User"}
                          </h2>
                          <div className="flex shrink-0 items-center gap-2 pt-0.5">
                            <span
                              className={cn(
                                "text-xs",
                                unreadCount > 0
                                  ? "font-medium text-foreground"
                                  : "text-muted-foreground"
                              )}
                            >
                              {formatTime(conversation.lastMessageAt)}
                            </span>
                            {unreadCount > 0 && (
                              <Badge
                                aria-label={`${unreadCount} unread messages`}
                                className="flex min-h-5 min-w-5 items-center justify-center bg-primary px-1.5 text-primary-foreground text-xs"
                              >
                                {unreadCount}
                              </Badge>
                            )}
                          </div>
                        </div>
                        <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="truncate text-muted-foreground text-xs">{contextLabel}</p>
                          {statusMeta && (
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 py-0.5 font-medium text-xs leading-snug",
                                statusMeta.className
                              )}
                            >
                              {statusMeta.label}
                            </span>
                          )}
                        </div>
                        <p
                          className={cn(
                            "line-clamp-2 break-words text-sm leading-relaxed",
                            unreadCount > 0
                              ? "font-semibold text-foreground"
                              : "text-muted-foreground"
                          )}
                        >
                          {conversation.lastMessageText || "No messages yet"}
                        </p>
                      </div>
                    </div>
                  )

                  return (
                    <div key={conversation._id}>
                      {isBulkMode ? (
                        <div
                          className={cn(
                            "flex w-full min-w-0 items-center gap-1 border-transparent border-l-2 px-3 py-4 text-left transition-colors hover:bg-muted/50 sm:gap-2 sm:px-4 sm:py-5",
                            unreadCount > 0 && "border-primary border-l-2 bg-primary/5"
                          )}
                        >
                          <label className="flex size-11 shrink-0 items-center justify-center">
                            <input
                              aria-label={`Select conversation with ${otherUser?.name || "Unknown User"}`}
                              checked={visibleSelection.includes(conversation._id)}
                              className="size-4 rounded border-border accent-primary"
                              disabled={isPerformingBulkAction}
                              onChange={() => handleBulkSelect(conversation._id)}
                              type="checkbox"
                            />
                          </label>
                          <div className="min-w-0 flex-1">{conversationContent}</div>
                        </div>
                      ) : (
                        <Link
                          className={cn(
                            "block w-full min-w-0 border-transparent border-l-2 px-4 py-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted/70 sm:px-5 sm:py-5",
                            unreadCount > 0 && "border-primary border-l-2 bg-primary/5"
                          )}
                          href={`/messages/${conversation._id}`}
                        >
                          {conversationContent}
                        </Link>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export default function MessagesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-0 flex-1 items-center justify-center p-4">
          <output className="text-muted-foreground text-sm">Loading conversations...</output>
        </div>
      }
    >
      <AccountAuthBoundary
        className="min-h-0 flex-1 overflow-y-auto p-4"
        loadingLabel="Loading conversations..."
      >
        {(user) => <MessagesPageContent user={user} />}
      </AccountAuthBoundary>
    </Suspense>
  )
}
