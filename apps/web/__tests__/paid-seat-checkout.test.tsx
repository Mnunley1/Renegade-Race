import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { useLayoutEffect, useRef } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PaidSeatCheckout } from "@/components/grid/paid-seat-checkout"
import type { Id } from "@/lib/convex"

type Status = {
  quote: { priceCents: number; cardFeeCents: number; totalCents: number } | null
  status: string
  message: string
  canStart: boolean
  canRecover: boolean
  attemptId: string | null
  expiresAt: number | null
}
const state = vi.hoisted(() => ({
  ready: true,
  loading: false,
  key: "driver-session",
  data: undefined as Status | undefined,
  failQuery: false,
  query: vi.fn(),
  start: vi.fn(),
  recover: vi.fn(),
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({ isReady: state.ready, isLoading: state.loading, accountKey: state.key }),
  useAccountActivity: () => {
    const active = useRef(true)
    useLayoutEffect(() => {
      active.current = true
      return () => {
        active.current = false
      }
    }, [])
    return () => active.current
  },
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    state.query(getFunctionName(fn), args)
    if (state.failQuery) throw new Error("Private status denied")
    return state.data
  },
  useAction: (fn: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(fn)
    if (name === "paidSeatCheckout:start") return state.start
    if (name === "paidSeatCheckout:recover") return state.recover
    throw new Error(`Unexpected action ${name}`)
  },
}))
const offerId = "offer-1" as Id<"paidSeatOffers">
const props = { offerId, expectedRevision: 3 }
const quote = { priceCents: 10000, cardFeeCents: 330, totalCents: 10330 }
const startButton = "Continue to full-payment Checkout"
const validUrl = "https://checkout.stripe.com/c/pay/cs_test_Synthetic"
function ready() {
  state.data = {
    quote,
    status: "ready",
    message: "Full payment is available.",
    canStart: true,
    canRecover: false,
    attemptId: null,
    expiresAt: Date.now() + 60_000,
  }
}
function open() {
  ready()
  if (!state.data) throw new Error("Missing test status")
  state.data = { ...state.data, status: "open", canRecover: true, attemptId: "attempt-1" }
}
beforeEach(() => {
  vi.resetAllMocks()
  state.ready = true
  state.loading = false
  state.key = "driver-session"
  state.failQuery = false
  state.data = {
    quote,
    status: "requires_agreement",
    message: "Both signatures and checkout release are required.",
    canStart: false,
    canRecover: false,
    attemptId: null,
    expiresAt: null,
  }
  state.start.mockResolvedValue({
    attemptId: "attempt-1",
    status: "open",
    checkoutUrl: validUrl,
    expiresAt: Date.now() + 60_000,
  })
  state.recover.mockResolvedValue({ attemptId: "attempt-1", status: "processing" })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("waits for authenticated account readiness without querying private payment data", () => {
  state.ready = false
  state.loading = true
  const page = render(<PaidSeatCheckout {...props} />)
  expect(screen.getByText("Connecting to seat payment status…")).toBeInTheDocument()
  expect(state.query).not.toHaveBeenCalled()
  state.loading = false
  page.rerender(<PaidSeatCheckout {...props} />)
  expect(
    screen.getByText("Sign in with the driver account to review seat payment status.")
  ).toBeInTheDocument()
  expect(screen.queryByText("$103.30")).not.toBeInTheDocument()
})
it("shows the disclosed full quote while keeping unsigned offers unavailable", () => {
  render(<PaidSeatCheckout {...props} />)
  expect(state.query).toHaveBeenCalledWith("paidSeatPayments:status", { offerId })
  expect(screen.getByText("$100.00")).toBeInTheDocument()
  expect(screen.getByText("$3.30")).toBeInTheDocument()
  expect(screen.getByText("$103.30")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Checkout unavailable" })).toBeDisabled()
  expect(screen.queryByRole("button", { name: startButton })).not.toBeInTheDocument()
  expect(state.start).not.toHaveBeenCalled()
})
it("distinguishes loading status from permission to pay", () => {
  state.data = undefined
  render(<PaidSeatCheckout {...props} />)
  expect(screen.getByText("Loading seat payment status…")).toBeInTheDocument()
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
})
it("sends only the offer and expected revision, then waits for the server-bound attempt before exposing Checkout", async () => {
  ready()
  const page = render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: startButton }))
    await Promise.resolve()
  })
  expect(state.start).toHaveBeenCalledWith({ offerId, expectedRevision: 3 })
  expect(
    screen.queryByRole("link", { name: "Continue to secure Checkout" })
  ).not.toBeInTheDocument()
  open()
  page.rerender(<PaidSeatCheckout {...props} />)
  expect(screen.getByRole("link", { name: "Continue to secure Checkout" })).toHaveAttribute(
    "href",
    validUrl
  )
  expect(screen.queryByRole("button", { name: "Resume secure Checkout" })).not.toBeInTheDocument()
  expect(screen.queryByText("Payment confirmed by the server")).not.toBeInTheDocument()
})
it("blocks duplicate create and recovery submissions while a request is in flight", async () => {
  ready()
  let complete: (value: unknown) => void = (_result) => {
    throw new Error("Test request did not start")
  }
  state.start.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  render(<PaidSeatCheckout {...props} />)
  const button = screen.getByRole("button", { name: startButton })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(state.start).toHaveBeenCalledTimes(1)
  expect(screen.getByRole("button", { name: "Checking Checkout…" })).toBeDisabled()
  await act(async () => {
    complete({ attemptId: "attempt-1", status: "processing" })
    await Promise.resolve()
  })
})
it("recovers only the server-selected attempt and does not infer success from an action response", async () => {
  open()
  state.recover.mockResolvedValueOnce({ attemptId: "attempt-1", status: "paid" })
  render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check payment status" }))
    await Promise.resolve()
  })
  expect(state.recover).toHaveBeenCalledWith({ offerId, attemptId: "attempt-1" })
  expect(state.start).not.toHaveBeenCalled()
  expect(screen.queryByText("Payment confirmed by the server")).not.toBeInTheDocument()
  expect(
    screen.getByText("Payment status checked. The current server status is shown below.")
  ).toBeInTheDocument()
})
it.each([
  "processing",
  "creating",
  "review",
  "requires_agreement",
  "unavailable",
])("does not offer a second payment in %s", (status) => {
  open()
  if (!state.data) throw new Error("Missing test status")
  state.data = { ...state.data, status, canStart: true, message: "Follow the server's next step." }
  render(<PaidSeatCheckout {...props} />)
  expect(screen.getByRole("button", { name: "Checkout unavailable" })).toBeDisabled()
  expect(screen.queryByRole("button", { name: "Resume secure Checkout" })).not.toBeInTheDocument()
})
it("shows confirmed only from the subscribed paid state and exposes no new payment", () => {
  open()
  if (!state.data) throw new Error("Missing test status")
  state.data = {
    ...state.data,
    status: "paid",
    canStart: false,
    canRecover: false,
    message: "Your server-verified purchase is confirmed.",
  }
  render(<PaidSeatCheckout {...props} />)
  expect(screen.getByText("Payment confirmed by the server")).toBeInTheDocument()
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
})
it.each([
  "https://checkout.stripe.com.evil.example/pay",
  "http://checkout.stripe.com/pay",
  "https://user:password@checkout.stripe.com/pay",
  "https://checkout.stripe.com:8443/pay",
  "https://checkout.stripe.com:443/pay",
  "javascript:alert(1)",
])("refuses an unsafe returned payment URL: %s", async (checkoutUrl) => {
  open()
  state.start.mockResolvedValueOnce({
    attemptId: "attempt-1",
    status: "open",
    checkoutUrl,
    expiresAt: Date.now() + 60_000,
  })
  render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Resume secure Checkout" }))
    await Promise.resolve()
  })
  expect(screen.getByRole("alert")).toHaveTextContent("A valid Checkout link is unavailable")
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
})
it("removes a returned Checkout link at its deadline", async () => {
  vi.useFakeTimers()
  open()
  state.start.mockResolvedValueOnce({
    attemptId: "attempt-1",
    status: "open",
    checkoutUrl: validUrl,
    expiresAt: Date.now() + 1000,
  })
  render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Resume secure Checkout" }))
    await Promise.resolve()
  })
  expect(screen.getByRole("link", { name: "Continue to secure Checkout" })).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
  expect(
    screen.getByText("The Checkout link has expired. Check payment status before trying again.")
  ).toBeInTheDocument()
})
it("ignores old-session responses and clears a returned link when the account changes", async () => {
  open()
  let complete: (value: unknown) => void = (_result) => {
    throw new Error("Test request did not start")
  }
  state.start.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  const page = render(<PaidSeatCheckout {...props} />)
  fireEvent.click(screen.getByRole("button", { name: "Resume secure Checkout" }))
  state.key = "other-driver-session"
  state.data = {
    quote: null,
    status: "unavailable",
    message: "No payable offer.",
    canStart: false,
    canRecover: false,
    attemptId: null,
    expiresAt: null,
  }
  page.rerender(<PaidSeatCheckout {...props} />)
  await act(async () => {
    complete({
      attemptId: "attempt-1",
      status: "open",
      checkoutUrl: validUrl,
      expiresAt: Date.now() + 60_000,
    })
    await Promise.resolve()
  })
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
  expect(screen.queryByText("$103.30")).not.toBeInTheDocument()
  expect(screen.getByText("No payable offer.")).toBeInTheDocument()
})
it("keeps failed recovery retryable without exposing provider error contents", async () => {
  open()
  state.recover.mockRejectedValueOnce(new Error("private provider diagnostic"))
  render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check payment status" }))
    await Promise.resolve()
  })
  expect(screen.getByRole("alert")).toHaveTextContent("Check payment status before trying again")
  expect(screen.queryByText("private provider diagnostic")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Check payment status" })).toBeEnabled()
})
it("retries a query error within the same account without starting payment", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {
    /* Expected React error boundary diagnostic. */
  })
  state.failQuery = true
  render(<PaidSeatCheckout {...props} />)
  expect(screen.getByRole("alert")).toHaveTextContent("Seat payment status is unavailable")
  state.failQuery = false
  fireEvent.click(screen.getByRole("button", { name: "Try payment status again" }))
  expect(screen.getByText("Both signatures and checkout release are required.")).toBeInTheDocument()
  expect(state.start).not.toHaveBeenCalled()
  consoleError.mockRestore()
})

it("prevents recovery and create from running concurrently", async () => {
  open()
  let complete: (value: unknown) => void = (_result) => {
    throw new Error("Test request did not start")
  }
  state.recover.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  render(<PaidSeatCheckout {...props} />)
  fireEvent.click(screen.getByRole("button", { name: "Check payment status" }))
  fireEvent.click(screen.getByRole("button", { name: "Checking Checkout…" }))
  fireEvent.click(screen.getByRole("button", { name: "Checking payment…" }))
  expect(state.recover).toHaveBeenCalledTimes(1)
  expect(state.start).not.toHaveBeenCalled()
  await act(async () => {
    complete({ attemptId: "attempt-1", status: "processing" })
    await Promise.resolve()
  })
})

it("hides an issued link immediately when the server removes payment permission", async () => {
  open()
  const page = render(<PaidSeatCheckout {...props} />)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Resume secure Checkout" }))
    await Promise.resolve()
  })
  expect(screen.getByRole("link", { name: "Continue to secure Checkout" })).toBeInTheDocument()
  if (!state.data) throw new Error("Missing test status")
  state.data = { ...state.data, canStart: false, message: "Payout destination is held." }
  page.rerender(<PaidSeatCheckout {...props} />)
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Checkout unavailable" })).toBeDisabled()
})
