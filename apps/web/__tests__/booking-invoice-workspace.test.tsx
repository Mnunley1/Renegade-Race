import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InvoicesPage from "@/app/deals/invoices/page"
import type { InvoiceBookingContext } from "@/components/invoices/invoice-create-workspace"

const state = vi.hoisted(() => ({
  userId: "host",
  session: "a",
  contexts: [] as InvoiceBookingContext[],
  resumeDraft: null as Record<string, unknown> | null,
  invoices: [] as Record<string, unknown>[],
  query: vi.fn(),
  read: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  send: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: state.userId } }) }))
vi.mock("@/hooks/useAccountAuth", async (original) => ({
  ...(await original<typeof import("@/hooks/useAccountAuth")>()),
  useAccountAuth: () => ({
    isReady: true,
    isSignedIn: true,
    isLoading: false,
    user: { id: state.userId },
    accountKey: `${state.userId}:${state.session}`,
  }),
}))
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }))
vi.mock("@/lib/error-handler", () => ({ handleErrorWithContext: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvex: () => ({
    query: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (getFunctionName(fn) !== "invoices:getById") throw new Error("Unexpected imperative query")
      return state.read(args)
    },
  }),
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    switch (name) {
      case "invoices:getMine":
        return state.invoices
      case "invoices:listBookingOptions":
        return state.contexts
      case "invoices:getBookingContext":
        return state.contexts.find((row) => row.id === (args as { id: string }).id) ?? null
      case "invoices:getById":
        return state.resumeDraft
      case "users:searchForInvoiceRecipients":
        return (args as { search: string }).search === "Outside"
          ? [{ externalId: "outside", name: "Outside Recipient" }]
          : [{ externalId: "first", name: "First Recipient" }]
      case "vehicles:getByOwner":
        return []
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "invoices:createDraft":
        return state.create
      case "invoices:updateDraft":
        return state.update
      case "invoices:send":
        return state.send
      default:
        throw new Error(`Unexpected mutation ${getFunctionName(fn)}`)
    }
  },
}))
function context(type: "rental" | "coaching" = "rental", paid = true): InvoiceBookingContext {
  return {
    type,
    id: `${type}-booking`,
    title: type === "rental" ? "BMW M3 booking" : "Coaching session",
    recipientId: "recipient",
    recipientName: "Renter",
    startDate: "2031-01-04",
    endDate: "2031-01-06",
    status: paid ? "confirmed" : "pending",
    paymentStatus: paid ? "paid" : "unpaid",
    baseAmount: 135025,
    canDraft: true,
    canSendAdditional: paid,
    eligibilityReason: paid ? undefined : "Save a draft; the original booking must be paid first.",
    managementHref: "/host/reservations",
    checkoutHref: "/checkout/pay?reservationId=booking",
    relatedInvoices: [],
  }
}
function stored(fields: Record<string, unknown> = {}) {
  return {
    _id: "saved",
    senderId: "host",
    recipientId: "recipient",
    recipient: { name: "Renter" },
    status: "draft",
    title: "Additional equipment",
    description: "",
    lineItems: [{ description: "Extra equipment", quantity: 2, unitAmount: 1234, amount: 2468 }],
    paymentMethods: ["stripe_card", "stripe_ach"],
    ...fields,
  }
}
function open() {
  fireEvent.click(screen.getByRole("button", { name: "Create invoice" }))
}
async function selectBooking(index = 0) {
  const combo = screen.getByRole("combobox", { name: "Booking" })
  fireEvent.focus(combo)
  const target = state.contexts[index]
  if (!target) throw new Error("Booking fixture missing")
  const option = await screen.findByRole("option", {
    name: (name) => name.startsWith(target.title),
  })
  fireEvent.click(option)
  await screen.findByRole("form", { name: "Create invoice" })
}
function fill() {
  const form = within(screen.getByRole("form", { name: "Create invoice" }))
  fireEvent.change(form.getByLabelText("Title"), { target: { value: "Additional equipment" } })
  const item = within(form.getByRole("group", { name: "Line item 1" }))
  fireEvent.change(item.getByLabelText("Description"), { target: { value: " Extra equipment " } })
  fireEvent.change(item.getByLabelText("Quantity"), { target: { value: "2" } })
  fireEvent.change(item.getByLabelText("Unit price ($)"), { target: { value: "12.34" } })
  return form
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BOOKING_INVOICES_ENABLED", "true")
  state.userId = "host"
  state.session = "a"
  state.contexts = [context()]
  state.invoices = []
  state.resumeDraft = null
  state.query.mockClear()
  state.read.mockReset().mockResolvedValue(stored())
  state.create.mockReset().mockResolvedValue("saved")
  state.update.mockReset().mockResolvedValue("saved")
  state.send.mockReset().mockResolvedValue("saved")
  state.success.mockClear()
  state.error.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

it("defaults safely off and sends standalone legacy fields using one cached searchable recipient", async () => {
  vi.stubEnv("NEXT_PUBLIC_BOOKING_INVOICES_ENABLED", "false")
  render(<InvoicesPage />)
  open()
  expect(screen.getByText("Booking-linked invoices are not available yet.")).toBeVisible()
  expect(
    state.query.mock.calls.some(
      ([name]) => name === "invoices:listBookingOptions" || name === "invoices:getBookingContext"
    )
  ).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "Standalone invoice" }))
  const recipient = screen.getByRole("combobox", { name: "Recipient" })
  fireEvent.focus(recipient)
  fireEvent.change(recipient, { target: { value: "Outside" } })
  fireEvent.click(await screen.findByRole("option", { name: "Outside Recipient" }))
  await waitFor(() => expect(recipient).toHaveValue("Outside Recipient"))
  const form = fill()
  fireEvent.click(form.getByRole("button", { name: "Send invoice" }))
  await waitFor(() => expect(state.send).toHaveBeenCalledWith({ invoiceId: "saved" }))
  expect(state.create).toHaveBeenCalledWith({
    recipientId: "outside",
    title: "Additional equipment",
    description: undefined,
    dueDate: undefined,
    lineItems: [{ description: "Extra equipment", quantity: 2, unitAmount: 1234, amount: 2468 }],
    paymentMethods: ["stripe_card", "stripe_ach"],
    depositVehicleId: undefined,
  })
  expect(state.read).not.toHaveBeenCalled()
})

it.each([
  "rental",
  "coaching",
] as const)("sends only manual additional charges for a paid %s booking", async (type) => {
  state.contexts = [context(type)]
  render(<InvoicesPage />)
  open()
  await selectBooking()
  const terms = within(screen.getByRole("region", { name: "Booking terms" }))
  expect(terms.getByText("Original booking amount").nextElementSibling).toHaveTextContent(
    "$1,350.25"
  )
  expect(terms.getByText("Booking reference").nextElementSibling).toHaveTextContent(
    `${type}-booking`
  )
  expect(screen.queryByRole("combobox", { name: "Recipient" })).toBeNull()
  expect(screen.queryByLabelText("Vehicle deposit rule")).toBeNull()
  expect(screen.queryByRole("link", { name: "View booking payment" })).toBeNull()
  const form = fill()
  fireEvent.click(form.getByRole("button", { name: "Send invoice" }))
  await waitFor(() => expect(state.send).toHaveBeenCalledWith({ invoiceId: "saved" }))
  expect(state.create).toHaveBeenCalledWith({
    recipientId: "recipient",
    title: "Additional equipment",
    description: undefined,
    dueDate: undefined,
    lineItems: [{ description: "Extra equipment", quantity: 2, unitAmount: 1234, amount: 2468 }],
    paymentMethods: ["stripe_card", "stripe_ach"],
    clientRequestKey: expect.any(String),
    bookingLink: { type, id: `${type}-booking`, purpose: "additional" },
  })
  expect(state.read).toHaveBeenCalledWith({ invoiceId: "saved" })
})

it("allows a pending booking draft but never sends its original balance or extras before payment", async () => {
  state.contexts = [context("rental", false)]
  render(<InvoicesPage />)
  open()
  await selectBooking()
  const form = fill()
  expect(form.getByRole("button", { name: "Send invoice" })).toBeDisabled()
  fireEvent.submit(screen.getByRole("form", { name: "Create invoice" }))
  expect(state.create).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole("button", { name: "Save draft" }))
  await waitFor(() => expect(state.success).toHaveBeenCalledWith("Draft saved"))
  expect(state.send).not.toHaveBeenCalled()
  expect(state.create).toHaveBeenCalledTimes(1)
})

it("retries a failed send using only its retained invoice ID", async () => {
  state.send.mockRejectedValueOnce(new Error("Send response lost"))
  render(<InvoicesPage />)
  open()
  await selectBooking()
  const form = fill()
  fireEvent.click(form.getByRole("button", { name: "Send invoice" }))
  fireEvent.click(await screen.findByRole("button", { name: "Retry sending" }))
  await waitFor(() => expect(state.send).toHaveBeenCalledTimes(2))
  expect(state.create).toHaveBeenCalledTimes(1)
  expect(state.update).not.toHaveBeenCalled()
  expect(state.read).toHaveBeenCalledTimes(2)
})

it("keeps one frozen request key through an ambiguous creation retry and blocks duplicate clicks", async () => {
  let reject: (error: Error) => void = () => {
    throw new Error("Creation has not started")
  }
  state.create.mockImplementationOnce(
    () =>
      new Promise((_resolve, no) => {
        reject = no
      })
  )
  render(<InvoicesPage />)
  open()
  await selectBooking()
  fill()
  const form = screen.getByRole("form", { name: "Create invoice" })
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(state.create).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText("Title")).toBeDisabled()
  await act(async () => reject(new Error("Response lost")))
  fireEvent.submit(form)
  await waitFor(() => expect(state.send).toHaveBeenCalledTimes(1))
  expect(state.create).toHaveBeenCalledTimes(2)
  expect(state.create.mock.calls[0]?.[0]).toEqual(state.create.mock.calls[1]?.[0])
})

it("opens an authoritative existing paid invoice instead of sending or calling it a new draft", async () => {
  state.read.mockResolvedValue(stored({ status: "paid" }))
  render(<InvoicesPage />)
  open()
  await selectBooking()
  const form = fill()
  fireEvent.click(form.getByRole("button", { name: "Send invoice" }))
  expect(await screen.findByText("This charge already has an invoice (paid).")).toBeVisible()
  expect(screen.getByRole("link", { name: "Open existing invoice" })).toHaveAttribute(
    "href",
    "/deals/invoices/saved"
  )
  expect(state.send).not.toHaveBeenCalled()
  expect(state.update).not.toHaveBeenCalled()
  expect(state.success).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: "Edit draft" })).toBeNull()
})

it("resumes immutable booking charges and preserves tax, discount and notes while explicitly updating and sending", async () => {
  state.contexts = [
    {
      ...context(),
      relatedInvoices: [{ _id: "saved", title: "Extra equipment", status: "draft", total: 2546 }],
    },
  ]
  const draft = stored({
    bookingLink: { type: "rental", id: "rental-booking", purpose: "additional" },
    taxAmount: 123,
    discountAmount: 45,
    notes: "Retained note",
    relatedEntity: { type: "rental", id: "rental-booking" },
  })
  state.resumeDraft = draft
  state.read.mockResolvedValue(draft)
  render(<InvoicesPage />)
  open()
  await selectBooking()
  fireEvent.click(screen.getByRole("button", { name: "Resume draft" }))
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Additional equipment"))
  expect(screen.getByRole("combobox", { name: "Booking" })).toBeDisabled()
  expect(screen.getByText("Existing tax: $1.23")).toBeVisible()
  expect(screen.getByText("Existing discount: $0.45")).toBeVisible()
  const item = within(screen.getByRole("group", { name: "Line item 1" }))
  fireEvent.change(item.getByLabelText("Unit price ($)"), { target: { value: "25.67" } })
  fireEvent.click(screen.getByRole("button", { name: "Send invoice" }))
  await waitFor(() => expect(state.send).toHaveBeenCalledTimes(1))
  expect(state.create).not.toHaveBeenCalled()
  expect(state.update).toHaveBeenCalledWith({
    invoiceId: "saved",
    title: "Additional equipment",
    description: undefined,
    dueDate: undefined,
    lineItems: [{ description: "Extra equipment", quantity: 2, unitAmount: 2567, amount: 5134 }],
    paymentMethods: ["stripe_card", "stripe_ach"],
    taxAmount: 123,
    discountAmount: 45,
    relatedEntity: { type: "rental", id: "rental-booking" },
    notes: "Retained note",
  })
})

it("rejects invalid charges before freezing the form or creating a request key", async () => {
  render(<InvoicesPage />)
  open()
  await selectBooking()
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Additional equipment" } })
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }))
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Add a description, positive quantity and valid dollar price"
  )
  expect(screen.getByLabelText("Title")).toBeEnabled()
  expect(state.create).not.toHaveBeenCalled()
  const form = fill()
  fireEvent.click(form.getByRole("button", { name: "Send invoice" }))
  await waitFor(() => expect(state.send).toHaveBeenCalledTimes(1))
  expect(state.create).toHaveBeenCalledTimes(1)
})
