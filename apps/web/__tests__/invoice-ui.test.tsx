import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InvoiceDetailPage from "@/app/deals/invoices/[id]/page"
import InvoicesPage from "@/app/deals/invoices/page"

const CARD = /Pay by card/
const ACH = /Pay by ACH Direct Debit/
type Invoice = {
  _id: string
  senderId: string
  recipientId: string
  title: string
  description: string
  status: string
  dueDate: string
  total: number
  subtotal: number
  amountDue?: number
  processingFee?: number
  estimatedCardProcessingFee?: number
  paymentMethods: string[]
  selectedPaymentMethod?: string
  sender: { name: string }
  recipient: { name: string }
  lineItems: { description: string; quantity: number; unitAmount: number; amount: number }[]
  depositVehicle?: { damageDepositAmount: number }
  damageDepositAmount?: number
  depositRefundAmount?: number
  depositRefundPendingAmount?: number
  depositStatus?: string
}
const state = vi.hoisted(() => ({
  userId: "me",
  invoices: [] as Invoice[] | undefined,
  invoice: undefined as Invoice | null | undefined,
  query: vi.fn(),
  create: vi.fn(),
  send: vi.fn(),
  viewed: vi.fn(),
  choose: vi.fn(),
  open: vi.fn(),
  refund: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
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
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }))
vi.mock("convex/react", () => ({
  useConvex: () => ({
    query: () => {
      throw new Error("Unexpected booking rollout read")
    },
  }),
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    switch (name) {
      case "invoices:getMine":
        return state.invoices
      case "invoices:getById":
        return state.invoice
      case "users:searchForInvoiceRecipients":
      case "vehicles:getByOwner":
        return []
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "invoices:updateDraft":
      case "invoices:createDraft":
        return state.create
      case "invoices:send":
        return state.send
      case "invoices:markViewed":
        return state.viewed
      default:
        throw new Error(`Unexpected mutation ${getFunctionName(fn)}`)
    }
  },
  useAction: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "invoices:choosePaymentMethod":
        return state.choose
      case "invoices:openHostedInvoice":
        return state.open
      case "invoices:refundDeposit":
        return state.refund
      default:
        throw new Error(`Unexpected action ${getFunctionName(fn)}`)
    }
  },
}))
function invoice(id: string, fields: Partial<Invoice> = {}): Invoice {
  return {
    _id: id,
    senderId: "provider",
    recipientId: "me",
    title: `Invoice ${id}`,
    description: "Track preparation",
    status: "sent",
    dueDate: "2031-01-04",
    total: 12345,
    subtotal: 12345,
    amountDue: 12345,
    paymentMethods: ["stripe_card", "stripe_ach"],
    sender: { name: "Track provider" },
    recipient: { name: "Track driver" },
    lineItems: [{ description: "Track preparation", quantity: 3, unitAmount: 4115, amount: 12345 }],
    ...fields,
  }
}
function listRows() {
  return screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/deals/invoices/"))
}
beforeEach(() => {
  state.userId = "me"
  state.invoices = [
    invoice("paid", { senderId: "me", recipientId: "driver", status: "paid", amountDue: 0 }),
    invoice("processing", { status: "processing", amountDue: 8900 }),
    invoice("sent", { amountDue: 4000 }),
  ]
  state.invoice = invoice("invoice")
  state.query.mockClear()
  state.create.mockReset().mockResolvedValue("new-invoice")
  state.send.mockReset().mockResolvedValue(null)
  state.viewed.mockReset().mockResolvedValue(null)
  state.choose.mockReset().mockResolvedValue({})
  state.open.mockReset().mockResolvedValue(null)
  state.refund.mockReset().mockResolvedValue({ status: "pending" })
  state.error.mockClear()
  state.success.mockClear()
  sessionStorage.clear()
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

it("filters directions and exact statuses locally without changing the authenticated list query", async () => {
  const user = userEvent.setup()
  render(<InvoicesPage />)
  expect(listRows()).toHaveLength(3)
  await user.click(screen.getByRole("button", { name: "Sent (1)" }))
  expect(listRows()).toHaveLength(1)
  expect(listRows()[0]).toHaveAttribute("href", "/deals/invoices/paid")
  const sentRow = listRows()[0]
  if (!sentRow) throw new Error("Sent invoice row is missing")
  expect(sentRow).toHaveAccessibleDescription("Due Jan 4, 2031")
  expect(within(sentRow).getByText("$0.00")).toBeVisible()
  expect(within(sentRow).queryByText("$123.45")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Received (2)" }))
  expect(listRows()).toHaveLength(2)
  expect(screen.getByRole("button", { name: "Received (2)" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  screen.getByRole("combobox", { name: "Invoice status" }).focus()
  await user.keyboard("{Enter}")
  await user.click(screen.getByRole("option", { name: "processing" }))
  expect(listRows()).toHaveLength(1)
  expect(listRows()[0]).toHaveAttribute("href", "/deals/invoices/processing")
  expect(state.query).toHaveBeenCalledWith("invoices:getMine", {})
  expect(
    state.query.mock.calls
      .filter(([name]) => name === "invoices:getMine")
      .every(([, args]) => JSON.stringify(args) === "{}")
  ).toBe(true)
  expect(state.create).not.toHaveBeenCalled()
  expect(state.send).not.toHaveBeenCalled()
})

it("keeps paid, awaiting-payment and draft counts separate without calling processing paid", () => {
  render(<InvoicesPage />)
  expect(screen.getByText("Awaiting payment").nextElementSibling).toHaveTextContent("1")
  expect(screen.getByText("Paid").nextElementSibling).toHaveTextContent("1")
  expect(screen.getByText("Drafts").nextElementSibling).toHaveTextContent("0")
  expect(screen.getByText("3 invoices")).toBeVisible()
  expect(screen.getAllByText("Due Jan 4, 2031")).toHaveLength(3)
})

it("distinguishes filtered misses from empty or loading data and can reset all filters", async () => {
  const user = userEvent.setup()
  const view = render(<InvoicesPage />)
  await user.type(screen.getByRole("textbox", { name: "Search invoices" }), "missing")
  expect(screen.getByText("No matching invoices")).toBeVisible()
  expect(screen.queryByText("No invoices yet.")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Reset filters" }))
  expect(listRows()).toHaveLength(3)
  expect(screen.getByRole("textbox", { name: "Search invoices" })).toHaveValue("")
  state.invoices = undefined
  view.rerender(<InvoicesPage />)
  expect(screen.getByRole("status", { name: "Loading invoices" })).toBeVisible()
  expect(screen.queryByText("No invoices yet.")).toBeNull()
  state.invoices = []
  view.rerender(<InvoicesPage />)
  expect(screen.getByText("No invoices yet.")).toBeVisible()
})

it("retains detail participants, calendar due date, raw-cent totals and recipient payment choices", async () => {
  const user = userEvent.setup()
  state.invoice = invoice("invoice", {
    amountDue: 12744,
    estimatedCardProcessingFee: 399,
    depositVehicle: { damageDepositAmount: 5000 },
  })
  render(<InvoiceDetailPage />)
  expect(screen.getByText("From").nextElementSibling).toHaveTextContent("Track provider")
  expect(screen.getByText("To").nextElementSibling).toHaveTextContent("Track driver")
  expect(screen.getByText("Due date").nextElementSibling).toHaveTextContent("Jan 4, 2031")
  const summary = screen.getByRole("complementary", { name: "Invoice payment details" })
  expect(within(summary).getByText("Invoice total").parentElement).toHaveTextContent("$123.45")
  expect(
    within(summary).getByText("Invoice balance before payment fees").parentElement
  ).toHaveTextContent("$127.44")
  expect(screen.getByRole("button", { name: CARD })).toHaveTextContent(
    "$127.44 includes $3.99 card processing fee"
  )
  expect(screen.getByRole("button", { name: ACH })).toHaveTextContent(
    "$173.45 includes $50.00 refundable deposit"
  )
  expect(state.viewed).toHaveBeenCalledWith({ invoiceId: "invoice" })
  expect(state.choose).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: ACH }))
  await waitFor(() =>
    expect(state.choose).toHaveBeenCalledWith({ invoiceId: "invoice", paymentMethod: "stripe_ach" })
  )
})

it("preserves method locking and denies payment/refund controls to unrelated callers", () => {
  state.invoice = invoice("invoice", {
    selectedPaymentMethod: "stripe_ach",
    damageDepositAmount: 5000,
    amountDue: 17345,
  })
  const view = render(<InvoiceDetailPage />)
  expect(screen.getByRole("button", { name: CARD })).toBeDisabled()
  expect(screen.getByRole("button", { name: ACH })).toBeEnabled()
  state.userId = "unrelated"
  state.viewed.mockClear()
  view.rerender(<InvoiceDetailPage />)
  expect(screen.queryByRole("button", { name: CARD })).toBeNull()
  expect(screen.queryByRole("button", { name: ACH })).toBeNull()
  expect(screen.queryByRole("button", { name: "Refund deposit" })).toBeNull()
  expect(state.viewed).not.toHaveBeenCalled()
  expect(state.choose).not.toHaveBeenCalled()
  expect(state.refund).not.toHaveBeenCalled()
})

it("keeps sender refund eligibility, remaining deposit and dollar-to-cent payload unchanged", async () => {
  state.userId = "provider"
  state.invoice = invoice("invoice", {
    status: "paid",
    damageDepositAmount: 5000,
    depositRefundAmount: 1000,
    depositRefundPendingAmount: 500,
    depositStatus: "partially_refunded",
  })
  render(<InvoiceDetailPage />)
  const amount = screen.getByRole("spinbutton", { name: "Refund amount" })
  expect(amount).toHaveAttribute("max", "35")
  fireEvent.change(amount, { target: { value: "12.34" } })
  fireEvent.click(screen.getByRole("button", { name: "Refund deposit" }))
  await waitFor(() =>
    expect(state.refund).toHaveBeenCalledWith({
      invoiceId: "invoice",
      amount: 1234,
      requestId: expect.any(String),
    })
  )
  expect(state.choose).not.toHaveBeenCalled()
  expect(state.viewed).not.toHaveBeenCalled()
})
