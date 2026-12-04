import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PaidSeatBookingDetail, PaidSeatWorkspace } from "@/components/grid/paid-seat-workspace"
import type { Id } from "@/lib/convex"

const INVENTORY_DEADLINE = /Inventory deadline/
const EVENT_ZONE = /America\/New_York/
const FINANCIAL_QUERY = /agreement|payment|checkout|stripe/i
const INQUIRY_NOTICE = /An inquiry reserves nothing/
const DEADLINE_REACHED = /Deadline reached/
const HISTORICAL_PROPOSAL = /Historical or changed proposal/
const MEMBERSHIP_NOTICE = /Team membership alone does not grant access/
const EMPTY_OFFERS = /No offers match this view/
const BOUNDED_RECORDS = /latest 100 offers and 100 existing bookings/
const MISSING_PAYMENT = /Missing payment status is not evidence of payment/
const MONEY_MUTATION = /cancel|refund/i
const OPERATOR_HOLD = /Operator settlement review is on hold/
const CONFIRMED_RETURN = /amount above is confirmed/
const state = vi.hoisted(() => ({
  ready: true,
  signedIn: true,
  loading: false,
  key: "driver-session",
  query: vi.fn(),
  driver: undefined as unknown,
  team: undefined as unknown,
  booking: undefined as unknown,
  grid: undefined as unknown,
  failTeam: false,
  failDriver: false,
  failBooking: false,
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: state.ready,
    isSignedIn: state.signedIn,
    isLoading: state.loading,
    user: state.signedIn ? { id: "driver" } : null,
    accountKey: state.key,
  }),
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    if (name === "grid:workspace") return state.grid
    if (name === "seatWorkspace:driver") {
      if (state.failDriver) throw new Error("Private workspace denied")
      return state.driver
    }
    if (name === "seatWorkspace:team") {
      if (state.failTeam) throw new Error("Team financial access denied")
      return state.team
    }
    if (name === "seatWorkspace:booking") {
      if (state.failBooking) throw new Error("Private booking denied")
      return state.booking
    }
    throw new Error(`Unexpected query: ${name}`)
  },
}))
function offer(id = "offer-held") {
  return {
    _id: id,
    revision: 3,
    status: "proposed",
    current: true,
    teamName: "Synthetic Race Team",
    driverAccountName: "Synthetic Driver",
    eventName: "June Endurance Race",
    eventStartDate: "2099-06-01",
    eventEndDate: "2099-06-02",
    carLabel: "Synthetic Test Car",
    venue: "Synthetic Track",
    checkInAt: Date.parse("2099-06-01T12:00:00Z"),
    timeZone: "America/New_York",
    priceCents: 100000,
    cardFeeCents: 3018,
    totalCents: 103018,
    inventory: { status: "held", expiresAt: Date.now() + 300_000, holdsInventory: true },
    updatedAt: 1,
    canPay: true,
    canSign: true,
  }
}
function booking() {
  return {
    _id: "legacy-booking",
    status: "cancelled",
    teamName: "Legacy Race Team",
    driverAccountName: "Legacy Driver",
    eventName: "Stored Legacy Event",
    carLabel: "Legacy Car",
    startDate: "2026-03-08",
    endDate: "2026-03-09",
    priceCents: 20000,
    depositCents: 5000,
    balanceCents: 15000,
    depositPaymentStatus: "paid",
    balancePaymentStatus: undefined,
    refundSummary: {
      requestedAmountCents: 5000,
      settledAmountCents: 0,
      requiresReview: true,
      attempts: [
        {
          phase: "deposit",
          status: "failed",
          requestedAmountCents: 5000,
          settledAmountCents: 0,
          currency: "usd",
          updatedAt: 1,
        },
      ],
    },
    conversationId: "participant-conversation",
    createdAt: 1,
    canPay: true,
    canSign: true,
  }
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED", "true")
  state.ready = true
  state.loading = false
  state.signedIn = true
  state.key = "driver-session"
  state.failDriver = state.failTeam = state.failBooking = false
  state.query.mockClear()
  state.grid = { teams: [{ _id: "team-1", name: "Synthetic Race Team" }] }
  state.driver = { offers: [offer()], bookings: [booking()], limit: 100 }
  state.team = {
    offers: [{ ...offer("team-offer"), eventName: "Authorized Team Offer" }],
    bookings: [],
    limit: 100,
  }
  state.booking = booking()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
it("keeps rollout-disabled list and detail pages free of backend calls", () => {
  vi.stubEnv("NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED", "false")
  render(
    <>
      <PaidSeatWorkspace />
      <PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />
    </>
  )
  expect(state.query).not.toHaveBeenCalled()
  expect(
    screen.getAllByText("The seat workspace is not available in this environment yet.")
  ).toHaveLength(2)
})
it("waits for authenticated account readiness and keeps signed-out data private", () => {
  state.ready = false
  state.loading = true
  const { rerender } = render(<PaidSeatWorkspace />)
  expect(screen.getByText("Connecting to your seat workspace…")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
  state.loading = false
  state.signedIn = false
  rerender(<PaidSeatWorkspace />)
  expect(screen.getByText("Please sign in")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
})
it("shows frozen USD offer totals and actual event-zone check-in without new money controls", () => {
  render(<PaidSeatWorkspace />)
  expect(screen.getByText("$1,000.00")).toBeVisible()
  expect(screen.getByText("$30.18")).toBeVisible()
  expect(screen.getByText("$1,030.18")).toBeVisible()
  expect(screen.getByText("Jun 1, 2099, 8:00 AM")).toBeVisible()
  expect(screen.getAllByText(EVENT_ZONE).length).toBeGreaterThan(0)
  expect(screen.getByRole("link", { name: "Review offer and next steps" })).toHaveAttribute(
    "href",
    "/motorsports/offers/offer-held"
  )
  expect(screen.getByRole("button", { name: "Sign agreement — unavailable" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Pay for seat — unavailable" })).toBeDisabled()
  expect(screen.getByText(INQUIRY_NOTICE)).toBeVisible()
  expect(state.query.mock.calls.every(([name]) => !FINANCIAL_QUERY.test(name))).toBe(true)
})
it("refreshes hold state exactly at expiry and moves it to history without offering payment", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"))
  state.driver = {
    offers: [
      {
        ...offer(),
        inventory: { status: "held", expiresAt: Date.now() + 1000, holdsInventory: true },
      },
    ],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  expect(
    screen.getByText("Temporarily held. Signing and payment remain unavailable.")
  ).toBeVisible()
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "active" },
  })
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.queryByText("June Endurance Race")).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "history" },
  })
  expect(
    screen.getByText("Inventory deadline reached. Ask the team for a fresh proposal.")
  ).toBeVisible()
  expect(screen.getByText(DEADLINE_REACHED)).toBeVisible()
  expect(screen.getByRole("button", { name: "Pay for seat — unavailable" })).toBeDisabled()
})
it("distinguishes waitlist, ready-for-review and operator-review inventory without claiming a booking", () => {
  state.driver = {
    offers: [
      {
        ...offer("wait"),
        eventName: "Waitlist Event",
        inventory: { status: "waitlisted", holdsInventory: false },
      },
      {
        ...offer("ready"),
        eventName: "Ready Event",
        inventory: { status: "ready", holdsInventory: false },
      },
      {
        ...offer("review"),
        eventName: "Review Event",
        inventory: { status: "review", holdsInventory: true },
      },
    ],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  expect(
    screen.getByText(
      "Waitlisted; no seat is reserved. Team approval is required when capacity opens."
    )
  ).toBeVisible()
  expect(screen.getByText("Ready for team review; no seat is reserved yet.")).toBeVisible()
  expect(screen.getByText("Operator review required; inventory remains held.")).toBeVisible()
})
it("never presents a changed or withdrawn offer as actionable current inventory", () => {
  state.driver = {
    offers: [{ ...offer(), current: false, status: "withdrawn" }],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  expect(screen.getByText(HISTORICAL_PROPOSAL)).toBeVisible()
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "active" },
  })
  expect(screen.queryByText("June Endurance Race")).not.toBeInTheDocument()
})
it("does not query a team until chosen and isolates its authorized view", () => {
  render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace view"), { target: { value: "team" } })
  expect(
    screen.getByText("Choose a team to view its authorized financial workspace.")
  ).toBeVisible()
  expect(
    state.query.mock.calls.filter(
      ([name, args]) => name === "seatWorkspace:team" && args !== "skip"
    )
  ).toHaveLength(0)
  fireEvent.change(screen.getByLabelText("Workspace team"), { target: { value: "team-1" } })
  expect(screen.getByText("Authorized Team Offer")).toBeVisible()
  expect(screen.queryByText("June Endurance Race")).not.toBeInTheDocument()
  expect(state.query).toHaveBeenCalledWith("seatWorkspace:team", { teamId: "team-1" })
  expect(screen.getByText(MEMBERSHIP_NOTICE)).toBeVisible()
})
it("offers a real query retry after team permission or loading failure without exposing prior data", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace view"), { target: { value: "team" } })
  state.failTeam = true
  fireEvent.change(screen.getByLabelText("Workspace team"), { target: { value: "team-1" } })
  expect(screen.getByRole("alert")).toHaveTextContent("This private workspace is unavailable")
  expect(screen.queryByText("June Endurance Race")).not.toBeInTheDocument()
  state.failTeam = false
  fireEvent.click(screen.getByRole("button", { name: "Try workspace again" }))
  expect(screen.getByText("Authorized Team Offer")).toBeVisible()
})
it("remounts selected team and filters when the account context changes", () => {
  const { rerender } = render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace view"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Workspace team"), { target: { value: "team-1" } })
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "history" },
  })
  state.key = "new-session-and-organization"
  state.driver = { offers: [], bookings: [], limit: 100 }
  rerender(<PaidSeatWorkspace />)
  expect(screen.getByLabelText("Workspace view")).toHaveValue("driver")
  expect(screen.getByLabelText("Workspace status filter")).toHaveValue("all")
  expect(screen.queryByText("Authorized Team Offer")).not.toBeInTheDocument()
})
it("shows bounded loading and empty states with usable labeled controls", () => {
  state.driver = undefined
  const { rerender } = render(<PaidSeatWorkspace />)
  expect(screen.getByText("Loading seat offers and bookings…")).toBeVisible()
  state.driver = { offers: [], bookings: [], limit: 100 }
  rerender(<PaidSeatWorkspace />)
  expect(screen.getByText(EMPTY_OFFERS)).toBeVisible()
  expect(screen.getByText("No existing bookings match this view.")).toBeVisible()
  expect(screen.getByText(BOUNDED_RECORDS)).toBeVisible()
  expect(screen.getByLabelText("Workspace status filter")).toHaveValue("all")
})
it("keeps legacy amounts and unknown status distinct from the full-payment offer", () => {
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.getByText("$200.00")).toBeVisible()
  expect(screen.getByText("$150.00")).toBeVisible()
  expect(screen.getByText("Not recorded")).toBeVisible()
  expect(screen.getByText(MISSING_PAYMENT)).toBeVisible()
  expect(screen.getByText("Mar 8, 2026 – Mar 9, 2026")).toBeVisible()
  expect(screen.getByRole("button", { name: "Sign agreement — unavailable" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Pay for seat — unavailable" })).toBeDisabled()
  expect(screen.queryByRole("button", { name: MONEY_MUTATION })).not.toBeInTheDocument()
})
it("does not turn a failed refund or settlement review into a completed refund", () => {
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  const refunds = screen.getByRole("region", { name: "Refund status" })
  expect(within(refunds).getByText(OPERATOR_HOLD)).toBeVisible()
  expect(within(refunds).getByText("$0.00")).toBeVisible()
  expect(
    within(refunds).getByText("This attempt does not establish a completed customer refund.")
  ).toBeVisible()
  expect(within(refunds).queryByText(CONFIRMED_RETURN)).not.toBeInTheDocument()
})
it("shows a successful reconciled refund amount without releasing a held review", () => {
  const b = booking()
  b.refundSummary.settledAmountCents = 2500
  b.refundSummary.attempts = b.refundSummary.attempts.map((attempt) => ({
    ...attempt,
    status: "succeeded",
    settledAmountCents: 2500,
  }))
  state.booking = b
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(
    screen.getByText("The returned amount above is confirmed by reconciliation.")
  ).toBeVisible()
  expect(screen.getByText(OPERATOR_HOLD)).toBeVisible()
  expect(screen.getByText("$25.00")).toBeVisible()
})
it("renders only a server-authorized participant conversation and exposes no inbox shortcut otherwise", () => {
  const { rerender } = render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.getByRole("link", { name: "Open booking conversation" })).toHaveAttribute(
    "href",
    "/messages/participant-conversation"
  )
  state.booking = { ...booking(), conversationId: undefined }
  rerender(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.queryByRole("link", { name: "Open booking conversation" })).not.toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Contact support" })).toHaveAttribute("href", "/contact")
})
it("keeps missing, unrelated and removed-member booking reads generic and retryable", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  state.booking = null
  const { unmount } = render(<PaidSeatBookingDetail id={"missing" as Id<"seatBookings">} />)
  expect(screen.getByRole("alert")).toHaveTextContent("This private booking is unavailable")
  unmount()
  state.failBooking = true
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.queryByText("Stored Legacy Event")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Try workspace again" })).toBeVisible()
})

it("never labels unsupported-currency refund facts as USD returned amounts", () => {
  const b = booking()
  b.refundSummary.attempts = b.refundSummary.attempts.map((attempt) => ({
    ...attempt,
    currency: "jpy",
    status: "succeeded",
    settledAmountCents: 5000,
  }))
  b.refundSummary.settledAmountCents = 5000
  state.booking = b
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  const refunds = screen.getByRole("region", { name: "Refund status" })
  expect(within(refunds).getByText("Amounts unavailable; unsupported currency.")).toBeVisible()
  expect(within(refunds).queryByText("$50.00")).not.toBeInTheDocument()
  expect(within(refunds).queryByText(CONFIRMED_RETURN)).not.toBeInTheDocument()
})
it("preserves invalid historical calendar values instead of rolling them into another day", () => {
  state.booking = { ...booking(), startDate: "2026-02-30", endDate: "unknown" }
  render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.getByText("2026-02-30 – unknown")).toBeVisible()
})
it("keeps a malformed historical timezone from crashing the whole private workspace", () => {
  state.driver = {
    offers: [{ ...offer(), timeZone: "invalid/timezone" }],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  expect(screen.getByText("June Endurance Race")).toBeVisible()
  expect(
    screen.getByText("2099-06-01T12:00:00.000Z (UTC; event timezone unavailable)")
  ).toBeVisible()
})

it("keeps invalidated or withdrawn review liabilities active with their true physical hold state", () => {
  state.driver = {
    offers: [
      {
        ...offer(),
        current: false,
        status: "withdrawn",
        inventory: { status: "review", holdsInventory: true },
      },
    ],
    bookings: [booking()],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "active" },
  })
  expect(screen.getByText("June Endurance Race")).toBeVisible()
  expect(screen.getByText("Operator review required; inventory remains held.")).toBeVisible()
  expect(screen.getByText("Stored Legacy Event")).toBeVisible()
  expect(screen.queryByText(HISTORICAL_PROPOSAL)).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Pay for seat — unavailable" })).toBeDisabled()
})

it("distinguishes same-event team offers by their frozen driver account names", () => {
  state.team = {
    offers: [
      { ...offer("first-driver"), driverAccountName: "First Driver" },
      { ...offer("second-driver"), driverAccountName: "Second Driver" },
    ],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace view"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Workspace team"), { target: { value: "team-1" } })
  const names = ["First Driver", "Second Driver"]
  const cards = screen.getAllByRole("article")
  expect(cards).toHaveLength(2)
  for (const [index, name] of names.entries()) {
    const card = cards[index]
    if (!card) throw new Error("Expected team offer card")
    expect(within(card).getByText(`Driver account: ${name}`)).toBeVisible()
    expect(within(card).getByText("June Endurance Race")).toBeVisible()
  }
})
it("labels existing booking identity as an account name and uses a generic missing-name fallback", () => {
  const { rerender } = render(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.getByText("Driver account: Legacy Driver")).toBeVisible()
  state.booking = { ...booking(), driverAccountName: undefined }
  rerender(<PaidSeatBookingDetail id={"legacy-booking" as Id<"seatBookings">} />)
  expect(screen.getByText("Driver account")).toBeVisible()
})

it("keeps a verified purchase active after its former hold deadline without offering another payment", () => {
  state.driver = {
    offers: [
      {
        ...offer(),
        current: false,
        inventory: { status: "confirmed", holdsInventory: true, expiresAt: Date.now() - 1000 },
      },
    ],
    bookings: [],
    limit: 100,
  }
  render(<PaidSeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Workspace status filter"), {
    target: { value: "active" },
  })
  expect(screen.getByText("June Endurance Race")).toBeVisible()
  expect(
    screen.getByText(
      "Full payment and seat purchase confirmed. Contact support for cancellation or refund review."
    )
  ).toBeVisible()
  expect(screen.queryByText(HISTORICAL_PROPOSAL)).not.toBeInTheDocument()
  expect(screen.queryByText(INVENTORY_DEADLINE)).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Pay for seat — unavailable" })).toBeDisabled()
})
