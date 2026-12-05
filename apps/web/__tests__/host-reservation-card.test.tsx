import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import type { ComponentProps } from "react"
import { createRef } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { HostReservationCard, HostReturnCard } from "@/components/host-reservation-card"

const REVIEW_WARNING = /Payment received; booking needs review/
const state = vi.hoisted(() => ({
  settlement: null as Record<string, unknown> | null,
  queries: vi.fn(),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({ isReady: true, user: { id: "host" }, accountKey: "session" }),
}))
vi.mock("next/image", () => ({
  default: ({
    fill: _fill,
    quality: _quality,
    ...props
  }: ComponentProps<"img"> & { fill?: boolean; quality?: number }) => (
    <img {...props} alt={props.alt ?? ""} />
  ),
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    state.queries(getFunctionName(fn), args)
    return state.settlement
  },
}))
const reservation = {
  _id: "reservation",
  ownerId: "host",
  renterId: "renter",
  vehicleId: "vehicle",
  vehicle: { year: 2026, make: "BMW", model: "M3", images: [] },
  renter: { name: "Synthetic renter" },
  startDate: "2031-01-04",
  endDate: "2031-01-06",
  dailyRate: 10001,
  totalDays: 3,
  totalAmount: 31028,
  addOns: [{ name: "Helmet rental", price: 1025, priceType: "one-time" }],
  status: "pending",
  renterMessage: "Please confirm the meeting point.",
}
const callbacks = () => ({ onApprove: vi.fn(), onDecline: vi.fn(), onMessage: vi.fn() })
beforeEach(() => {
  state.settlement = null
  state.queries.mockClear()
})
afterEach(cleanup)

it("retains the saved quote, exact cents, dates and owner settlement subscription", () => {
  const actions = callbacks()
  render(<HostReservationCard isReturnPending={false} reservation={reservation} {...actions} />)
  expect(screen.getByRole("heading", { name: "2026 BMW M3" })).toBeVisible()
  expect(screen.getByText("Synthetic renter")).toBeVisible()
  expect(screen.getByText("Jan 4, 2031")).toBeVisible()
  expect(screen.getByText("Jan 6, 2031")).toBeVisible()
  const quote = screen.getByRole("region", { name: "Saved rental quote" })
  expect(within(quote).getByText("$100.01/day")).toBeVisible()
  expect(within(quote).getByText("$300.03")).toBeVisible()
  expect(within(quote).getByText("Helmet rental")).toBeVisible()
  expect(within(quote).getByText("$10.25")).toBeVisible()
  expect(within(quote).getByText("$310.28")).toBeVisible()
  expect(state.queries).toHaveBeenCalledWith("rentalSettlement:participantStatus", {
    reservationId: "reservation",
  })
  expect(actions.onApprove).not.toHaveBeenCalled()
  expect(actions.onDecline).not.toHaveBeenCalled()
  expect(actions.onMessage).not.toHaveBeenCalled()
})

it.each([
  {
    status: "pending",
    paymentStatus: undefined,
    approve: true,
    message: true,
    quote: true,
    returns: false,
    damage: false,
  },
  {
    status: "approved",
    paymentStatus: "pending",
    approve: false,
    message: true,
    quote: true,
    returns: false,
    damage: false,
  },
  {
    status: "approved",
    paymentStatus: "paid",
    approve: false,
    message: true,
    quote: true,
    returns: false,
    damage: false,
  },
  {
    status: "approved",
    paymentStatus: "partially_refunded",
    approve: false,
    message: true,
    quote: true,
    returns: false,
    damage: false,
  },
  {
    status: "confirmed",
    paymentStatus: "paid",
    approve: false,
    message: true,
    quote: false,
    returns: true,
    damage: false,
  },
  {
    status: "completed",
    paymentStatus: "paid",
    approve: false,
    message: false,
    quote: false,
    returns: true,
    damage: true,
  },
  {
    status: "cancelled",
    paymentStatus: undefined,
    approve: false,
    message: false,
    quote: false,
    returns: false,
    damage: false,
  },
  {
    status: "declined",
    paymentStatus: undefined,
    approve: false,
    message: false,
    quote: false,
    returns: false,
    damage: false,
  },
])("preserves actions and financial disclosure for $status / $paymentStatus", ({
  status,
  paymentStatus,
  approve,
  message,
  quote,
  returns,
  damage,
}) => {
  const actions = callbacks()
  render(
    <HostReservationCard
      isReturnPending={status === "confirmed"}
      reservation={{ ...reservation, status, paymentStatus }}
      {...actions}
    />
  )
  expect(!!screen.queryByRole("button", { name: "Approve" })).toBe(approve)
  expect(!!screen.queryByRole("button", { name: "Decline" })).toBe(approve)
  expect(!!screen.queryByRole("button", { name: "Message" })).toBe(message)
  expect(!!screen.queryByRole("region", { name: "Saved rental quote" })).toBe(quote)
  expect(!!screen.queryByRole("link", { name: "Review return" })).toBe(returns)
  expect(!!screen.queryByRole("link", { name: "Report damage" })).toBe(damage)
  if (returns)
    expect(screen.getByRole("link", { name: "Review return" })).toHaveAttribute(
      "href",
      "/host/returns/reservation"
    )
  if (damage)
    expect(screen.getByRole("link", { name: "Report damage" })).toHaveAttribute(
      "href",
      "/host/damage-claim/reservation"
    )
  if (
    status === "approved" &&
    (paymentStatus === "paid" || paymentStatus === "partially_refunded")
  ) {
    expect(screen.getByText("Needs review")).toBeVisible()
    expect(screen.getByText(REVIEW_WARNING)).toBeVisible()
    expect(screen.getByRole("link", { name: "Contact Support" })).toHaveAttribute(
      "href",
      "/contact"
    )
  }
  expect(screen.getByRole("link", { name: "View vehicle" })).toHaveAttribute(
    "href",
    "/host/vehicles/vehicle"
  )
  for (const link of screen.getAllByRole("link")) expect(link.querySelector("a,button")).toBeNull()
  expect(actions.onApprove).not.toHaveBeenCalled()
  expect(actions.onDecline).not.toHaveBeenCalled()
  expect(actions.onMessage).not.toHaveBeenCalled()
})

it("runs explicit reservation callbacks, and disables only mutating/message controls while busy", () => {
  const actions = callbacks()
  const view = render(
    <HostReservationCard isReturnPending={false} reservation={reservation} {...actions} />
  )
  fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  fireEvent.click(screen.getByRole("button", { name: "Decline" }))
  fireEvent.click(screen.getByRole("button", { name: "Message" }))
  expect(actions.onApprove).toHaveBeenCalledWith("reservation")
  expect(actions.onDecline).toHaveBeenCalledWith("reservation")
  expect(actions.onMessage).toHaveBeenCalledWith("reservation")
  view.rerender(
    <HostReservationCard busy isReturnPending={false} reservation={reservation} {...actions} />
  )
  for (const label of ["Approve", "Decline", "Message"])
    expect(screen.getByRole("button", { name: label })).toBeDisabled()
  expect(screen.getByRole("link", { name: "View vehicle" })).toHaveAttribute(
    "href",
    "/host/vehicles/vehicle"
  )
})

it.each([
  { renterId: undefined },
  { vehicleId: undefined },
])("disables message without required participant/listing identity $renterId $vehicleId", (missing) => {
  const actions = callbacks()
  render(
    <HostReservationCard
      isReturnPending={false}
      reservation={{ ...reservation, ...missing }}
      {...actions}
    />
  )
  expect(screen.getByRole("button", { name: "Message" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Message" }))
  expect(actions.onMessage).not.toHaveBeenCalled()
})

it("retains full long renter messages in a disclosure and does not trigger callbacks", async () => {
  const user = userEvent.setup()
  const actions = callbacks()
  const message = "Please confirm the meeting point and timing for the paddock handover. ".repeat(5)
  render(
    <HostReservationCard
      isReturnPending={false}
      reservation={{ ...reservation, renterMessage: message }}
      {...actions}
    />
  )
  const summary = screen.getByText("Renter message")
  expect(summary.closest("details")).not.toHaveAttribute("open")
  await user.click(summary)
  expect(summary.closest("details")).toHaveAttribute("open")
  expect(screen.getByText(message.trim())).toHaveTextContent(message.trim())
  expect(actions.onApprove).not.toHaveBeenCalled()
  expect(actions.onDecline).not.toHaveBeenCalled()
  expect(actions.onMessage).not.toHaveBeenCalled()
})

it("preserves host settlement review independently from reservation status", () => {
  state.settlement = {
    status: "held",
    customerRefundStatus: "failed",
    message: "An operator must review the settlement.",
  }
  render(
    <HostReservationCard
      isReturnPending={false}
      reservation={{ ...reservation, status: "confirmed" }}
      {...callbacks()}
    />
  )
  expect(screen.getByText("Settlement review pending")).toBeVisible()
  expect(screen.getByText("The customer refund failed.")).toBeVisible()
  expect(screen.getByText("An operator must review the settlement.")).toBeVisible()
  expect(screen.getByRole("link", { name: "Contact support" })).toHaveAttribute("href", "/contact")
})

it("keeps highlight IDs, refs and focus targets on reservation and return cards", () => {
  const ref = createRef<HTMLDivElement>()
  const view = render(
    <HostReservationCard
      highlightedRef={ref}
      isHighlighted
      isReturnPending={false}
      reservation={reservation}
      {...callbacks()}
    />
  )
  expect(ref.current).toHaveAttribute("id", "reservation-reservation")
  expect(ref.current).toHaveAttribute("data-highlighted", "true")
  expect(ref.current).toHaveAttribute("tabindex", "-1")
  view.unmount()
  const returnRef = createRef<HTMLDivElement>()
  render(
    <HostReturnCard
      completion={{ reservation, vehicle: reservation.vehicle, renter: reservation.renter }}
      highlightedRef={returnRef}
      isHighlighted
    />
  )
  expect(returnRef.current).toHaveAttribute("id", "reservation-reservation")
  expect(returnRef.current).toHaveAttribute("data-highlighted", "true")
  expect(returnRef.current).toHaveAttribute("tabindex", "-1")
  expect(screen.getByText("Return to review")).toBeVisible()
  expect(screen.getByRole("link", { name: "Review return" })).toHaveAttribute(
    "href",
    "/host/returns/reservation"
  )
  expect(screen.getByText("$310.28")).toBeVisible()
})

it("keeps returns without a reservation unrendered and does not use a stock photo fallback", () => {
  const view = render(<HostReturnCard completion={{ reservation: null }} />)
  expect(view.container).toBeEmptyDOMElement()
  view.rerender(
    <HostReturnCard
      completion={{ reservation, vehicle: reservation.vehicle, renter: reservation.renter }}
    />
  )
  expect(screen.getByRole("img", { name: "Photo not available" })).toBeVisible()
  expect(view.container.querySelector("img")).toBeNull()
})
