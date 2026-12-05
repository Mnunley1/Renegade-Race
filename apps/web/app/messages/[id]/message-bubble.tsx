"use client"

import { Button } from "@workspace/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import { cn } from "@workspace/ui/lib/utils"
import { Copy, Edit, MoreHorizontal, Reply, Trash2 } from "lucide-react"
import { useEffect, useRef } from "react"
import type { Id } from "@/lib/convex"
import { formatTime } from "@/lib/format-time"

interface RepliedToMessage {
  sender?: { name?: string } | null
  content: string
}
export interface MessageData {
  _id: Id<"messages">
  senderId: string
  content: string
  createdAt: number
  repliedToMessage?: RepliedToMessage | null
}
interface MessageBubbleProps {
  message: MessageData
  isOwn: boolean
  isEditing: boolean
  editContent: string
  isSavingEdit: boolean
  canEdit: boolean
  onCopy: (content: string) => void
  onEdit: (messageId: string, content: string) => void
  onDelete: (messageId: string) => void
  onReply: (message: { _id: Id<"messages">; content: string }) => void
  onEditContentChange: (value: string) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
}

export function MessageBubble({
  message,
  isOwn,
  isEditing,
  editContent,
  isSavingEdit,
  canEdit,
  onCopy,
  onEdit,
  onDelete,
  onReply,
  onEditContentChange,
  onSaveEdit,
  onCancelEdit,
}: MessageBubbleProps) {
  const editInput = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (isEditing) editInput.current?.focus()
  }, [isEditing])
  return (
    <div className={cn("group flex min-w-0 items-start gap-1.5", isOwn && "flex-row-reverse")}>
      <div className="min-w-0 max-w-[calc(100%-3.25rem)] break-words sm:max-w-lg">
        {isEditing ? (
          <div className="rounded-xl border bg-background p-3 text-foreground">
            <textarea
              aria-label="Edit message"
              className="mb-3 min-h-24 w-full resize-y rounded-md border bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
              maxLength={2100}
              onChange={(event) => onEditContentChange(event.target.value)}
              ref={editInput}
              value={editContent}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                disabled={isSavingEdit || !editContent.trim() || editContent.length > 2000}
                onClick={onSaveEdit}
                size="sm"
              >
                {isSavingEdit ? "Saving..." : "Save"}
              </Button>
              <Button
                className="min-h-11"
                disabled={isSavingEdit}
                onClick={onCancelEdit}
                size="sm"
                variant="outline"
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              className={cn(
                "rounded-2xl px-4 py-3",
                isOwn
                  ? "rounded-br-sm bg-primary text-primary-foreground"
                  : "rounded-bl-sm border bg-background text-foreground"
              )}
            >
              {message.repliedToMessage && (
                <div
                  className={cn(
                    "mb-2 border-l-2 pl-2 text-xs",
                    isOwn
                      ? "border-primary-foreground/40 text-primary-foreground/80"
                      : "border-muted-foreground/40 text-muted-foreground"
                  )}
                >
                  <p className="truncate font-medium">
                    {message.repliedToMessage.sender?.name || "Unknown"}
                  </p>
                  <p className="line-clamp-2 whitespace-pre-wrap break-words">
                    {message.repliedToMessage.content}
                  </p>
                </div>
              )}
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]">
                {message.content}
              </p>
            </div>
            <p className={cn("mt-1 px-1 text-muted-foreground text-xs", isOwn && "text-right")}>
              {formatTime(message.createdAt)}
            </p>
          </>
        )}
      </div>
      {!isEditing && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="Message actions"
              className="size-11 shrink-0 text-muted-foreground data-[state=open]:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
              size="icon"
              variant="ghost"
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={isOwn ? "end" : "start"}>
            {isOwn ? (
              <>
                <DropdownMenuItem onClick={() => onCopy(message.content)}>
                  <Copy aria-hidden="true" className="mr-2 size-4" />
                  Copy message
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem onClick={() => onEdit(message._id, message.content)}>
                    <Edit aria-hidden="true" className="mr-2 size-4" />
                    Edit message
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => onDelete(message._id)}
                >
                  <Trash2 aria-hidden="true" className="mr-2 size-4" />
                  Delete message
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem onClick={() => onReply(message)}>
                <Reply aria-hidden="true" className="mr-2 size-4" />
                Reply to message
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
