import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import MessagesPage from "@/app/messages/page"

type Conversation = {
  _id: string
  renterId: string
  ownerId: string
  renter: { name: string }
  owner: { name: string }
  lastMessageAt: number
  lastMessageText: string
  unreadCountRenter: number
  unreadCountOwner: number
  isActive: boolean
  vehicle?: { year: number; make: string; model: string }
  team?: { name: string }
  reservation?: { status: string }
}
const state = vi.hoisted(() => ({
  renter: undefined as Conversation[] | undefined,
  owner: undefined as Conversation[] | undefined,
  current: true,
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  bulk: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/components/account-auth-boundary", () => ({
  AccountAuthBoundary: ({ children }: { children: (user: { id: string }) => ReactNode }) =>
    children({ id: "me" }),
}))
vi.mock("@/hooks/useAccountAuth", () => ({ useAccountActivity: () => () => state.current }))
vi.mock("@/lib/error-handler", () => ({
  handleErrorWithContext: (...args: unknown[]) => state.error(...args),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  useSearchParams: () => state.params,
}))
vi.mock("convex/react", () => ({
  useMutation: () => state.bulk,
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: { role: string }) => {
    if (getFunctionName(fn) !== "conversations:getByUser") throw new Error("Unexpected query")
    return args.role === "renter" ? state.renter : state.owner
  },
}))
function conversation(id: string, name: string, fields: Partial<Conversation> = {}): Conversation {
  return {
    _id: id,
    renterId: "me",
    ownerId: `host-${id}`,
    renter: { name: "Me" },
    owner: { name },
    lastMessageAt: 1000,
    lastMessageText: `Message from ${name}`,
    unreadCountRenter: 0,
    unreadCountOwner: 0,
    isActive: true,
    ...fields,
  }
}
beforeEach(() => {
  state.renter = []
  state.owner = []
  state.current = true
  state.params = new URLSearchParams()
  state.bulk.mockReset().mockResolvedValue(null)
  state.error.mockClear()
  state.router.push.mockClear()
  state.router.replace.mockClear()
})
afterEach(cleanup)

it("waits for both account-scoped lists before showing empty or selectable rows", () => {
  state.renter = undefined
  const view = render(<MessagesPage />)
  expect(screen.getByRole("status", { name: "Loading conversations" })).toBeVisible()
  expect(screen.queryByText("No conversations yet")).toBeNull()
  expect(screen.getByRole("button", { name: "Select" })).toBeDisabled()
  state.renter = []
  state.owner = undefined
  view.rerender(<MessagesPage />)
  expect(screen.getByRole("status", { name: "Loading conversations" })).toBeVisible()
})

it("preserves participant, context, status, unread counts and conversation destinations", () => {
  state.renter = [
    conversation("a", "Alex", {
      unreadCountRenter: 2,
      vehicle: { year: 2026, make: "BMW", model: "M3" },
      reservation: { status: "approved" },
    }),
    conversation("archive", "Archived host", { isActive: false }),
  ]
  state.owner = [
    conversation("b", "Unused host", {
      renterId: "guest",
      ownerId: "me",
      renter: { name: "Guest renter" },
      team: { name: "Endurance" },
      unreadCountOwner: 1,
    }),
  ]
  render(<MessagesPage />)
  expect(screen.getByRole("heading", { name: "Alex" })).toBeVisible()
  expect(screen.getByRole("heading", { name: "Guest renter" })).toBeVisible()
  expect(screen.queryByRole("heading", { name: "Archived host" })).toBeNull()
  expect(screen.getByText("2026 BMW M3")).toBeVisible()
  expect(screen.getByText("Approved")).toBeVisible()
  expect(screen.getByText("Team: Endurance")).toBeVisible()
  expect(screen.getByLabelText("2 unread messages")).toBeVisible()
  expect(screen.getByRole("heading", { name: "Alex" }).closest("a")).toHaveAttribute(
    "href",
    "/messages/a"
  )
  expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true")
})

it("searches trimmed terms and distinguishes unread, archived and search empty states", async () => {
  const user = userEvent.setup()
  state.renter = [conversation("a", "Alex", { vehicle: { year: 2026, make: "BMW", model: "M3" } })]
  render(<MessagesPage />)
  const search = screen.getByRole("searchbox", { name: "Search conversations" })
  await user.type(search, "  bmw  ")
  expect(screen.getByRole("heading", { name: "Alex" })).toBeVisible()
  await user.clear(search)
  await user.type(search, "Porsche")
  expect(screen.getByText("No conversations found")).toBeVisible()
  await user.clear(search)
  await user.click(screen.getByRole("button", { name: "Unread" }))
  expect(screen.getByText("You're all caught up")).toBeVisible()
  expect(screen.getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.queryByRole("button", { name: "Browse Vehicles" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Archived" }))
  expect(screen.getByText("No archived conversations")).toBeVisible()
})

it("selects and submits only visible search results, preserving the authenticated participant ID", async () => {
  const user = userEvent.setup()
  state.renter = [
    conversation("a", "Alex"),
    conversation("b", "Blair"),
    conversation("c", "Archived host", { isActive: false }),
  ]
  render(<MessagesPage />)
  await user.type(screen.getByRole("searchbox", { name: "Search conversations" }), "Blair")
  await user.click(screen.getByRole("button", { name: "Select" }))
  await user.click(screen.getByRole("button", { name: "Select all" }))
  expect(screen.getByRole("checkbox", { name: "Select conversation with Blair" })).toBeChecked()
  expect(screen.getByText("1 selected")).toBeVisible()
  expect(screen.getByRole("button", { name: "Deselect all" })).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Archive" }))
  await waitFor(() =>
    expect(state.bulk).toHaveBeenCalledWith({
      hostId: "me",
      conversationIds: ["b"],
      action: "archive",
    })
  )
})

it("clears selections when search or filter changes and ignores rows removed by live updates", async () => {
  const user = userEvent.setup()
  state.renter = [conversation("a", "Alex"), conversation("b", "Blair")]
  const view = render(<MessagesPage />)
  await user.click(screen.getByRole("button", { name: "Select" }))
  await user.click(screen.getByRole("checkbox", { name: "Select conversation with Alex" }))
  await user.type(screen.getByRole("searchbox", { name: "Search conversations" }), "Blair")
  expect(screen.queryByText("1 selected")).toBeNull()
  await user.clear(screen.getByRole("searchbox", { name: "Search conversations" }))
  await user.click(screen.getByRole("button", { name: "Select all" }))
  state.renter = [conversation("b", "Blair")]
  view.rerender(<MessagesPage />)
  expect(screen.getByText("1 selected")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Mark read" }))
  await waitFor(() =>
    expect(state.bulk).toHaveBeenCalledWith({
      hostId: "me",
      conversationIds: ["b"],
      action: "mark_read",
    })
  )
})

it("keeps selections available after errors and refuses actions for a stale account", async () => {
  const user = userEvent.setup()
  state.renter = [conversation("a", "Alex")]
  state.bulk.mockRejectedValueOnce(new Error("Temporary failure"))
  render(<MessagesPage />)
  await user.click(screen.getByRole("button", { name: "Select" }))
  await user.click(screen.getByRole("checkbox", { name: "Select conversation with Alex" }))
  await user.click(screen.getByRole("button", { name: "Delete" }))
  await waitFor(() => expect(state.error).toHaveBeenCalled())
  expect(screen.getByRole("checkbox", { name: "Select conversation with Alex" })).toBeChecked()
  state.current = false
  await user.click(screen.getByRole("button", { name: "Delete" }))
  expect(state.bulk).toHaveBeenCalledTimes(1)
})
