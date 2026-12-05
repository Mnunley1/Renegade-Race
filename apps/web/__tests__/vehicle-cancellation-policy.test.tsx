import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { VehicleCancellationPolicy } from "@/components/vehicle-cancellation-policy"

const processingTimePromise = /business days/

afterEach(cleanup)

it("discloses moderate timing for listings without a configured policy", () => {
  render(<VehicleCancellationPolicy />)
  const policy = screen.getByRole("region", { name: "Cancellation policy" })
  expect(within(policy).getByText("Moderate")).toBeInTheDocument()
  expect(within(policy).getByText("7+ calendar days before pickup")).toBeInTheDocument()
  expect(within(policy).getByText("2–6 calendar days before pickup")).toBeInTheDocument()
  expect(within(policy).getByText("Fewer than 2 calendar days before pickup")).toBeInTheDocument()
  expect(within(policy).getByText("100% refund")).toBeInTheDocument()
  expect(within(policy).getByText("50% refund")).toBeInTheDocument()
  expect(within(policy).getByText("0% refund")).toBeInTheDocument()
})

it("shows the configured strict policy rather than the old generic moderate tiers", () => {
  render(<VehicleCancellationPolicy policy="strict" />)
  expect(screen.getByText("Strict")).toBeInTheDocument()
  expect(screen.getByText("14+ calendar days before pickup")).toBeInTheDocument()
  expect(screen.getByText("7–13 calendar days before pickup")).toBeInTheDocument()
  expect(screen.getByText("Fewer than 7 calendar days before pickup")).toBeInTheDocument()
  expect(screen.queryByText("2–6 calendar days before pickup")).toBeNull()
})

it("shows the flexible same-day partial refund without inventing a zero-refund tier", () => {
  render(<VehicleCancellationPolicy policy="flexible" />)
  expect(screen.getByText("Flexible")).toBeInTheDocument()
  expect(screen.getByText("1+ calendar days before pickup")).toBeInTheDocument()
  expect(screen.getByText("On the pickup date or later")).toBeInTheDocument()
  expect(screen.getByText("50% refund")).toBeInTheDocument()
  expect(screen.queryByText("0% refund")).toBeNull()
  expect(screen.queryByText(processingTimePromise)).toBeNull()
})
