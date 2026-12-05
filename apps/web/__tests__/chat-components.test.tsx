import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatHeader } from "@/app/messages/[id]/chat-header"
import { MessageBubble } from "@/app/messages/[id]/message-bubble"
import { MessageInput } from "@/app/messages/[id]/message-input"
import { MessageList } from "@/app/messages/[id]/message-list"
import type { Id } from "@/lib/convex"

const templates = vi.hoisted(() => ({
  customTemplates: [] as { label: string; content: string }[],
  platformTemplates: [] as { label: string; content: string }[],
}))
vi.mock("convex/react", () => ({ useQuery: () => templates }))
const callbacks = () => ({
  onCopy: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onReply: vi.fn(),
  onEditContentChange: vi.fn(),
  onSaveEdit: vi.fn(),
  onCancelEdit: vi.fn(),
})
const message = {
  _id: "message" as Id<"messages">,
  senderId: "sender",
  content: "First line\nSecond line",
  createdAt: new Date(2024, 0, 3, 12).getTime(),
}
const bubble = () => ({
  message,
  isOwn: true,
  isEditing: false,
  editContent: message.content,
  isSavingEdit: false,
  canEdit: true,
  ...callbacks(),
})
const composer = () => ({
  value: "",
  onChange: vi.fn(),
  onSend: vi.fn(),
  replyingTo: undefined,
  onCancelReply: vi.fn(),
  userId: "sender",
})
beforeEach(() => {
  templates.customTemplates = []
  templates.platformTemplates = []
})
afterEach(cleanup)

it("keeps own copy/edit/delete actions in a keyboard accessible menu", async () => {
  const user = userEvent.setup()
  const props = bubble()
  render(<MessageBubble {...props} />)
  const trigger = screen.getByRole("button", { name: "Message actions" })
  await user.click(trigger)
  expect(screen.getByRole("menuitem", { name: "Copy message" })).toBeVisible()
  expect(screen.getByRole("menuitem", { name: "Delete message" })).toBeVisible()
  expect(screen.queryByRole("menuitem", { name: "Reply to message" })).toBeNull()
  await user.click(screen.getByRole("menuitem", { name: "Edit message" }))
  expect(props.onEdit).toHaveBeenCalledWith("message", message.content)
  expect(props.onDelete).not.toHaveBeenCalled()
  await user.click(trigger)
  await user.keyboard("{Escape}")
  expect(trigger).toHaveFocus()
})

it("hides time-expired edit actions while preserving copy and delete", async () => {
  const user = userEvent.setup()
  const props = { ...bubble(), canEdit: false }
  render(<MessageBubble {...props} />)
  await user.click(screen.getByRole("button", { name: "Message actions" }))
  expect(screen.queryByRole("menuitem", { name: "Edit message" })).toBeNull()
  await user.click(screen.getByRole("menuitem", { name: "Copy message" }))
  expect(props.onCopy).toHaveBeenCalledWith(message.content)
  await user.click(screen.getByRole("button", { name: "Message actions" }))
  await user.click(screen.getByRole("menuitem", { name: "Delete message" }))
  expect(props.onDelete).toHaveBeenCalledWith("message")
})

it("only exposes reply for received messages and retains quoted content", async () => {
  const user = userEvent.setup()
  const props = {
    ...bubble(),
    isOwn: false,
    message: {
      ...message,
      repliedToMessage: { sender: { name: "Renter" }, content: "Original question" },
    },
  }
  render(<MessageBubble {...props} />)
  expect(screen.getByText("Original question")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Message actions" }))
  expect(screen.queryByRole("menuitem", { name: "Edit message" })).toBeNull()
  expect(screen.queryByRole("menuitem", { name: "Delete message" })).toBeNull()
  await user.click(screen.getByRole("menuitem", { name: "Reply to message" }))
  expect(props.onReply).toHaveBeenCalledWith(props.message)
})

it("preserves multiline edits and guards blank or over-limit edits", () => {
  const props = { ...bubble(), isEditing: true }
  const view = render(<MessageBubble {...props} />)
  expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue(message.content)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Changed\nmessage" } })
  expect(props.onEditContentChange).toHaveBeenCalledWith("Changed\nmessage")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  expect(props.onSaveEdit).toHaveBeenCalledTimes(1)
  view.rerender(<MessageBubble {...props} editContent=" " />)
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  view.rerender(<MessageBubble {...props} editContent={"x".repeat(2001)} />)
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(props.onCancelEdit).toHaveBeenCalledTimes(1)
})

it("sends on Enter but preserves Shift+Enter and composition input", () => {
  const props = { ...composer(), value: "Hello" }
  render(<MessageInput {...props} />)
  const input = screen.getByRole("textbox", { name: "Message" })
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true })
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })
  expect(props.onSend).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: "Enter" })
  expect(props.onSend).toHaveBeenCalledTimes(1)
})

it("guards empty and long sends and supports canceling a reply", () => {
  const props = composer()
  const view = render(<MessageInput {...props} />)
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
  view.rerender(<MessageInput {...props} value={"x".repeat(2001)} />)
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
  expect(screen.getByText("2001/2000")).toBeVisible()
  view.rerender(<MessageInput {...props} replyingTo={{ content: "Original" }} value="Reply" />)
  expect(screen.getByRole("textbox", { name: "Reply" })).toHaveValue("Reply")
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled()
  fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }))
  expect(props.onCancelReply).toHaveBeenCalledTimes(1)
})

it("quick replies only fill the draft and return focus to the composer", async () => {
  const user = userEvent.setup()
  templates.customTemplates = [{ label: "Arrival", content: "What time will you arrive?" }]
  templates.platformTemplates = [{ label: "Thanks", content: "Thank you!" }]
  const props = composer()
  render(<MessageInput {...props} />)
  await user.click(screen.getByRole("button", { name: "Quick replies" }))
  await user.click(screen.getByRole("menuitem", { name: "Arrival" }))
  expect(props.onChange).toHaveBeenCalledWith("What time will you arrive?")
  expect(props.onSend).not.toHaveBeenCalled()
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus()
})

it("distinguishes message loading from empty and dates across calendar years", () => {
  const props = {
    ...callbacks(),
    currentUserId: "sender",
    isPending: false,
    editingMessage: null,
    editMessageContent: "",
    isEditingMessage: false,
    canEditMessage: () => true,
  }
  const view = render(<MessageList {...props} messages={undefined} />)
  expect(screen.getByText("Loading messages...")).toBeVisible()
  expect(screen.queryByText("No messages yet")).toBeNull()
  view.rerender(<MessageList {...props} messages={[]} />)
  expect(screen.getByText("No messages yet")).toBeVisible()
  view.rerender(<MessageList {...props} messages={[message]} />)
  expect(screen.getByText("Wednesday, January 3, 2024")).toBeVisible()
})

it("retains participant context, booking dates and destinations", async () => {
  const user = userEvent.setup()
  const props = {
    participant: { name: "Track Host" },
    vehicle: { year: 2026, make: "BMW", model: "M3" },
    vehicleHref: "/vehicles/car",
    bookingHref: "/trips",
    reservation: { status: "confirmed", startDate: "2031-01-04", endDate: "2031-01-06" },
    isPending: false,
    onArchive: vi.fn(),
    onDelete: vi.fn(),
  }
  render(<ChatHeader {...props} />)
  expect(screen.getByRole("heading", { name: "Track Host", level: 1 })).toBeVisible()
  expect(screen.getByRole("link", { name: "Back to messages" })).toHaveAttribute(
    "href",
    "/messages"
  )
  expect(screen.getByRole("link", { name: "View listing" })).toHaveAttribute(
    "href",
    "/vehicles/car"
  )
  expect(screen.getByRole("link", { name: "View booking" })).toHaveAttribute("href", "/trips")
  expect(screen.getByText("Confirmed")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Conversation options" }))
  await user.click(screen.getByRole("menuitem", { name: "Archive Conversation" }))
  expect(props.onArchive).toHaveBeenCalledTimes(1)
  expect(props.onDelete).not.toHaveBeenCalled()
})

it("preserves Grid inquiry links alongside the recovered messaging layout", () => {
  render(
    <ChatHeader
      isPending={false}
      onArchive={vi.fn()}
      onDelete={vi.fn()}
      participant={{ name: "Race team" }}
      seatAnnouncementId="seat-announcement"
      vehicle={null}
    />
  )
  expect(
    screen.getByRole("link", { name: "Open seat inquiry · view announcement" })
  ).toHaveAttribute("href", "/motorsports/seats/seat-announcement")
})
