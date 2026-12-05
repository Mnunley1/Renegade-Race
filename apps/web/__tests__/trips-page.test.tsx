import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import TripsPage from "@/app/trips/page"

const state = vi.hoisted(() => ({
  reservations: undefined as Record<string, unknown>[] | undefined,
  coaching: undefined as Record<string, unknown>[] | undefined,
  review: null as Record<string, unknown> | null | undefined,
  ready: true,
  loading: false,
  signedIn: true,
  params: new URLSearchParams(),
  query: vi.fn(),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: state.ready,
    isLoading: state.loading,
    isSignedIn: state.signedIn,
    user: state.signedIn ? { id: "renter" } : null,
    accountKey: "session",
  }),
}))
vi.mock("next/navigation", () => ({ useSearchParams: () => state.params }))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    switch (name) {
      case "reservations:getByUser":
        return state.reservations
      case "coachingBookings:getByUser":
        return state.coaching
      case "coachingReviews:getByBooking":
        return args === "skip" ? undefined : state.review
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
}))
vi.mock("@/components/trip-card", () => ({
  TripCard: ({
    reservationId,
    vehicleName,
    status,
    paymentStatus,
    totalAmount,
  }: {
    reservationId: string
    vehicleName: string
    status: string
    paymentStatus?: string
    totalAmount: number
  }) => (
    <a
      data-payment={paymentStatus}
      data-status={status}
      data-subtotal={totalAmount}
      href={`/reservation/${reservationId}`}
    >
      {vehicleName}
    </a>
  ),
}))
vi.mock("@/components/coach-cancel-dialog", () => ({
  CoachCancelDialog: ({ open }: { open: boolean }) =>
    open ? (
      <div aria-label="Cancel coaching" role="dialog">
        Review cancellation
      </div>
    ) : null,
}))
vi.mock("@/components/coach-review-dialog", () => ({
  CoachReviewDialog: ({ open }: { open: boolean }) =>
    open ? (
      <div aria-label="Review coaching" role="dialog">
        Write review
      </div>
    ) : null,
}))
const reservation = (id: string, status: string, fields: Record<string, unknown> = {}) => ({
  _id: id,
  status,
  renterId: "renter",
  startDate: "2099-01-04",
  endDate: "2099-01-06",
  totalDays: 3,
  dailyRate: 12345,
  totalAmount: 37035,
  vehicle: {
    _id: `vehicle-${id}`,
    year: 2026,
    make: "BMW",
    model: id,
    images: [],
    track: { name: "Track", location: "Watkins Glen, NY" },
  },
  ...fields,
})
const booking = (id: string, status: string, fields: Record<string, unknown> = {}) => ({
  _id: id,
  status,
  coachProfileId: `profile-${id}`,
  coach: { name: `Coach ${id}` },
  sessionType: "full_day",
  startDate: "2031-01-04",
  endDate: "2031-01-06",
  totalAmount: 60025,
  eventName: "Track weekend",
  ...fields,
})
beforeEach(() => {
  state.reservations = []
  state.coaching = []
  state.review = null
  state.ready = true
  state.loading = false
  state.signedIn = true
  state.params = new URLSearchParams()
  state.query.mockClear()
})
afterEach(cleanup)

it("shows sign-in recovery and skips private queries until the account is ready", () => {
  state.ready = false
  state.signedIn = false
  const view = render(<TripsPage />)
  expect(screen.getByRole("heading", { name: "Please sign in" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/sign-in?redirect_url=%2Ftrips"
  )
  expect(state.query).not.toHaveBeenCalled()
  state.loading = true
  view.rerender(<TripsPage />)
  expect(screen.getByText("Loading trips...")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
})
it("distinguishes a pending query from an empty upcoming list", () => {
  state.reservations = undefined
  const view = render(<TripsPage />)
  expect(screen.getByRole("status", { name: "Loading trips" })).toBeVisible()
  expect(screen.queryByText("No upcoming trips")).toBeNull()
  state.reservations = []
  view.rerender(<TripsPage />)
  expect(screen.getByRole("heading", { name: "No upcoming trips" })).toBeVisible()
  expect(screen.getByRole("tab", { name: "Requests" })).toBeVisible()
  expect(
    screen
      .getAllByRole("link", { name: "Browse vehicles" })
      .every((link) => !link.querySelector("button"))
  ).toBe(true)
})
it("keeps unpaid and already-paid requests separate with their existing review guidance", () => {
  state.reservations = [
    reservation("pending", "pending"),
    reservation("unpaid", "approved"),
    reservation("paid-review", "approved", { paymentStatus: "paid" }),
    reservation("partial-review", "approved", { paymentStatus: "partially_refunded" }),
  ]
  render(<TripsPage />)
  expect(screen.getByRole("tab", { name: "Requests (4)" })).toHaveAttribute("aria-selected", "true")
  expect(
    screen.getByText("2 paid bookings need review. Contact support using the booking below.")
  ).toBeVisible()
  expect(screen.getByText("1 approved request awaiting payment")).toBeVisible()
  expect(screen.getByRole("link", { name: "2026 BMW paid-review" })).toHaveAttribute(
    "data-payment",
    "paid"
  )
  expect(screen.getByRole("link", { name: "2026 BMW unpaid" })).toHaveAttribute(
    "data-subtotal",
    "37035"
  )
  expect(state.query).toHaveBeenCalledWith("reservations:getByUser", {
    userId: "renter",
    role: "renter",
  })
})
it("sorts and searches rental tabs without mutating category arrays", async () => {
  const user = userEvent.setup()
  state.reservations = [
    reservation("Later", "confirmed", { startDate: "2099-03-04", endDate: "2099-03-06" }),
    reservation("Earlier", "confirmed"),
    reservation("Past", "completed", { startDate: "2024-01-04", endDate: "2024-01-06" }),
    reservation("Closed", "cancelled"),
  ]
  render(<TripsPage />)
  const panel = () => within(screen.getByRole("tabpanel"))
  expect(panel().getAllByRole("link")[0]).toHaveTextContent("Earlier")
  await user.click(screen.getByRole("button", { name: "Soonest first" }))
  expect(panel().getAllByRole("link")[0]).toHaveTextContent("Later")
  await user.type(screen.getByRole("textbox", { name: "Search trips" }), "  Earlier  ")
  expect(panel().queryByRole("link", { name: "2026 BMW Later" })).toBeNull()
  expect(panel().getByRole("link", { name: "2026 BMW Earlier" })).toBeVisible()
  await user.clear(screen.getByRole("textbox", { name: "Search trips" }))
  await user.click(screen.getByRole("tab", { name: "Past (1)" }))
  expect(panel().getByRole("link", { name: "2026 BMW Past" })).toBeVisible()
  await user.click(screen.getByRole("tab", { name: "Cancelled (1)" }))
  expect(panel().getByRole("link", { name: "2026 BMW Closed" })).toBeVisible()
})
it("opens coaching deep links and preserves date ranges, cents and payment destinations", () => {
  state.params = new URLSearchParams("coachingBookingId=session")
  state.coaching = [booking("session", "approved")]
  render(<TripsPage />)
  expect(screen.getByRole("tab", { name: "Coaching (1)" })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByText("$600.25")).toBeVisible()
  expect(screen.getByText("Full-day session · Jan 4, 2031 – Jan 6, 2031")).toBeVisible()
  expect(screen.getByRole("link", { name: "Coach session" })).toHaveAttribute(
    "href",
    "/coaches/profile-session"
  )
  expect(screen.getByRole("link", { name: "Pay" })).toHaveAttribute(
    "href",
    "/checkout/pay-coaching?bookingId=session"
  )
})
it("supports coaching search, loading and empty discovery", async () => {
  const user = userEvent.setup()
  state.coaching = undefined
  const view = render(<TripsPage />)
  await user.click(screen.getByRole("tab", { name: "Coaching" }))
  expect(screen.getByText("Loading coaching sessions…")).toBeVisible()
  state.coaching = []
  view.rerender(<TripsPage />)
  expect(screen.getByRole("link", { name: "Browse coaches" })).toHaveAttribute("href", "/coaches")
  state.coaching = [
    booking("Morgan", "pending"),
    booking("Sasha", "confirmed", { eventName: "Sim race" }),
  ]
  view.rerender(<TripsPage />)
  await user.type(screen.getByRole("textbox", { name: "Search coaching sessions" }), "  sim race  ")
  expect(screen.getByRole("link", { name: "Coach Sasha" })).toBeVisible()
  expect(screen.queryByRole("link", { name: "Coach Morgan" })).toBeNull()
  await user.clear(screen.getByRole("textbox", { name: "Search coaching sessions" }))
  await user.type(screen.getByRole("textbox", { name: "Search coaching sessions" }), "missing")
  expect(screen.getByRole("status")).toHaveTextContent("No coaching sessions match")
})
it("retains coaching cancellation and review controls without executing either", async () => {
  const user = userEvent.setup()
  state.params = new URLSearchParams("coachingBookingId=session")
  state.coaching = [booking("pending", "pending")]
  const view = render(<TripsPage />)
  await user.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.getByRole("dialog", { name: "Cancel coaching" })).toBeVisible()
  state.coaching = [booking("done", "completed")]
  view.rerender(<TripsPage />)
  await user.click(screen.getByRole("button", { name: "Leave a review" }))
  expect(screen.getByRole("dialog", { name: "Review coaching" })).toBeVisible()
  state.review = { _id: "review" }
  view.rerender(<TripsPage />)
  expect(screen.getByText("Reviewed")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Leave a review" })).toBeNull()
})
it("keeps Requests reachable when its last booking resolves", async () => {
  const user = userEvent.setup()
  state.reservations = [reservation("pending", "pending")]
  const view = render(<TripsPage />)
  state.reservations = []
  view.rerender(<TripsPage />)
  expect(screen.getByRole("tab", { name: "Requests" })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByRole("heading", { name: "No pending requests" })).toBeVisible()
  await user.click(screen.getByRole("tab", { name: "Upcoming" }))
  expect(screen.getByRole("heading", { name: "No upcoming trips" })).toBeVisible()
})
