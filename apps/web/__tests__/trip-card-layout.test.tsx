import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TripCard } from "@/components/trip-card"

const PAYMENT_REVIEW = /Payment received; booking needs review/
const state = vi.hoisted(() => ({
  cancel: vi.fn(),
  payments: [] as Record<string, unknown>[],
  invoices: [] as Record<string, unknown>[],
  settlement: null as Record<string, unknown> | null,
}))
vi.mock("next/image", () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    ...props
  }: ComponentProps<"img"> & { fill?: boolean; priority?: boolean }) => (
    <img {...props} alt={props.alt ?? ""} />
  ),
}))
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: "renter" } }) }))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({ isReady: true, user: { id: "renter" }, accountKey: "session" }),
}))
vi.mock("convex/react", () => ({
  useMutation: () => state.cancel,
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return
    switch (getFunctionName(fn)) {
      case "damageInvoices:getByReservation":
        return state.invoices
      case "stripe:getUserPayments":
        return state.payments
      case "rentalSettlement:participantStatus":
        return state.settlement
      default:
        throw new Error(`Unexpected query ${getFunctionName(fn)}`)
    }
  },
}))
const base = {
  reservationId: "reservation",
  vehicleId: "car",
  vehicleName: "2026 BMW M3",
  vehicleImage: "",
  vehicleYear: 2026,
  vehicleMake: "BMW",
  vehicleModel: "M3",
  location: "Watkins Glen, NY",
  startDate: "2031-01-04",
  endDate: "2031-01-06",
  pickupTime: "09:00",
  dropoffTime: "16:30",
  totalDays: 3,
  dailyRate: 12345,
  totalAmount: 37035,
  renterId: "renter",
  paymentId: "payment",
}
beforeEach(() => {
  state.cancel.mockClear()
  state.payments = []
  state.invoices = []
  state.settlement = null
})
afterEach(cleanup)

it.each([
  {
    status: "pending",
    paymentStatus: undefined,
    pay: false,
    cancel: true,
    details: "View details",
    primary: undefined,
  },
  {
    status: "approved",
    paymentStatus: "pending",
    pay: true,
    cancel: true,
    details: "View details",
    primary: undefined,
  },
  {
    status: "approved",
    paymentStatus: "paid",
    pay: false,
    cancel: false,
    details: "View details",
    primary: "Contact Support",
  },
  {
    status: "approved",
    paymentStatus: "partially_refunded",
    pay: false,
    cancel: false,
    details: "View details",
    primary: "Contact Support",
  },
  {
    status: "confirmed",
    paymentStatus: "paid",
    pay: false,
    cancel: true,
    details: "View details",
    primary: "Return vehicle",
  },
  {
    status: "completed",
    paymentStatus: "paid",
    pay: false,
    cancel: false,
    details: "Book again",
    primary: "Write a review",
  },
  {
    status: "cancelled",
    paymentStatus: undefined,
    pay: false,
    cancel: false,
    details: "Book again",
    primary: undefined,
  },
  {
    status: "declined",
    paymentStatus: undefined,
    pay: false,
    cancel: false,
    details: "Book again",
    primary: undefined,
  },
] as const)("preserves guarded actions for $status / $paymentStatus", ({
  status,
  paymentStatus,
  pay,
  cancel,
  details,
  primary,
}) => {
  render(<TripCard {...base} paymentStatus={paymentStatus} status={status} />)
  expect(!!screen.queryByRole("link", { name: "Pay now" })).toBe(pay)
  expect(!!screen.queryByRole("button", { name: "Cancel" })).toBe(cancel)
  expect(screen.getByRole("link", { name: details })).toHaveAttribute("href", "/vehicles/car")
  if (pay)
    expect(screen.getByRole("link", { name: "Pay now" })).toHaveAttribute(
      "href",
      "/checkout/pay?reservationId=reservation"
    )
  if (primary) expect(screen.getByRole("link", { name: primary })).toBeVisible()
  if (status === "completed")
    expect(screen.getByRole("link", { name: "File dispute" })).toHaveAttribute(
      "href",
      "/trips/dispute/reservation"
    )
  if (status === "approved" && !cancel) {
    expect(screen.getByText("Needs review")).toBeVisible()
    expect(screen.getByText(PAYMENT_REVIEW)).toHaveTextContent("Do not submit another payment.")
  }
  expect(state.cancel).not.toHaveBeenCalled()
})

it("shows date-only pickup/return labels, supplied times and exact cents", () => {
  render(<TripCard {...base} status="pending" />)
  expect(screen.getByText("Pickup")).toBeVisible()
  expect(screen.getByText("Return")).toBeVisible()
  expect(screen.getByText("Jan 4, 2031")).toBeVisible()
  expect(screen.getByText("Jan 6, 2031")).toBeVisible()
  expect(screen.getByText("9:00 AM")).toBeVisible()
  expect(screen.getByText("4:30 PM")).toBeVisible()
  expect(screen.getByText("$370.35")).toBeVisible()
  expect(screen.getByText("$123.45/day · 3 days")).toBeVisible()
  expect(screen.getByText("Photo not available")).toBeVisible()
})

it("retains long names, locations and add-ons without hiding their full text", () => {
  const model = "M3 Endurance Racing Preparation and Driver Development Edition"
  const location = "A very long pickup location in the Watkins Glen paddock"
  const addOns = [
    { name: "Long safety equipment and driver communication package", price: 1000 },
    { name: "Data logging and analysis", price: 2000 },
    { name: "Helmet rental", price: 3000 },
    { name: "Delivery", price: 4000 },
  ]
  render(
    <TripCard {...base} addOns={addOns} location={location} status="pending" vehicleModel={model} />
  )
  expect(screen.getByRole("heading", { name: `2026 BMW ${model}` })).toBeVisible()
  expect(screen.getByText(location)).toHaveTextContent(location)
  expect(
    screen.getByText("Long safety equipment and driver communication package")
  ).toHaveTextContent("Long safety equipment and driver communication package")
  expect(screen.getByText("+1")).toBeVisible()
})

it.each([
  { status: "pending_review", label: "Damage claim filed", hasPay: false },
  { status: "payment_pending", label: "Damage payment required", hasPay: true },
  { status: "paid", label: "Damage charge paid", hasPay: false },
])("retains completed-trip damage invoice status $status", ({ status, label, hasPay }) => {
  state.invoices = [
    { status, amount: 12345, stripeCheckoutUrl: "https://checkout.stripe.com/test-only" },
  ]
  render(<TripCard {...base} status="completed" />)
  expect(screen.getByText(label)).toBeVisible()
  expect(screen.getByText("$123.45")).toBeVisible()
  expect(!!screen.queryByRole("link", { name: "Pay now" })).toBe(hasPay)
  if (hasPay)
    expect(screen.getByRole("link", { name: "Pay now" })).toHaveAttribute(
      "href",
      "https://checkout.stripe.com/test-only"
    )
})

it("retains ledger and settlement warnings independently from a paid status", () => {
  state.payments = [
    {
      _id: "payment",
      reservationId: "reservation",
      renterId: "renter",
      currency: "usd",
      status: "partially_refunded",
      amount: 37035,
      processingFee: 1234,
      capturedAmount: 38269,
      refundAmount: 1000,
    },
  ]
  state.settlement = {
    status: "held",
    customerRefundStatus: "failed",
    message: "An operator must review the settlement.",
  }
  render(<TripCard {...base} paymentStatus="paid" status="confirmed" />)
  expect(screen.getByText("Paid rental subtotal")).toBeVisible()
  expect(screen.getByText("Card processing fee")).toBeVisible()
  expect(screen.getByText("$12.34")).toBeVisible()
  expect(screen.getByText("$382.69")).toBeVisible()
  expect(screen.getByText("Total refunded")).toBeVisible()
  expect(screen.getByText("$10.00")).toBeVisible()
  expect(screen.getByText("Settlement review pending")).toBeVisible()
  expect(screen.getByText("Your refund failed.")).toBeVisible()
  expect(screen.getByText("An operator must review the settlement.")).toBeVisible()
  expect(screen.getByRole("link", { name: "Contact support" })).toHaveAttribute("href", "/contact")
})

it("keeps refund-aware cancellation informational until explicit confirmation", async () => {
  const user = userEvent.setup()
  state.payments = [
    {
      _id: "payment",
      reservationId: "reservation",
      renterId: "renter",
      currency: "usd",
      status: "partially_refunded",
      amount: 37035,
      refundAmount: 1000,
    },
  ]
  render(<TripCard {...base} paymentStatus="paid" startDate="2099-01-04" status="confirmed" />)
  await user.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.getByRole("alertdialog")).toBeVisible()
  expect(screen.getByText("Estimated rental refund")).toBeVisible()
  expect(screen.getByText("$360.35")).toBeVisible()
  expect(state.cancel).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "Keep Reservation" }))
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(state.cancel).not.toHaveBeenCalled()
})
