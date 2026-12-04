import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HostDashboardPage from "@/app/host/dashboard/page"
import HostReservationsPage from "@/app/host/reservations/page"
import { MessageBubble } from "@/app/messages/[id]/message-bubble"
import { MessageInput } from "@/app/messages/[id]/message-input"
import MessagesPage from "@/app/messages/page"
import type { Id } from "@/lib/convex"

const state = vi.hoisted(() => ({ send: vi.fn(), mutation: vi.fn() }))
const vehicle = {
  _id: "vehicle",
  year: 2026,
  make: "Synthetic",
  model: "Endurance car",
  images: [],
  dailyRate: 10000,
}
const reservation = {
  _id: "reservation",
  vehicleId: "vehicle",
  renterId: "renter",
  ownerId: "host",
  vehicle,
  renter: { name: "Synthetic guest" },
  status: "confirmed",
  paymentStatus: "paid",
  startDate: "2027-02-15",
  endDate: "2027-02-16",
  totalAmount: 20000,
  createdAt: 1,
}
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: { id: "host", firstName: "Synthetic" } }),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/components/account-auth-boundary", () => ({
  AccountAuthBoundary: ({ children }: { children: (user: { id: string }) => ReactNode }) =>
    children({ id: "host" }),
}))
vi.mock("@/hooks/useAccountAuth", () => ({ useAccountActivity: () => () => true }))
vi.mock("@/components/host-onboarding-checklist", () => ({ HostOnboardingChecklist: () => null }))
vi.mock("@/components/payout-recovery", () => ({ PayoutRecoveryNotice: () => null }))
vi.mock("@/components/rental-settlement-notice", () => ({ RentalSettlementNotice: () => null }))
vi.mock("@/components/rental-quote-summary", () => ({ RentalQuoteSummary: () => null }))
vi.mock("convex/react", () => ({
  useAction: () => state.mutation,
  useMutation: () => state.mutation,
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: { role?: string } | string) => {
    const name = getFunctionName(fn)
    if (args === "skip") return
    if (name === "payoutRecovery:getMyStatus") return { held: true }
    if (name === "users:getHostOnboardingStatus") return { status: "completed" }
    if (name === "users:getMyPlatformFee") return { isEarlyAdopter: false }
    if (name === "reviews:getUserStats") return { averageRating: 0 }
    if (name === "vehicles:getByOwner") return [vehicle]
    if (name === "reservations:getPendingForOwner") return []
    if (name === "reservations:getConfirmedForOwner" || name === "reservations:getByUser")
      return [reservation]
    if (name === "messageTemplates:list") return { customTemplates: [], platformTemplates: [] }
    if (name === "conversations:getByUser")
      return typeof args === "object" && args.role === "owner"
        ? [
            {
              _id: "conversation",
              renterId: "renter",
              ownerId: "host",
              renter: { name: "Synthetic guest" },
              unreadCountOwner: 1,
              unreadCountRenter: 0,
              lastMessageAt: 1,
              lastMessageText: "Track-day question",
              isActive: true,
            },
          ]
        : []
    return []
  },
}))

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

function composer() {
  return render(
    <MessageInput
      onCancelReply={vi.fn()}
      onChange={vi.fn()}
      onSend={state.send}
      replyingTo={null}
      userId="host"
      value="A track-day question"
    />
  )
}

it("gives the composer a persistent accessible name rather than relying on its placeholder", () => {
  composer()
  expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument()
})

it("does not send when Enter confirms composed text, including the browser keyCode fallback", () => {
  composer()
  const input = screen.getByPlaceholderText("Type a message...")
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })
  expect(state.send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true })
  expect(state.send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: "Enter" })
  expect(state.send).toHaveBeenCalledTimes(1)
})

it("names and focuses the message editor after an explicit edit action", () => {
  render(
    <MessageBubble
      canEdit
      editContent="An edited track-day question"
      isEditing
      isHovered={false}
      isOwn
      isSavingEdit={false}
      message={{
        _id: "message" as Id<"messages">,
        senderId: "host",
        content: "Track-day question",
        createdAt: 1,
      }}
      onCancelEdit={vi.fn()}
      onCopy={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onEditContentChange={vi.fn()}
      onMouseEnter={vi.fn()}
      onMouseLeave={vi.fn()}
      onReply={vi.fn()}
      onSaveEdit={vi.fn()}
    />
  )
  expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveFocus()
})

it("announces selected conversation filters and names each bulk checkbox", () => {
  render(<MessagesPage />)
  const filters = screen.getByRole("group", { name: "Conversation filters" })
  fireEvent.click(within(filters).getByRole("button", { name: "Unread" }))
  expect(within(filters).getByRole("button", { name: "Unread" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  expect(screen.getByRole("searchbox", { name: "Search conversations" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Select" }))
  const selection = screen.getByRole("checkbox", {
    name: "Select conversation with Synthetic guest",
  })
  expect(selection).not.toBeChecked()
  fireEvent.click(selection.closest("label")!)
  expect(selection).toBeChecked()
  expect(state.mutation).not.toHaveBeenCalled()
})

it("renders dashboard navigation as single keyboard targets", () => {
  const { container } = render(<HostDashboardPage />)
  expect(screen.getByRole("link", { name: "List New Vehicle" })).toBeInTheDocument()
  expect(container.querySelectorAll("a button")).toHaveLength(0)
  expect(state.mutation).not.toHaveBeenCalled()
})

it("renders host reservation navigation without interactive elements nested in links", () => {
  const { container } = render(<HostReservationsPage />)
  expect(screen.getByRole("link", { name: "Message" })).toBeInTheDocument()
  expect(container.querySelectorAll("a button")).toHaveLength(0)
  expect(state.mutation).not.toHaveBeenCalled()
})
