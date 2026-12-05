import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HostReservationsPage from "@/app/host/reservations/page"

type Reservation = {
  _id: string
  status: string
  ownerId: string
  vehicleId: string
  vehicle: { year: number; make: string; model: string; images: [] }
  renter: { name: string }
  startDate: string
  endDate: string
  totalAmount: number
}
type Completion = {
  _id: string
  reservationId: string
  ownerId: string
  status: string
  reservation: Reservation
  vehicle: Reservation["vehicle"]
}
const state = vi.hoisted(() => ({
  userId: "owner" as string | null,
  params: new URLSearchParams(),
  reservations: [] as Reservation[] | undefined,
  completions: [] as Completion[] | undefined,
  queries: vi.fn(),
  mutation: vi.fn(),
  scroll: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: state.userId ? { id: state.userId } : null }),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    user: state.userId ? { id: state.userId } : null,
    isReady: !!state.userId,
    isLoading: false,
    isSignedIn: !!state.userId,
    accountKey: state.userId ?? "anonymous",
  }),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => state.params,
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span aria-label={alt} role="img" />,
}))
vi.mock("@/components/rental-quote-summary", () => ({ RentalQuoteSummary: () => null }))
vi.mock("@/components/rental-settlement-notice", () => ({ RentalSettlementNotice: () => null }))
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: () => Promise.resolve(null) }),
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
    state.mutation(getFunctionName(fn), args),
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
function reservation(id: string, status: string): Reservation {
  return {
    _id: id,
    status,
    ownerId: "owner",
    vehicleId: `car-${id}`,
    vehicle: { year: 2026, make: "BMW", model: id, images: [] },
    renter: { name: "Test renter" },
    startDate: "2031-01-04",
    endDate: "2031-01-06",
    totalAmount: 12345,
  }
}
beforeEach(() => {
  state.userId = "owner"
  state.params = new URLSearchParams()
  state.reservations = [
    reservation("pending-booking", "pending"),
    reservation("approved-booking", "approved"),
    reservation("confirmed-booking", "confirmed"),
    reservation("completed-booking", "completed"),
    reservation("cancelled-booking", "cancelled"),
  ]
  state.completions = []
  state.queries.mockClear()
  state.mutation.mockReset().mockResolvedValue(null)
  state.scroll.mockClear()
  HTMLElement.prototype.scrollIntoView = state.scroll
})
afterEach(cleanup)

it.each([
  ["all", "All (5)"],
  ["pending", "Pending (1)"],
  ["approved", "Approved (1)"],
  ["confirmed", "Confirmed (1)"],
  ["completed", "Completed (1)"],
  ["pending_returns", "Returns (0)"],
])("honors the valid %s status without executing actions", (status, tabName) => {
  state.params = new URLSearchParams({ status })
  render(<HostReservationsPage />)
  expect(screen.getByRole("tab", { name: tabName })).toHaveAttribute("aria-selected", "true")
  expect(state.mutation).not.toHaveBeenCalled()
})

it("waits for the authorized owner list before highlighting and focusing its requested row", async () => {
  state.params = new URLSearchParams("status=pending&reservationId=pending-booking")
  const rows = state.reservations
  state.reservations = undefined
  const view = render(<HostReservationsPage />)
  expect(screen.getByText("Loading reservations...")).toBeVisible()
  expect(state.scroll).not.toHaveBeenCalled()
  state.reservations = rows
  view.rerender(<HostReservationsPage />)
  const target = document.getElementById("reservation-pending-booking")
  expect(target).toHaveAttribute("data-highlighted", "true")
  await waitFor(() => expect(target).toHaveFocus())
  expect(state.scroll).toHaveBeenCalledWith({ block: "center" })
  expect(screen.getByRole("button", { name: "Approve" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Decline" })).toBeVisible()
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
  expect(state.mutation).not.toHaveBeenCalled()
})

it.each([
  ["confirmed-booking", "Confirmed (1)"],
  ["cancelled-booking", "All (5)"],
])("shows %s when its requested pending filter is stale", (id, tabName) => {
  state.params = new URLSearchParams({ status: "pending", reservationId: id })
  render(<HostReservationsPage />)
  expect(screen.getByRole("tab", { name: tabName })).toHaveAttribute("aria-selected", "true")
  expect(document.getElementById(`reservation-${id}`)).toHaveAttribute("data-highlighted", "true")
})

it("does not look up an inaccessible URL target and ignores unsupported statuses", () => {
  state.params = new URLSearchParams("status=not-a-tab&reservationId=unrelated-booking")
  render(<HostReservationsPage />)
  expect(screen.getByRole("tab", { name: "All (5)" })).toHaveAttribute("aria-selected", "true")
  expect(document.querySelector("[data-highlighted]")).toBeNull()
  expect(state.scroll).not.toHaveBeenCalled()
  expect(
    state.queries.mock.calls.every(
      ([, args]) => !JSON.stringify(args).includes("unrelated-booking")
    )
  ).toBe(true)
  expect(state.mutation).not.toHaveBeenCalled()
})

it("keeps tab selection controlled and honors new query navigation after a manual selection", async () => {
  const user = userEvent.setup()
  state.params = new URLSearchParams("status=pending&reservationId=pending-booking")
  const view = render(<HostReservationsPage />)
  await user.click(screen.getByRole("tab", { name: "Completed (1)" }))
  expect(screen.getByRole("tab", { name: "Completed (1)" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  state.params = new URLSearchParams("status=confirmed&reservationId=confirmed-booking")
  view.rerender(<HostReservationsPage />)
  expect(screen.getByRole("tab", { name: "Confirmed (1)" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  expect(document.getElementById("reservation-confirmed-booking")).toHaveFocus()
})

it("opens the returns tab and highlights an authorized pending return", async () => {
  const user = userEvent.setup()
  const row = reservation("return-booking", "confirmed")
  state.reservations = [row]
  state.completions = [
    {
      _id: "completion",
      reservationId: row._id,
      ownerId: "owner",
      status: "pending_owner",
      reservation: row,
      vehicle: row.vehicle,
    },
  ]
  state.params = new URLSearchParams("status=pending_returns&reservationId=return-booking")
  render(<HostReservationsPage />)
  expect(screen.getByRole("tab", { name: "Returns (1)" })).toHaveAttribute("aria-selected", "true")
  expect(document.getElementById("reservation-return-booking")).toHaveAttribute(
    "data-highlighted",
    "true"
  )
  await user.click(screen.getByRole("tab", { name: "All (1)" }))
  await user.click(screen.getByRole("button", { name: "View returns" }))
  expect(screen.getByRole("tab", { name: "Returns (1)" })).toHaveAttribute("aria-selected", "true")
  expect(state.mutation).not.toHaveBeenCalled()
})

it("skips mounting owner queries without a signed-in identity", () => {
  state.userId = null
  state.params = new URLSearchParams("status=pending&reservationId=unrelated-booking")
  render(<HostReservationsPage />)
  expect(screen.getByRole("heading", { name: "Please sign in" })).toBeVisible()
  expect(state.queries).not.toHaveBeenCalled()
  expect(state.mutation).not.toHaveBeenCalled()
})
