import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InvoiceDetailPage from "@/app/deals/invoices/[id]/page"

const PAY_CARD = /Pay by card/
const PAY_ACH = /Pay by ACH/
const PAY_ANY = /Pay by/

const state = vi.hoisted(() => ({
  userId: "recipient",
  invoice: {} as Record<string, unknown>,
  choose: vi.fn(),
  send: vi.fn(),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: true,
    isSignedIn: true,
    isLoading: false,
    user: { id: state.userId },
    accountKey: state.userId,
  }),
  useAccountActivity: () => () => true,
}))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "invoice" }) }))
vi.mock("convex/react", () => ({
  useQuery: () => state.invoice,
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn) === "invoices:send" ? state.send : vi.fn().mockResolvedValue(undefined),
  useAction: () => state.choose,
}))
const context = {
  type: "rental",
  id: "booking",
  title: "2004 BMW E46",
  recipientId: "recipient",
  recipientName: "Renter",
  startDate: "2031-01-04",
  endDate: "2031-01-06",
  status: "confirmed",
  paymentStatus: "paid",
  baseAmount: 123456,
  canDraft: true,
  canSendAdditional: true,
  managementHref: "/host/reservations?reservationId=booking",
  checkoutHref: "/checkout/pay?reservationId=booking",
  relatedInvoices: [],
}
beforeEach(() => {
  vi.clearAllMocks()
  state.send.mockResolvedValue("invoice")
  state.userId = "recipient"
  state.invoice = {
    _id: "invoice",
    senderId: "host",
    recipientId: "recipient",
    title: "Additional equipment",
    status: "sent",
    lineItems: [{ description: "Extra equipment", quantity: 1, unitAmount: 2567, amount: 2567 }],
    subtotal: 2567,
    total: 2567,
    amountDue: 2567,
    paymentMethods: ["stripe_card", "stripe_ach"],
    estimatedCardProcessingFee: 0,
    sender: { name: "Host" },
    recipient: { name: "Renter" },
    bookingLink: { type: "rental", id: "booking", purpose: "additional" },
    bookingContext: context,
  }
})
afterEach(cleanup)
it("separates the original booking total from additional charges and retains checkout amounts", () => {
  render(<InvoiceDetailPage />)
  const booking = within(screen.getByRole("region", { name: "Linked booking" }))
  expect(booking.getByText("$1,234.56")).toBeInTheDocument()
  expect(booking.getByText("Jan 4, 2031 – Jan 6, 2031")).toBeInTheDocument()
  expect(booking.getByRole("link", { name: "View booking" })).toHaveAttribute("href", "/trips")
  expect(
    screen.getByText("This invoice covers additional charges only.", { exact: false })
  ).toBeInTheDocument()
  expect(screen.getAllByText("$25.67").length).toBeGreaterThan(0)
  expect(screen.queryByText("$1,260.23")).toBeNull()
  expect(screen.getByRole("button", { name: PAY_CARD })).toBeEnabled()
  expect(state.choose).not.toHaveBeenCalled()
})
it("blocks payment when the booking is no longer eligible and explains why", () => {
  state.invoice = {
    ...state.invoice,
    bookingContext: { ...context, status: "cancelled", canSendAdditional: false },
    bookingEligibilityError:
      "The original booking must be paid before additional charges can be collected.",
    hasHostedInvoice: true,
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("alert")).toHaveTextContent("original booking must be paid")
  expect(screen.queryByRole("button", { name: PAY_CARD })).toBeNull()
  expect(screen.queryByRole("button", { name: PAY_ACH })).toBeNull()
  expect(screen.getByRole("button", { name: "Open Stripe invoice" })).toBeDisabled()
  expect(state.choose).not.toHaveBeenCalled()
})
it("fails closed for a linked invoice whose booking context is missing", () => {
  state.invoice = {
    ...state.invoice,
    bookingContext: null,
    bookingEligibilityError: "Linked booking is unavailable.",
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("alert")).toHaveTextContent("unavailable")
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
})
it("shows the host's management destination without allowing the host to pay", () => {
  state.userId = "host"
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("link", { name: "View booking" })).toHaveAttribute(
    "href",
    context.managementHref
  )
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
})
it("leaves standalone invoice payment controls intact", () => {
  state.invoice = { ...state.invoice, bookingLink: undefined, bookingContext: null }
  render(<InvoiceDetailPage />)
  expect(screen.queryByRole("region", { name: "Linked booking" })).toBeNull()
  expect(screen.getByRole("button", { name: PAY_CARD })).toBeEnabled()
  expect(screen.getByRole("button", { name: PAY_ACH })).toBeEnabled()
})

it("keeps the host's pending-booking draft unsent", () => {
  state.userId = "host"
  state.invoice = {
    ...state.invoice,
    status: "draft",
    bookingContext: {
      ...context,
      status: "pending",
      paymentStatus: "pending",
      canSendAdditional: false,
    },
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("button", { name: "Send invoice" })).toBeDisabled()
  expect(state.send).not.toHaveBeenCalled()
})

it("sends the existing eligible draft once without creating a new invoice", async () => {
  state.userId = "host"
  state.invoice = { ...state.invoice, status: "draft" }
  let finish!: (id: string) => void
  state.send.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      finish = resolve
    })
  )
  render(<InvoiceDetailPage />)
  fireEvent.click(screen.getByRole("button", { name: "Send invoice" }))
  expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Sending…" }))
  expect(state.send).toHaveBeenCalledExactlyOnceWith({ invoiceId: "invoice" })
  await act(async () => finish("invoice"))
  await waitFor(() => expect(screen.getByRole("button", { name: "Send invoice" })).toBeEnabled())
})

it("blocks collection for ambiguous legacy booking metadata without hiding the review reason", () => {
  state.invoice = {
    ...state.invoice,
    bookingLink: undefined,
    relatedEntity: { type: "rental", id: "booking" },
    hasHostedInvoice: true,
    bookingEligibilityError: "Legacy booking-related invoice needs review.",
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("alert")).toHaveTextContent("needs review")
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
  expect(screen.getByRole("button", { name: "Open Stripe invoice" })).toBeDisabled()
})

it("keeps historical paid receipts accessible when the linked booking is no longer available", () => {
  state.invoice = {
    ...state.invoice,
    status: "paid",
    bookingContext: null,
    bookingEligibilityError: "Linked booking unavailable.",
    hasHostedInvoice: true,
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("button", { name: "Open Stripe invoice" })).toBeEnabled()
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
  expect(state.choose).not.toHaveBeenCalled()
})
