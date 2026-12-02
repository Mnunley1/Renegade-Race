import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InvoiceDetailPage from "@/app/deals/invoices/[id]/page"

const PAY_CARD = /Pay by card/
const PAY_ACH = /Pay by ACH Direct Debit/
const PAY_ANY = /Pay by/
const state = vi.hoisted(() => ({
  invoice: {} as Record<string, unknown>,
  choose: vi.fn(),
  viewed: vi.fn(),
  send: vi.fn(),
  other: vi.fn(),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: true,
    isLoading: false,
    isSignedIn: true,
    user: { id: "recipient" },
    accountKey: "recipient",
  }),
  useAccountActivity: () => () => true,
}))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "invoice" }) }))
vi.mock("convex/react", () => ({
  useQuery: () => state.invoice,
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(fn) === "invoices:markViewed") return state.viewed
    if (getFunctionName(fn) === "invoices:send") return state.send
    return state.other
  },
  useAction: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn) === "invoices:choosePaymentMethod" ? state.choose : state.other,
}))
beforeEach(() => {
  state.invoice = {
    _id: "invoice",
    senderId: "host",
    recipientId: "recipient",
    title: "Track equipment",
    status: "sent",
    total: 10000,
    subtotal: 10000,
    amountDue: 10000,
    estimatedCardProcessingFee: 330,
    paymentMethods: ["stripe_card", "stripe_ach"],
    lineItems: [{ description: "Equipment", quantity: 1, unitAmount: 10000, amount: 10000 }],
  }
  state.choose.mockReset().mockResolvedValue({})
  state.viewed.mockReset().mockResolvedValue(null)
  state.send.mockReset().mockResolvedValue(null)
  state.other.mockReset().mockResolvedValue(null)
})
afterEach(cleanup)
function cardBreakdown() {
  return within(screen.getByRole("region", { name: "Card payment breakdown" }))
}

it("shows invoice amount, card processing and the complete charge before the explicit payment action", async () => {
  render(<InvoiceDetailPage />)
  const quote = cardBreakdown()
  expect(
    screen.getByText("Invoice balance before payment fees").nextElementSibling
  ).toHaveTextContent("$100.00")
  expect(screen.queryByText("Amount due")).toBeNull()
  expect(quote.getByText("Invoice amount").nextElementSibling).toHaveTextContent("$100.00")
  expect(quote.getByText("Card processing fee").nextElementSibling).toHaveTextContent("$3.30")
  expect(quote.getByText("Total by card").nextElementSibling).toHaveTextContent("$103.30")
  const button = screen.getByRole("button", { name: PAY_CARD })
  expect(
    screen.getByRole("region", { name: "Card payment breakdown" }).compareDocumentPosition(button) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(button).toHaveTextContent("$103.30 includes $3.30 card processing fee")
  expect(state.choose).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() =>
    expect(state.choose).toHaveBeenCalledExactlyOnceWith({
      invoiceId: "invoice",
      paymentMethod: "stripe_card",
    })
  )
})

it.each([
  undefined,
  null,
  0,
])("uses the shared known card policy instead of advertising a missing %s estimate as free", (estimate) => {
  state.invoice = { ...state.invoice, estimatedCardProcessingFee: estimate }
  render(<InvoiceDetailPage />)
  expect(cardBreakdown().getByText("Card processing fee").nextElementSibling).toHaveTextContent(
    "$3.30"
  )
  expect(cardBreakdown().getByText("Total by card").nextElementSibling).toHaveTextContent("$103.30")
  expect(screen.getByRole("button", { name: PAY_CARD })).toBeEnabled()
  expect(state.choose).not.toHaveBeenCalled()
})

it.each([
  0, 237,
])("keeps a selected card's recorded %i-cent fee and charge instead of a new estimate", (fee) => {
  state.invoice = {
    ...state.invoice,
    status: "payment_pending",
    selectedPaymentMethod: "stripe_card",
    processingFee: fee,
    amountDue: 10000 + fee,
    estimatedCardProcessingFee: 9999,
  }
  render(<InvoiceDetailPage />)
  const formattedFee = fee === 0 ? "$0.00" : "$2.37"
  const formattedTotal = fee === 0 ? "$100.00" : "$102.37"
  expect(cardBreakdown().getByText("Card processing fee").nextElementSibling).toHaveTextContent(
    formattedFee
  )
  expect(cardBreakdown().getByText("Total by card").nextElementSibling).toHaveTextContent(
    formattedTotal
  )
  expect(screen.getByRole("button", { name: PAY_CARD })).toHaveTextContent(formattedTotal)
  expect(screen.queryByText("$199.99")).toBeNull()
})

it.each([
  { selectedPaymentMethod: "stripe_card", processingFee: undefined, amountDue: 10331 },
  { selectedPaymentMethod: "stripe_card", processingFee: 237, amountDue: 10331 },
  { total: Number.MAX_SAFE_INTEGER, estimatedCardProcessingFee: undefined },
])("fails closed when card amounts cannot be safely disclosed: %j", (fields) => {
  state.invoice = { ...state.invoice, ...fields }
  render(<InvoiceDetailPage />)
  expect(cardBreakdown().getByRole("alert")).toHaveTextContent(
    "Card payment totals are unavailable"
  )
  const button = screen.getByRole("button", { name: PAY_CARD })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(state.choose).not.toHaveBeenCalled()
})

it("keeps the selected ACH charge and deposit frozen without adding a card fee or a changed vehicle rule", async () => {
  state.invoice = {
    ...state.invoice,
    status: "payment_pending",
    selectedPaymentMethod: "stripe_ach",
    processingFee: 0,
    damageDepositAmount: 5000,
    amountDue: 15000,
    depositVehicle: { damageDepositAmount: 20000 },
    estimatedCardProcessingFee: 9999,
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("button", { name: PAY_CARD })).toBeDisabled()
  const ach = screen.getByRole("button", { name: PAY_ACH })
  expect(ach).toHaveTextContent("$150.00 includes $50.00 refundable deposit")
  expect(screen.getByText("Configured deposit").nextElementSibling).toHaveTextContent("$50.00")
  expect(screen.queryByText("$300.00")).toBeNull()
  fireEvent.click(ach)
  await waitFor(() =>
    expect(state.choose).toHaveBeenCalledWith({ invoiceId: "invoice", paymentMethod: "stripe_ach" })
  )
})

it.each([
  "paid",
  "refunded",
])("leaves %s receipt values recorded and offers no recalculated card checkout", (status) => {
  state.invoice = {
    ...state.invoice,
    status,
    selectedPaymentMethod: "stripe_card",
    processingFee: 237,
    amountDue: 10237,
    damageDepositAmount: 0,
    depositStatus: "not_required",
    estimatedCardProcessingFee: 9999,
    depositVehicle: { damageDepositAmount: 20000 },
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByText("Card processing fee").nextElementSibling).toHaveTextContent("$2.37")
  expect(screen.getByText("Invoice total").nextElementSibling).toHaveTextContent("$100.00")
  expect(screen.getByText("Configured deposit").nextElementSibling).toHaveTextContent("$0.00")
  expect(screen.queryByRole("region", { name: "Card payment breakdown" })).toBeNull()
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
  expect(state.choose).not.toHaveBeenCalled()
})

it("retains the booking eligibility hold even when a complete card estimate exists", () => {
  state.invoice = {
    ...state.invoice,
    bookingLink: { type: "rental", id: "booking", purpose: "additional" },
    bookingContext: {
      canSendAdditional: false,
      title: "Track booking",
      startDate: "2031-01-04",
      endDate: "2031-01-06",
      baseAmount: 10000,
      paymentStatus: "unpaid",
      managementHref: "/host/reservations",
    },
    bookingEligibilityError: "Original booking payment is not complete.",
    hasHostedInvoice: true,
  }
  render(<InvoiceDetailPage />)
  expect(screen.getByRole("alert")).toHaveTextContent("Original booking payment is not complete")
  expect(screen.queryByRole("button", { name: PAY_ANY })).toBeNull()
  expect(screen.getByRole("button", { name: "Open Stripe invoice" })).toBeDisabled()
  expect(state.choose).not.toHaveBeenCalled()
  expect(state.send).not.toHaveBeenCalled()
})
