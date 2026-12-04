import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { useLayoutEffect, useRef } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PaidSeatRefundStatus } from "@/components/grid/paid-seat-refund-status"
import type { Id } from "@/lib/convex"

const state = vi.hoisted(() => ({
  ready: true,
  key: "driver-session",
  query: vi.fn(),
  cancel: vi.fn(),
  denied: false,
  data: null as
    | null
    | undefined
    | {
        purchaseId?: string | null
        canCancelDriver?: boolean
        canCancelTeam?: boolean
        plan: null | {
          reason: string
          kind: string
          percentage: number
          entitlementCents: number
          cancelledAt: number
        }
        requestedCents: number
        settledCents: number
        status: string
        attempts: {
          id: string
          status: string
          requestedAmountCents: number
          settledAmountCents: number
          updatedAt: number
        }[]
      },
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({ isReady: state.ready, accountKey: state.key }),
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
  useMutation: () => state.cancel,
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    state.query(getFunctionName(fn), args)
    if (state.denied) throw new Error("Private refund status denied")
    return state.data
  },
}))
const FEE_INCLUDED = /including its disclosed card fee/
const offerId = "offer-1" as Id<"paidSeatOffers">
function refund(status = "pending", settledCents = 0) {
  state.data = {
    plan: {
      reason: "Synthetic cancellation",
      kind: "driver",
      percentage: 50,
      entitlementCents: 5165,
      cancelledAt: 1,
    },
    requestedCents: 5165,
    settledCents,
    status,
    attempts: [
      {
        id: "refund-1",
        status,
        requestedAmountCents: 5165,
        settledAmountCents: settledCents,
        updatedAt: 1,
      },
    ],
  }
}
beforeEach(() => {
  vi.resetAllMocks()
  state.ready = true
  state.key = "driver-session"
  state.denied = false
  state.data = null
  state.cancel.mockResolvedValue("plan-id")
})
afterEach(cleanup)
it("does not query private refund records before account readiness", () => {
  state.ready = false
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(state.query).not.toHaveBeenCalled()
  expect(screen.queryByRole("region", { name: "Full-payment seat refund" })).not.toBeInTheDocument()
})
it("does not invent a refund for an unpaid offer or missing record", () => {
  const page = render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(state.query).toHaveBeenCalledWith("paidSeatFullRefunds:participantStatus", { offerId })
  expect(screen.queryByText("Seat refund")).not.toBeInTheDocument()
  state.data = { plan: null, requestedCents: 0, settledCents: 0, status: "none", attempts: [] }
  page.rerender(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.queryByText("Seat refund")).not.toBeInTheDocument()
})
it("distinguishes pending reimbursement from the policy amount and request", () => {
  refund()
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.getByRole("status")).toHaveTextContent("pending")
  expect(screen.getByText("$0.00")).toBeInTheDocument()
  expect(screen.getAllByText("$51.65")).toHaveLength(2)
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
  expect(screen.queryByRole("link")).not.toBeInTheDocument()
})
it.each([
  "failed",
  "canceled",
  "review",
  "unrecognized",
])("does not claim success for %s", (status) => {
  refund(status)
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.getByText("$0.00")).toBeInTheDocument()
  expect(screen.getByRole("status")).not.toHaveTextContent("provider confirmed")
})
it("shows only provider-confirmed returned cents for a partial refund", () => {
  refund("partial", 1000)
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.getByText("$10.00")).toBeInTheDocument()
  expect(screen.getByRole("status")).toHaveTextContent("Only the returned amount")
  expect(screen.getByText(FEE_INCLUDED)).toBeInTheDocument()
})
it("discards an earlier account's private result when the next account is denied", () => {
  refund("succeeded", 5165)
  const original = vi.spyOn(console, "error").mockImplementation(() => undefined)
  try {
    const page = render(<PaidSeatRefundStatus offerId={offerId} />)
    expect(screen.getByText("Seat refund")).toBeInTheDocument()
    state.key = "unrelated-session"
    state.denied = true
    page.rerender(<PaidSeatRefundStatus offerId={offerId} />)
    expect(screen.getByRole("alert")).toHaveTextContent("unavailable")
    expect(screen.queryByText("Seat refund")).not.toBeInTheDocument()
    expect(screen.queryByText("$51.65")).not.toBeInTheDocument()
  } finally {
    original.mockRestore()
  }
})
it("leaves amounts hidden while a new authenticated query is loading", () => {
  state.data = undefined
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.getByRole("status")).toHaveTextContent("Loading refund status")
  expect(screen.queryByText("$0.00")).not.toBeInTheDocument()
})

it("labels a zero-entitlement cancellation as no refund due, not money returned", () => {
  refund("no_refund_due")
  if (!state.data?.plan) throw new Error("fixture required")
  state.data.plan.entitlementCents = 0
  state.data.plan.percentage = 0
  state.data.requestedCents = 0
  state.data.attempts = []
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.getByRole("status")).toHaveTextContent("No refund is due")
  expect(screen.getByRole("status")).toHaveTextContent("does not mean money was returned")
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
})

const CANCELLATION_CONFIRM = /I understand this cancels this seat/
const CANCELLATION_RECORDED = /Cancellation recorded/
function cancellable(role: "driver" | "team" = "driver") {
  state.data = {
    purchaseId: "purchase-original",
    canCancelDriver: role === "driver",
    canCancelTeam: role === "team",
    plan: null,
    requestedCents: 0,
    settledCents: 0,
    status: "none",
    attempts: [],
  }
}
function confirmCancellation() {
  fireEvent.change(screen.getByLabelText("Reason for cancellation"), {
    target: { value: "Synthetic participant cancellation" },
  })
  fireEvent.click(screen.getByLabelText(CANCELLATION_CONFIRM))
}
it.each([
  "driver",
  "team",
] as const)("allows only the server-authorized %s cancellation with reason and explicit confirmation", async (role) => {
  cancellable(role)
  render(<PaidSeatRefundStatus offerId={offerId} />)
  const button = screen.getByRole("button", { name: "Request cancellation" })
  expect(button).toBeDisabled()
  confirmCancellation()
  fireEvent.click(button)
  await act(async () => {
    await Promise.resolve()
  })
  expect(state.cancel).toHaveBeenCalledExactlyOnceWith({
    purchaseId: "purchase-original",
    kind: role,
    reason: "Synthetic participant cancellation",
  })
  expect(screen.getByText(CANCELLATION_RECORDED)).toHaveTextContent(
    "No refund was issued by this request"
  )
  expect(screen.getByRole("button", { name: "Request cancellation" })).toBeDisabled()
})
it.each([
  { purchaseId: null, canCancelDriver: true, canCancelTeam: false },
  { purchaseId: "purchase-original", canCancelDriver: false, canCancelTeam: false },
])("does not infer cancellation authority from a purchase reference or incomplete capability", (caps) => {
  cancellable()
  if (!state.data) throw new Error("fixture required")
  Object.assign(state.data, caps)
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.queryByRole("button", { name: "Request cancellation" })).not.toBeInTheDocument()
  expect(state.cancel).not.toHaveBeenCalled()
})
it("hides cancellation for an existing immutable plan even if stale capabilities say allowed", () => {
  refund()
  if (!state.data) throw new Error("fixture required")
  Object.assign(state.data, {
    purchaseId: "purchase-original",
    canCancelDriver: true,
    canCancelTeam: true,
  })
  render(<PaidSeatRefundStatus offerId={offerId} />)
  expect(screen.queryByRole("button", { name: "Request cancellation" })).not.toBeInTheDocument()
})
it("lets a dual-authorized participant choose the team role explicitly", async () => {
  cancellable()
  if (!state.data) throw new Error("fixture required")
  state.data.canCancelTeam = true
  render(<PaidSeatRefundStatus offerId={offerId} />)
  fireEvent.change(screen.getByLabelText("Cancellation role"), { target: { value: "team" } })
  confirmCancellation()
  fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(state.cancel).toHaveBeenCalledWith({
    purchaseId: "purchase-original",
    kind: "team",
    reason: "Synthetic participant cancellation",
  })
})
it("blocks synchronous duplicate cancellation requests", async () => {
  let done!: (id: string) => void
  state.cancel.mockReturnValue(
    new Promise<string>((r) => {
      done = r
    })
  )
  cancellable()
  render(<PaidSeatRefundStatus offerId={offerId} />)
  confirmCancellation()
  const button = screen.getByRole("button", { name: "Request cancellation" })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(state.cancel).toHaveBeenCalledTimes(1)
  await act(async () => done("plan-id"))
})
it("does not retry an uncertain cancellation without refreshing server status", async () => {
  state.cancel.mockRejectedValue(new Error("Lost response"))
  cancellable()
  render(<PaidSeatRefundStatus offerId={offerId} />)
  confirmCancellation()
  fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(screen.getByRole("alert")).toHaveTextContent("Refresh this page before trying again")
  expect(screen.getByRole("button", { name: "Request cancellation" })).toBeDisabled()
})
it("discards pending cancellation confirmation and response on account switch", async () => {
  let done!: (id: string) => void
  state.cancel.mockReturnValue(
    new Promise<string>((r) => {
      done = r
    })
  )
  cancellable()
  const page = render(<PaidSeatRefundStatus offerId={offerId} />)
  confirmCancellation()
  fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }))
  state.key = "other-account"
  state.data = {
    purchaseId: null,
    canCancelDriver: false,
    canCancelTeam: false,
    plan: null,
    requestedCents: 0,
    settledCents: 0,
    status: "none",
    attempts: [],
  }
  page.rerender(<PaidSeatRefundStatus offerId={offerId} />)
  await act(async () => done("plan-id"))
  expect(screen.queryByText(CANCELLATION_RECORDED)).not.toBeInTheDocument()
  expect(screen.queryByLabelText("Reason for cancellation")).not.toBeInTheDocument()
})
