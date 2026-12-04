import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FullSeatRefundControls } from "../../admin/components/full-seat-refund-controls"
import { PrepareFullSeatRefund } from "../../admin/components/prepare-full-seat-refund"

const calls = vi.hoisted(() => ({
  refresh: vi.fn(),
  request: vi.fn(),
  resolve: vi.fn(),
  prepare: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useAction: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn).endsWith(":refreshReview") ? calls.refresh : calls.request,
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn).endsWith(":prepareInvalidCapture") ? calls.prepare : calls.resolve,
}))
type Review = ComponentProps<typeof FullSeatRefundControls>["review"]
function fixture(patch: Record<string, unknown> = {}): Review {
  return {
    _id: "full-review",
    revision: 3,
    status: "held",
    evidenceVersion: 4,
    plan: { syncVersion: 4, observationVersion: 4, entitlementCents: 10330 },
    evidence: {
      observedAt: Date.now(),
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 0,
    },
    refunds: [],
    ...patch,
  } as unknown as Review
}
const RETURNED_ONLY = /Only the verified returned amount establishes reimbursement/
const DISPOSITION_CONFIRM = /I verified complete current provider evidence/
const PROCESSED = /Refund request processed/
const READ_ONLY = /read-only and held/
const PREPARE_CONFIRM = /I am preparing a review for the original known capture/
const NO_REFUND_ISSUED = /no refund has been issued/
const submit = "Submit policy refund request"
const approval = /I reviewed the current evidence/
function view(review = fixture()) {
  return render(<FullSeatRefundControls review={review} viewerId="operator" />)
}
function fillNotes() {
  fireEvent.change(screen.getByLabelText("Evidence reference"), {
    target: { value: "restricted-proof" },
  })
  fireEvent.change(screen.getByLabelText("Operator notes"), {
    target: { value: "Verified canonical capture and seller allocation" },
  })
}
beforeEach(() => {
  vi.resetAllMocks()
  calls.refresh.mockResolvedValue(null)
  calls.request.mockResolvedValue(null)
  calls.resolve.mockResolvedValue(null)
  calls.prepare.mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
it("requires explicit request confirmation and sends only immutable case arguments", async () => {
  view()
  expect(screen.getByRole("button", { name: submit })).toBeDisabled()
  fireEvent.click(screen.getByLabelText(approval))
  fireEvent.click(screen.getByRole("button", { name: submit }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(calls.request).toHaveBeenCalledExactlyOnceWith({
    viewerId: "operator",
    reviewId: "full-review",
    expectedRevision: 3,
    confirmed: true,
  })
  expect(calls.resolve).not.toHaveBeenCalled()
  expect(screen.getByText(RETURNED_ONLY)).toBeInTheDocument()
})
it("blocks a synchronous duplicate request before React has rerendered", async () => {
  let done!: () => void
  calls.request.mockReturnValue(
    new Promise<void>((resolve) => {
      done = resolve
    })
  )
  view()
  fireEvent.click(screen.getByLabelText(approval))
  const button = screen.getByRole("button", { name: submit })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(calls.request).toHaveBeenCalledTimes(1)
  await act(async () => done())
})
it.each([
  "requested",
  "pending",
  "review",
])("never requests another refund or closes a %s attempt", (status) => {
  view(fixture({ refunds: [{ status, requestedAmountCents: 10330, settledAmountCents: 0 }] }))
  expect(screen.getByRole("button", { name: submit })).toBeDisabled()
  expect(screen.getByLabelText(approval)).toBeDisabled()
  fillNotes()
  expect(screen.getByRole("button", { name: "Record verified allocation" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Record note and keep held" })).toBeEnabled()
})
it.each([
  { evidence: undefined },
  {
    evidence: {
      observedAt: Date.now() - 61000,
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 0,
    },
  },
  {
    evidence: {
      observedAt: Date.now() + 61000,
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 0,
    },
  },
  {
    evidence: {
      observedAt: Date.now(),
      bindingVerified: false,
      allocationVerifiable: true,
      differenceCents: 0,
    },
  },
  {
    evidence: {
      observedAt: Date.now(),
      bindingVerified: true,
      allocationVerifiable: false,
      differenceCents: 0,
    },
  },
  {
    evidence: {
      observedAt: Date.now(),
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 1,
    },
  },
  {
    evidence: {
      observedAt: Date.now(),
      bindingVerified: true,
      allocationVerifiable: true,
      differenceCents: 0,
      verificationError: "Provider evidence incomplete",
    },
  },
  { evidenceVersion: 2 },
  { plan: { syncVersion: 5, observationVersion: 4, entitlementCents: 10330 } },
])("requires fresh current balanced evidence before request or closing", (patch) => {
  view(fixture(patch))
  expect(screen.getByRole("button", { name: submit })).toBeDisabled()
  fillNotes()
  expect(screen.getByRole("button", { name: "Clear preparation review" })).toBeDisabled()
})
it("expires an acknowledged decision without extending provider evidence", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-04T15:00:00Z"))
  view()
  fireEvent.click(screen.getByLabelText(approval))
  expect(screen.getByRole("button", { name: submit })).toBeEnabled()
  act(() => vi.advanceTimersByTime(61000))
  expect(screen.getByRole("button", { name: submit })).toBeDisabled()
})
it("records a note without representing a failed refund as reimbursed or clearing holds", async () => {
  view(
    fixture({ refunds: [{ status: "failed", requestedAmountCents: 10330, settledAmountCents: 0 }] })
  )
  fillNotes()
  fireEvent.click(screen.getByRole("button", { name: "Record note and keep held" }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(calls.resolve).toHaveBeenCalledExactlyOnceWith({
    viewerId: "operator",
    reviewId: "full-review",
    expectedRevision: 3,
    disposition: "keep_held",
    evidenceRef: "restricted-proof",
    notes: "Verified canonical capture and seller allocation",
  })
  expect(calls.request).not.toHaveBeenCalled()
  expect(screen.getByText("Operator note recorded; review remains held.")).toBeInTheDocument()
})
it("requires separate explicit disposition confirmation, even with a successful customer refund", async () => {
  view(
    fixture({
      refunds: [{ status: "succeeded", requestedAmountCents: 10330, settledAmountCents: 10330 }],
    })
  )
  fillNotes()
  expect(screen.getByRole("button", { name: "Record verified allocation" })).toBeDisabled()
  fireEvent.click(screen.getByLabelText(DISPOSITION_CONFIRM))
  fireEvent.click(screen.getByRole("button", { name: "Record verified allocation" }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(calls.resolve).toHaveBeenCalledWith(
    expect.objectContaining({ disposition: "allocation_verified", expectedRevision: 3 })
  )
  expect(calls.request).not.toHaveBeenCalled()
})
it("preserves uncertainty after a provider request error", async () => {
  calls.request.mockRejectedValue(new Error("Lost response"))
  view()
  fireEvent.click(screen.getByLabelText(approval))
  fireEvent.click(screen.getByRole("button", { name: submit }))
  await act(async () => {
    await Promise.resolve()
  })
  expect(screen.getByRole("alert")).toHaveTextContent("Refund outcome is unconfirmed")
  expect(screen.getByRole("alert")).toHaveTextContent("Refresh this same case")
  expect(screen.getByRole("button", { name: submit })).toBeDisabled()
})
it("does not show an old account's late request response after session remount", async () => {
  let done!: () => void
  calls.request.mockReturnValue(
    new Promise<void>((r) => {
      done = r
    })
  )
  const review = fixture(),
    page = render(
      <FullSeatRefundControls key="first-session" review={review} viewerId="operator" />
    )
  fireEvent.click(screen.getByLabelText(approval))
  fireEvent.click(screen.getByRole("button", { name: submit }))
  page.rerender(
    <FullSeatRefundControls key="new-session" review={review} viewerId="other-operator" />
  )
  await act(async () => done())
  expect(screen.queryByText(PROCESSED)).not.toBeInTheDocument()
  expect(screen.getByLabelText(approval)).not.toBeChecked()
})
it("does not expose an executable preparation form for an unmatched capture", () => {
  render(
    <PrepareFullSeatRefund
      capture={
        { _id: "capture", reason: "Unknown" } as ComponentProps<
          typeof PrepareFullSeatRefund
        >["capture"]
      }
      viewerId="operator"
    />
  )
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
  expect(screen.getByText(READ_ONLY)).toBeInTheDocument()
})
it("prepares only a known original capture plan, without requesting a refund", async () => {
  render(
    <PrepareFullSeatRefund
      capture={
        {
          _id: "capture",
          attemptId: "original-attempt",
          paymentIntentId: "pi_original",
          reason: "Late capture",
        } as ComponentProps<typeof PrepareFullSeatRefund>["capture"]
      }
      viewerId="operator"
    />
  )
  const button = screen.getByRole("button", { name: "Prepare full-refund review" })
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByLabelText("Reason for full-refund review"), {
    target: { value: "Verified late capture needs full refund review" },
  })
  fireEvent.click(screen.getByLabelText(PREPARE_CONFIRM))
  fireEvent.click(button)
  await act(async () => {
    await Promise.resolve()
  })
  expect(calls.prepare).toHaveBeenCalledExactlyOnceWith({
    viewerId: "operator",
    paymentReviewId: "capture",
    reason: "Verified late capture needs full refund review",
  })
  expect(calls.request).not.toHaveBeenCalled()
  expect(screen.getByText(NO_REFUND_ISSUED)).toBeInTheDocument()
})
