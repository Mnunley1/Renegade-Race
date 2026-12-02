import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import PayCoachingPage from "@/app/checkout/pay-coaching/page"

const mock = vi.hoisted(() => ({
  userId: "renter" as string | null,
  params: "bookingId=booking-1",
  fetch: vi.fn(),
  create: vi.fn(),
  push: vi.fn(),
  error: vi.fn(),
}))
const finalTotalCopy = /Review the final total/
const router = { push: mock.push }
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    isSignedIn: !!mock.userId,
    user: mock.userId ? { id: mock.userId } : null,
  }),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(mock.params),
}))
vi.mock("convex/react", () => ({
  useAction: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn) === "coachingPayments:getBookingForCheckout" ? mock.fetch : mock.create,
}))
vi.mock("@/lib/error-handler", () => ({ handleErrorWithContext: mock.error }))
const summary = {
  coachName: "Coach",
  coachProfileId: "coach-1",
  sessionLabel: "1-hour session",
  startDate: "2030-01-01",
  endDate: "2030-01-01",
  totalAmount: 12345,
  processingFee: 400,
  chargeAmount: 12745,
  cardFeeQuoteVersion: 1 as const,
}
beforeEach(() => {
  vi.resetAllMocks()
  mock.userId = "renter"
  mock.params = "bookingId=booking-1"
  mock.fetch.mockResolvedValue(summary)
  mock.create.mockResolvedValue({ url: null })
})
afterEach(cleanup)
it("shows the exact subtotal, processing fee and full payable total before starting checkout", async () => {
  render(<PayCoachingPage />)
  const button = await screen.findByRole("button", { name: "Continue to payment · $127.45" })
  expect(screen.getByText("$123.45")).toBeVisible()
  expect(screen.getByText("$4.00")).toBeVisible()
  expect(screen.getByText("Card processing fee")).toBeVisible()
  expect(mock.create).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() =>
    expect(mock.create).toHaveBeenCalledWith({
      bookingId: "booking-1",
      expectedChargeAmount: 12745,
    })
  )
})
it("keeps the preview compatible with a backend that has not added fee quotes", async () => {
  const { processingFee, chargeAmount, cardFeeQuoteVersion, ...legacy } = summary
  mock.fetch.mockResolvedValue(legacy)
  render(<PayCoachingPage />)
  fireEvent.click(await screen.findByRole("button", { name: "Continue to payment · $127.45" }))
  await waitFor(() => expect(mock.create).toHaveBeenCalledWith({ bookingId: "booking-1" }))
  expect(screen.getByText("$4.00")).toBeVisible()
  expect(screen.getByText(finalTotalCopy)).toBeVisible()
})
it("suppresses duplicate checkout clicks and reports a stale price failure", async () => {
  let fail: (e: Error) => void = () => undefined
  mock.create.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      })
  )
  render(<PayCoachingPage />)
  const button = await screen.findByRole("button", { name: "Continue to payment · $127.45" })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(mock.create).toHaveBeenCalledTimes(1)
  expect(button).toBeDisabled()
  await act(async () => fail(new Error("PRICE_CHANGED: Refresh the booking price")))
  expect(mock.error).toHaveBeenCalledTimes(1)
  expect(button).toBeEnabled()
})
it("discards a quote that resolves after the renter changes", async () => {
  let resolve: (value: typeof summary) => void = () => undefined
  mock.fetch.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const view = render(<PayCoachingPage />)
  mock.userId = "another-renter"
  mock.fetch.mockResolvedValueOnce(null)
  view.rerender(<PayCoachingPage />)
  await screen.findByText("This booking couldn't be loaded")
  await act(async () => resolve(summary))
  expect(
    screen.queryByRole("button", { name: "Continue to payment · $127.45" })
  ).not.toBeInTheDocument()
  expect(mock.create).not.toHaveBeenCalled()
})
it("redirects a signed-out visitor without loading private booking details", async () => {
  mock.userId = null
  render(<PayCoachingPage />)
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith(expect.stringContaining("/sign-in?")))
  expect(mock.fetch).not.toHaveBeenCalled()
  expect(mock.create).not.toHaveBeenCalled()
})

it.each([
  ["missing total", { chargeAmount: undefined }],
  ["missing fee", { processingFee: undefined }],
  ["inconsistent sum", { processingFee: 399 }],
  ["not a number", { chargeAmount: Number.NaN }],
  ["unsafe total", { chargeAmount: Number.MAX_SAFE_INTEGER + 1 }],
  ["fractional fee", { processingFee: 400.5 }],
  ["negative fee", { processingFee: -400 }],
  ["zero fee on positive subtotal", { processingFee: 0, chargeAmount: 12345 }],
  ["unsupported version", { cardFeeQuoteVersion: 2 }],
  ["wrong booking", { bookingId: "another-booking" }],
])("blocks malformed server quote: %s", async (_name, change) => {
  mock.fetch.mockResolvedValue({ ...summary, ...change })
  render(<PayCoachingPage />)
  expect(
    await screen.findByText(
      "This payment quote could not be verified. Refresh the page before continuing."
    )
  ).toBeVisible()
  expect(
    screen.queryByRole("button", { name: "Continue to payment · $127.45" })
  ).not.toBeInTheDocument()
  expect(mock.create).not.toHaveBeenCalled()
})
