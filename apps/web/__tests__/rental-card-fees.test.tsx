import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import PayPage from "@/app/checkout/pay/page"

const state = vi.hoisted(() => ({
  create: vi.fn(),
  confirm: vi.fn(),
  submit: vi.fn(),
  push: vi.fn(),
  elements: vi.fn(),
}))
const stripe = { confirmPayment: state.confirm }
const elements = { submit: state.submit }
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: { id: "renter" } }),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("reservationId=booking"),
  useRouter: () => ({ push: state.push }),
}))
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => Promise.resolve(null) }))
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => {
    state.elements()
    return children
  },
  PaymentElement: () => <div>Mock card entry</div>,
  useStripe: () => stripe,
  useElements: () => elements,
}))
const booking = {
  _id: "booking",
  renterId: "renter",
  ownerId: "owner",
  vehicleId: "vehicle",
  startDate: "2099-01-04",
  endDate: "2099-01-04",
  status: "approved",
  paymentStatus: "pending",
  approvedAt: Date.now(),
  quoteVersion: 1,
  totalAmount: 10000,
  dailyRate: 10000,
  totalDays: 1,
  addOns: [],
  vehicle: { year: 2026, make: "Synthetic", model: "Track car", images: [] },
}
vi.mock("convex/react", () => ({ useQuery: () => booking, useAction: () => state.create }))
beforeEach(() => {
  vi.clearAllMocks()
  state.create.mockResolvedValue({
    amount: 10000,
    processingFee: 330,
    chargeAmount: 10330,
    clientSecret: "synthetic_secret",
  })
  state.submit.mockResolvedValue({})
  state.confirm.mockResolvedValue({})
})
afterEach(cleanup)
it("shows the full server-quoted fee and total before any card confirmation", async () => {
  render(<PayPage />)
  expect(await screen.findByRole("button", { name: "Pay $103.30" })).toBeEnabled()
  expect(screen.getAllByText("$3.30")).toHaveLength(2)
  expect(screen.getAllByText("$103.30").length).toBeGreaterThan(0)
  expect(screen.queryByRole("button", { name: "Pay $100.00" })).toBeNull()
  expect(state.create).toHaveBeenCalledExactlyOnceWith({ reservationId: "booking", amount: 10000 })
  expect(state.confirm).not.toHaveBeenCalled()
})
it.each([
  { processingFee: undefined, chargeAmount: 10330, clientSecret: "synthetic" },
  { processingFee: 330, chargeAmount: 10329, clientSecret: "synthetic" },
  { processingFee: 0, chargeAmount: 10000, clientSecret: "synthetic" },
  { processingFee: -1, chargeAmount: 9999, clientSecret: "synthetic" },
  { amount: 9999, processingFee: 330, chargeAmount: 10330, clientSecret: "synthetic" },
  { processingFee: 330, chargeAmount: 10330, clientSecret: "" },
])("never mounts card confirmation for inconsistent fee quote %j", async (result) => {
  state.create.mockResolvedValue(result)
  render(<PayPage />)
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified")
  expect(screen.queryByText("Mock card entry")).toBeNull()
  expect(state.elements).not.toHaveBeenCalled()
  expect(state.confirm).not.toHaveBeenCalled()
  expect(state.create).toHaveBeenCalledTimes(1)
})
it("keeps the fee and total pending instead of showing a fee-free checkout", async () => {
  let finish!: (value: unknown) => void
  state.create.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  render(<PayPage />)
  expect(screen.getAllByText("Calculating…")).toHaveLength(2)
  expect(screen.queryByText("Mock card entry")).toBeNull()
  await act(async () =>
    finish({ amount: 10000, processingFee: 330, chargeAmount: 10330, clientSecret: "synthetic" })
  )
  expect(await screen.findByRole("button", { name: "Pay $103.30" })).toBeEnabled()
})
it("submits only one confirmation for repeated clicks while the card form is pending", async () => {
  let finish!: (value: unknown) => void
  state.submit.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  render(<PayPage />)
  const pay = await screen.findByRole("button", { name: "Pay $103.30" })
  const form = pay.closest("form")
  if (!form) throw new Error("Payment form missing")
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(state.submit).toHaveBeenCalledTimes(1)
  expect(state.confirm).not.toHaveBeenCalled()
  await act(async () => finish({}))
  await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
  expect(state.confirm).toHaveBeenCalledWith({
    elements,
    confirmParams: { return_url: "http://localhost:3000/checkout/success?reservationId=booking" },
    redirect: "if_required",
  })
  expect(state.push).toHaveBeenCalledExactlyOnceWith("/checkout/success?reservationId=booking")
})
