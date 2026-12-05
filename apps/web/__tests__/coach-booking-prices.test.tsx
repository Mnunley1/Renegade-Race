import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { CoachBookingDialog } from "@/components/coach-booking-dialog"
import type { Id } from "@/lib/convex"

const state = vi.hoisted(() => ({ create: vi.fn(), push: vi.fn() }))
vi.mock("convex/react", () => ({ useMutation: () => state.create }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }))
const base = {
  coachProfileId: "coach" as Id<"coachProfiles">,
  coachName: "Synthetic Coach",
  hourlyRate: 12345,
  halfDayRate: 55025,
  fullDayRate: 90001,
  startDate: new Date(2031, 0, 4),
  endDate: new Date(2031, 0, 4),
  open: true,
  onOpenChange: vi.fn(),
}
const estimate = () => within(screen.getByText("Estimated total").parentElement as HTMLElement)
beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it("shows exact hourly cents and the unchanged two-hour default without creating a booking", () => {
  render(<CoachBookingDialog {...base} />)
  expect(screen.getByRole("button", { name: "Hourly $123.45/hr" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  expect(screen.getByRole("button", { name: "Half-day $550.25" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Full-day $900.01" })).toBeVisible()
  expect(estimate().getByText("$246.90")).toBeVisible()
  expect(screen.getByLabelText("Hours")).toHaveValue("2")
  expect(state.create).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("retains integer-cent rounding for fractional-hour estimates", () => {
  render(<CoachBookingDialog {...base} />)
  fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "2.5" } })
  expect(estimate().getByText("$308.63")).toBeVisible()
  fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "" } })
  expect(estimate().getByText("$0.00")).toBeVisible()
  expect(state.create).not.toHaveBeenCalled()
})

it("updates displayed totals when selecting half-day or full-day without submitting", async () => {
  const user = userEvent.setup()
  render(<CoachBookingDialog {...base} />)
  await user.click(screen.getByRole("button", { name: "Half-day $550.25" }))
  expect(screen.getByRole("button", { name: "Half-day $550.25" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  expect(estimate().getByText("$550.25")).toBeVisible()
  expect(screen.queryByLabelText("Hours")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Full-day $900.01" }))
  expect(estimate().getByText("$900.01")).toBeVisible()
  expect(state.create).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("preserves inclusive multi-day full-day defaults and half-day estimates", async () => {
  const user = userEvent.setup()
  render(<CoachBookingDialog {...base} endDate={new Date(2031, 0, 6)} />)
  expect(screen.getByRole("button", { name: "Hourly $123.45/hr" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Full-day $900.01/day" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  expect(estimate().getByText("$2,700.03")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Half-day $550.25/day" }))
  expect(estimate().getByText("$1,650.75")).toBeVisible()
  expect(state.create).not.toHaveBeenCalled()
})

it("omits absent session rates and preserves the remaining half-day default", () => {
  render(<CoachBookingDialog {...base} fullDayRate={undefined} hourlyRate={undefined} />)
  expect(screen.queryByRole("button", { name: "Hourly $123.45/hr" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Full-day $900.01" })).toBeNull()
  expect(screen.getByRole("button", { name: "Half-day $550.25" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  expect(estimate().getByText("$550.25")).toBeVisible()
  expect(state.create).not.toHaveBeenCalled()
})
