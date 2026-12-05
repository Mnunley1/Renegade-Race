import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HostReservationsPage from "@/app/host/reservations/page"

const APPROVE = /^Approve/
const DECLINE = /^Decline/
const MESSAGE = /^Message/
const CONTACT_SUPPORT = /Contact support/i
const SOONEST = /Soonest dates/
const LATEST = /Latest dates/
const NEWEST = /Newest first/

type Reservation = {
  _id: string
  _creationTime: number
  createdAt: number
  status: string
  ownerId: string
  renterId: string
  vehicleId: string
  vehicle: { year: number; make: string; model: string; images: [] }
  renter: { name: string }
  renterMessage: string
  startDate: string
  endDate: string
  totalAmount: number
  paymentStatus: string
}
type Completion = {
  _id: string
  reservationId: string
  ownerId: string
  status: string
  reservation: Reservation
  vehicle: Reservation["vehicle"]
  renter: Reservation["renter"]
}
const state = vi.hoisted(() => ({
  userId: "owner" as string | null,
  session: "session-a",
  ready: true,
  loading: false,
  params: new URLSearchParams(),
  reservations: [] as Reservation[] | undefined,
  completions: [] as Completion[] | undefined,
  queries: vi.fn(),
  mutations: vi.fn(),
  approve: vi.fn(),
  decline: vi.fn(),
  create: vi.fn(),
  lookup: vi.fn(),
  push: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    isSignedIn: !!state.userId,
    user: state.userId ? { id: state.userId } : null,
  }),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    user: state.userId ? { id: state.userId } : null,
    isReady: state.ready && !!state.userId,
    isLoading: state.loading,
    isSignedIn: !!state.userId,
    accountKey: JSON.stringify([state.userId, state.session]),
  }),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => state.params,
  usePathname: () => "/host/reservations",
  useRouter: () => ({ push: state.push }),
}))
vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span aria-label={alt} role="img" />,
}))
vi.mock("@/components/rental-quote-summary", () => ({ RentalQuoteSummary: () => null }))
vi.mock("@/components/rental-settlement-notice", () => ({ RentalSettlementNotice: () => null }))
vi.mock("@/lib/error-handler", () => ({
  handleErrorWithContext: (...args: unknown[]) => state.error(...args),
}))
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: (...args: unknown[]) => state.lookup(...args) }),
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => (args: unknown) => {
    const name = getFunctionName(fn)
    state.mutations(name, args)
    if (name === "reservations:approve") return state.approve(args)
    if (name === "reservations:decline") return state.decline(args)
    if (name === "conversations:create") return state.create(args)
    throw new Error(`Unexpected mutation ${name}`)
  },
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.queries(name, args)
    if (args === "skip") return
    switch (name) {
      case "reservations:getPendingForOwner":
        return state.reservations?.filter((row) => row.status === "pending")
      case "reservations:getConfirmedForOwner":
        return state.reservations?.filter((row) => row.status === "confirmed")
      case "reservations:getByUser":
        return state.reservations
      case "rentalCompletions:getPendingCompletions":
        return state.completions
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
}))
function reservation(
  id: string,
  status: string,
  startDate: string,
  createdAt: number
): Reservation {
  return {
    _id: id,
    _creationTime: createdAt,
    createdAt,
    status,
    ownerId: "owner",
    renterId: `renter-${id}`,
    vehicleId: `car-${id}`,
    vehicle: { year: 2026, make: "BMW", model: id, images: [] },
    renter: { name: `Renter ${id}` },
    renterMessage: "",
    startDate,
    endDate: startDate,
    totalAmount: 12345,
    paymentStatus: "pending",
  }
}
function rowIds() {
  return [...document.querySelectorAll('[id^="reservation-"]')].map((row) =>
    row.id.replace("reservation-", "")
  )
}
function getRow(id: string) {
  const row = document.getElementById(`reservation-${id}`)
  if (!row) throw new Error(`Reservation row ${id} is missing`)
  return row
}
beforeEach(() => {
  state.lookup.mockReset().mockResolvedValue(null)
  state.userId = "owner"
  state.session = "session-a"
  state.ready = true
  state.loading = false
  state.params = new URLSearchParams()
  state.reservations = [
    reservation("request-a", "pending", "2031-01-04", 100),
    reservation("booking-b", "confirmed", "2031-07-08", 300),
    reservation("booking-c", "completed", "2031-04-05", 200),
  ]
  state.completions = []
  state.queries.mockClear()
  state.mutations.mockClear()
  state.approve.mockReset().mockResolvedValue(null)
  state.decline.mockReset().mockResolvedValue(null)
  state.lookup.mockReset().mockResolvedValue(null)
  state.create.mockReset().mockResolvedValue("existing-chat")
  state.push.mockClear()
  state.error.mockClear()
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

it("gates owner subscriptions behind the account handshake and keeps the owner scope", () => {
  state.ready = false
  state.loading = true
  const view = render(<HostReservationsPage />)
  expect(state.queries).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: APPROVE })).toBeNull()
  state.ready = true
  state.loading = false
  view.rerender(<HostReservationsPage />)
  expect(state.queries).toHaveBeenCalledWith("reservations:getPendingForOwner", {
    ownerId: "owner",
  })
  expect(state.queries).toHaveBeenCalledWith("reservations:getConfirmedForOwner", {
    ownerId: "owner",
  })
  expect(state.queries).toHaveBeenCalledWith("reservations:getByUser", {
    userId: "owner",
    role: "owner",
  })
  expect(state.queries).toHaveBeenCalledWith("rentalCompletions:getPendingCompletions", {
    userId: "owner",
  })
  expect(state.mutations).not.toHaveBeenCalled()
})

it("shows signed-out recovery without requesting reservations or executing actions", () => {
  state.userId = null
  state.ready = false
  render(<HostReservationsPage />)
  expect(state.queries).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: APPROVE })).toBeNull()
  expect(screen.getByRole("heading", { name: "Please sign in" })).toBeVisible()
  expect(state.mutations).not.toHaveBeenCalled()
})

it.each([
  "BMW request-a",
  "Alex renter",
  "Helmet included",
  "2031-01-04",
  "Jan 4, 2031",
  "request-a",
])("searches %s while keeping source counts and data intact", async (term) => {
  const user = userEvent.setup()
  const source = state.reservations
  if (!source) throw new Error("Fixture unavailable")
  const target = source[0]
  if (!target) throw new Error("Fixture target unavailable")
  target.renter.name = "Alex renter"
  target.renterMessage = "Helmet included"
  render(<HostReservationsPage />)
  await user.type(screen.getByRole("textbox", { name: "Search reservations" }), term)
  expect(rowIds()).toEqual(["request-a"])
  expect(screen.getByRole("tab", { name: "All (3)" })).toBeVisible()
  expect(state.reservations).toBe(source)
  expect(source.map((row) => row._id)).toEqual(["request-a", "booking-b", "booking-c"])
  expect(state.mutations).not.toHaveBeenCalled()
})

it("orders a cloned list by creation time and rental start date without changing prices", async () => {
  const user = userEvent.setup()
  render(<HostReservationsPage />)
  const choose = async (name: RegExp) => {
    screen.getByRole("combobox", { name: "Reservation order" }).focus()
    await user.keyboard("{Enter}")
    await user.click(screen.getByRole("option", { name }))
  }
  expect(rowIds()).toEqual(["booking-b", "booking-c", "request-a"])
  await choose(SOONEST)
  expect(rowIds()).toEqual(["request-a", "booking-c", "booking-b"])
  await choose(LATEST)
  expect(rowIds()).toEqual(["booking-b", "booking-c", "request-a"])
  await choose(NEWEST)
  expect(rowIds()).toEqual(["booking-b", "booking-c", "request-a"])
  expect(state.reservations?.map((row) => row._id)).toEqual(["request-a", "booking-b", "booking-c"])
  expect(state.reservations?.map((row) => row.totalAmount)).toEqual([12345, 12345, 12345])
  expect(within(getRow("request-a")).getByText("$123.45")).toBeVisible()
})

it("searches renter names in pending returns and keeps the source return count", async () => {
  const user = userEvent.setup()
  const target = reservation("return-a", "confirmed", "2031-01-04", 100)
  target.renter.name = "Return participant"
  state.reservations = [target]
  state.completions = [
    {
      _id: "completion",
      reservationId: target._id,
      ownerId: "owner",
      status: "pending_owner",
      reservation: target,
      vehicle: target.vehicle,
      renter: target.renter,
    },
  ]
  state.params = new URLSearchParams("status=pending_returns")
  render(<HostReservationsPage />)
  await user.type(
    screen.getByRole("textbox", { name: "Search reservations" }),
    "Return participant"
  )
  expect(rowIds()).toEqual(["return-a"])
  expect(screen.getByRole("tab", { name: "Returns (1)" })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByRole("link", { name: "Review return" })).toHaveAttribute(
    "href",
    "/host/returns/return-a"
  )
})

it("clears a filtered miss and resets search when following a new authorized URL target", async () => {
  const user = userEvent.setup()
  const view = render(<HostReservationsPage />)
  await user.type(screen.getByRole("textbox", { name: "Search reservations" }), "unmatched")
  expect(rowIds()).toHaveLength(0)
  await user.click(screen.getByRole("button", { name: "Clear search" }))
  expect(rowIds()).toHaveLength(3)
  await user.type(screen.getByRole("textbox", { name: "Search reservations" }), "unmatched")
  state.params = new URLSearchParams("status=confirmed&reservationId=booking-b")
  view.rerender(<HostReservationsPage />)
  expect(screen.getByRole("textbox", { name: "Search reservations" })).toHaveValue("")
  expect(rowIds()).toEqual(["booking-b"])
  expect(getRow("booking-b")).toHaveAttribute("data-highlighted", "true")
})

it("serializes pending approval and decline for a row while retaining their exact mutation payload", async () => {
  const user = userEvent.setup()
  let finish: (value: null) => void = () => {
    throw new Error("Approval has not started")
  }
  state.approve.mockImplementationOnce(
    () =>
      new Promise<null>((resolve) => {
        finish = resolve
      })
  )
  render(<HostReservationsPage />)
  const row = getRow("request-a")
  const approve = within(row).getByRole("button", { name: APPROVE })
  const decline = within(row).getByRole("button", { name: DECLINE })
  await user.dblClick(approve)
  expect(state.approve).toHaveBeenCalledTimes(1)
  expect(state.approve).toHaveBeenCalledWith({ reservationId: "request-a" })
  expect(decline).toBeDisabled()
  await user.click(decline)
  expect(state.decline).not.toHaveBeenCalled()
  await act(async () => finish(null))
  await waitFor(() => expect(decline).toBeEnabled())
  await user.click(decline)
  expect(state.decline).toHaveBeenCalledWith({ reservationId: "request-a" })
})

it("shows the existing unverified-quote recovery without repricing or issuing another action", async () => {
  const user = userEvent.setup()
  state.approve.mockRejectedValueOnce(
    new ConvexError({ code: "PRICE_CHANGED", message: "Legacy quote unverifiable" })
  )
  render(<HostReservationsPage />)
  await user.click(within(getRow("request-a")).getByRole("button", { name: APPROVE }))
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This booking's quote cannot be verified. Ask the renter to submit a new request for approval; this booking has not been repriced."
  )
  expect(state.mutations).toHaveBeenCalledTimes(1)
  expect(state.mutations).toHaveBeenCalledWith("reservations:approve", {
    reservationId: "request-a",
  })
})

it("preserves the paid-needs-review state without an approval control", () => {
  const row = reservation("paid-review", "approved", "2031-01-04", 100)
  row.paymentStatus = "paid"
  state.reservations = [row]
  render(<HostReservationsPage />)
  expect(within(getRow("paid-review")).getByText("Needs review")).toBeVisible()
  expect(within(getRow("paid-review")).queryByRole("button", { name: APPROVE })).toBeNull()
  expect(
    within(getRow("paid-review")).getByRole("link", { name: CONTACT_SUPPORT })
  ).toHaveAttribute("href", "/contact")
  expect(state.mutations).not.toHaveBeenCalled()
})

it("opens or creates only the owned reservation conversation after an explicit click, without sending messages", async () => {
  const user = userEvent.setup()
  state.params = new URLSearchParams("status=pending&reservationId=unrelated-id")
  render(<HostReservationsPage />)
  expect(state.mutations).not.toHaveBeenCalled()
  expect(state.queries.mock.calls.every(([name]) => name !== "reservations:getById")).toBe(true)
  await user.click(within(getRow("request-a")).getByRole("button", { name: MESSAGE }))
  await waitFor(() => expect(state.push).toHaveBeenCalledWith("/messages/existing-chat"))
  expect(state.create).toHaveBeenCalledWith({
    vehicleId: "car-request-a",
    renterId: "renter-request-a",
    ownerId: "owner",
  })
  expect(state.mutations).toHaveBeenCalledTimes(1)
  expect(state.mutations.mock.calls.every(([name]) => name !== "messages:send")).toBe(true)
})

it("does not use a malformed or foreign reservation row to create a conversation", async () => {
  const user = userEvent.setup()
  const row = reservation("foreign", "pending", "2031-01-04", 100)
  row.ownerId = "another-owner"
  state.reservations = [row]
  render(<HostReservationsPage />)
  await user.click(within(getRow("foreign")).getByRole("button", { name: MESSAGE }))
  expect(state.create).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("waits for owner query data without announcing an empty reservation history", () => {
  state.reservations = undefined
  render(<HostReservationsPage />)
  expect(screen.getByText("Loading reservations...")).toBeVisible()
  expect(screen.queryByText("No reservations found")).toBeNull()
  expect(state.mutations).not.toHaveBeenCalled()
})

it("ignores a conversation response started by a superseded account session", async () => {
  const user = userEvent.setup()
  let finish: (id: string) => void = () => {
    throw new Error("Conversation request has not started")
  }
  state.create.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve
      })
  )
  const view = render(<HostReservationsPage />)
  await user.click(within(getRow("request-a")).getByRole("button", { name: MESSAGE }))
  expect(state.create).toHaveBeenCalledTimes(1)
  state.session = "session-b"
  view.rerender(<HostReservationsPage />)
  await act(async () => finish("stale-conversation"))
  expect(state.push).not.toHaveBeenCalled()
})

it("does not route to a chat the host previously removed", async () => {
  const user = userEvent.setup()
  state.lookup.mockResolvedValue({ _id: "removed-chat", deletedByOwner: true })
  render(<HostReservationsPage />)
  await user.click(within(getRow("request-a")).getByRole("button", { name: MESSAGE }))
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This conversation was removed from your inbox"
  )
  expect(screen.getByRole("link", { name: "Contact support" })).toHaveAttribute("href", "/contact")
  expect(state.create).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})
it("opens an existing readable chat without creating another conversation", async () => {
  const user = userEvent.setup()
  state.lookup.mockResolvedValue({ _id: "readable-chat", deletedByOwner: false })
  render(<HostReservationsPage />)
  await user.click(within(getRow("request-a")).getByRole("button", { name: MESSAGE }))
  await waitFor(() => expect(state.push).toHaveBeenCalledWith("/messages/readable-chat"))
  expect(state.create).not.toHaveBeenCalled()
})
