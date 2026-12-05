"use client"

import { MessageSquare } from "lucide-react"
import type { Id } from "@/lib/convex"
import type { MessageData } from "./message-bubble"
import { MessageBubble } from "./message-bubble"

interface MessageListProps {
  messages: MessageData[] | undefined
  currentUserId: string
  isPending: boolean
  pendingRecipientName?: string | null
  pendingVehicleLabel?: string | null
  editingMessage: string | null
  editMessageContent: string
  isEditingMessage: boolean
  onEditContentChange: (value: string) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onCopy: (content: string) => void
  onEdit: (messageId: string, content: string) => void
  onDelete: (messageId: string) => void
  onReply: (message: { _id: Id<"messages">; content: string }) => void
  canEditMessage: (message: { senderId: string; createdAt: number }) => boolean
}

function getDateLabel(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const messageDay = new Date(date.getFullYear(), date.getMonth(), date.getDate())

  if (messageDay.getTime() === today.getTime()) return "Today"
  if (messageDay.getTime() === yesterday.getTime()) return "Yesterday"
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" as const } : {}),
  })
}

function isSameDay(a: number, b: number): boolean {
  const da = new Date(a)
  const db = new Date(b)
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  )
}

export function MessageList({
  messages,
  currentUserId,
  isPending,
  pendingRecipientName,
  pendingVehicleLabel,
  editingMessage,
  editMessageContent,
  isEditingMessage,
  onEditContentChange,
  onSaveEdit,
  onCancelEdit,
  onCopy,
  onEdit,
  onDelete,
  onReply,
  canEditMessage,
}: MessageListProps) {
  if (isPending) {
    return (
      <div className="flex min-h-full items-center justify-center px-3 py-8">
        <div className="max-w-sm text-center">
          <MessageSquare aria-hidden="true" className="mx-auto mb-4 size-8 text-muted-foreground" />
          <h3 className="mb-2 font-semibold text-foreground text-lg">Start a conversation</h3>
          <p className="mb-4 break-words text-muted-foreground text-sm">
            Send your first message to {pendingRecipientName || "this user"} about the{" "}
            {pendingVehicleLabel || "vehicle"}.
          </p>
        </div>
      </div>
    )
  }

  if (messages === undefined) {
    return (
      <output className="block py-8 text-center text-muted-foreground text-sm">
        Loading messages...
      </output>
    )
  }

  if (messages.length > 0) {
    return (
      <div className="space-y-3">
        {messages.map((message: MessageData, index: number) => {
          const prevMessage = messages[index - 1]
          const showDateDivider =
            index === 0 || (prevMessage && !isSameDay(message.createdAt, prevMessage.createdAt))

          return (
            <div key={message._id}>
              {showDateDivider && (
                <div className="flex items-center gap-4 py-3">
                  <div className="h-px min-w-0 flex-1 bg-border" />
                  <span className="shrink-0 font-medium text-muted-foreground text-xs">
                    {getDateLabel(message.createdAt)}
                  </span>
                  <div className="h-px min-w-0 flex-1 bg-border" />
                </div>
              )}
              <MessageBubble
                canEdit={canEditMessage(message)}
                editContent={editMessageContent}
                isEditing={editingMessage === message._id}
                isOwn={message.senderId === currentUserId}
                isSavingEdit={isEditingMessage}
                message={message}
                onCancelEdit={onCancelEdit}
                onCopy={onCopy}
                onDelete={onDelete}
                onEdit={onEdit}
                onEditContentChange={onEditContentChange}
                onReply={onReply}
                onSaveEdit={onSaveEdit}
              />
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="flex min-h-full items-center justify-center px-3 py-8">
      <div className="max-w-sm text-center">
        <MessageSquare aria-hidden="true" className="mx-auto mb-4 size-8 text-muted-foreground" />
        <h3 className="mb-2 font-semibold text-foreground text-lg">No messages yet</h3>
        <p className="text-muted-foreground text-sm">
          Start the conversation by sending a message.
        </p>
      </div>
    </div>
  )
}
