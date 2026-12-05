import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HostDashboardPage from "@/app/host/dashboard/page"
import type { PayoutRecoveryStatus } from "@/components/payout-recovery"

const RECOVERY_LINK = /Finish payment setup|View payment setup/
const LEGACY_SETUP = /Set up payouts|Continue Setup|Manage account/i
const CHECKING = /Checking payment setup|Checking.*payout|Checking.*Stripe/i
const EARNINGS = /^(Total |Your )?earnings$/i
const PRIVATE_ERROR = /private provider detail/
const NO_PENDING =
  /No pending requests|No rental requests awaiting|No requests awaiting|No requests to review/i
const CONFIRMED_TOTAL_DESCRIPTION = /before fees|not.*payout|not.*earnings/i
const state = vi.hoisted(() => ({
  userId: "synthetic-host" as string | null,
  sessionId: "session-a",
  loaded: true,
  convexLoading: false,
  convexAuthenticated: true,
  recovery: undefined as PayoutRecoveryStatus | null | undefined,
  vehicles: [] as Record<string, unknown>[],
  pending: [] as Record<string, unknown>[],
  confirmed: [] as Record<string, unknown>[],
  reviewStats: { averageRating: 4.8, totalReviews: 7 } as
    | { averageRating: number; totalReviews: number }
    | undefined,
  analytics: [{ totalViews: 123, totalShares: 12, favoriteCount: 8 }] as
    | { totalViews: number; totalShares: number; favoriteCount: number }[]
    | undefined,
  query: vi.fn(),
  legacyStatus: vi.fn(),
  legacyRefresh: vi.fn(),
  legacyStart: vi.fn(),
  legacyDashboard: vi.fn(),
  otherAction: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  getToken: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    user: state.userId ? { id: state.userId, firstName: "Synthetic" } : null,
    isLoaded: state.loaded,
    isSignedIn: !!state.userId,
  }),
  useAuth: () => ({
    userId: state.userId,
    sessionId: state.userId ? state.sessionId : null,
    isLoaded: state.loaded,
    isSignedIn: !!state.userId,
    getToken: state.getToken,
  }),
  useReverification: (fn: () => Promise<unknown>) => fn,
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: state.push, replace: state.replace }),
}))
vi.mock("next/image", () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    quality: _quality,
    ...props
  }: ComponentProps<"img"> & { fill?: boolean; priority?: boolean; quality?: number }) => (
    <img {...props} alt={props.alt ?? ""} />
  ),
}))
vi.mock("@/components/host-onboarding-checklist", () => ({ HostOnboardingChecklist: () => null }))
vi.mock("@/lib/error-handler", () => ({ handleError: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isLoading: state.convexLoading,
    isAuthenticated: state.convexAuthenticated,
  }),
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    switch (name) {
      case "payoutRecovery:getMyStatus":
        return state.recovery
      case "users:getHostOnboardingStatus":
        return { status: "completed" }
      case "users:getMyPlatformFee":
        return { isEarlyAdopter: true, platformFeeCapPercentage: 3, effectiveFeePercentage: 2 }
      case "vehicles:getByOwner":
        return state.vehicles
      case "reservations:getPendingForOwner":
        return state.pending
      case "reservations:getConfirmedForOwner":
        return state.confirmed
      case "reviews:getUserStats":
        return state.reviewStats
      case "vehicleAnalytics:getAllVehicleAnalytics":
        return state.analytics
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
  useAction: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "stripe:getConnectAccountStatus":
        return state.legacyStatus
      case "stripe:refreshConnectAccountStatus":
        return state.legacyRefresh
      case "stripe:createConnectAccount":
        return state.legacyStart
      case "stripe:createConnectLoginLink":
        return state.legacyDashboard
      default:
        return state.otherAction
    }
  },
}))
const held: PayoutRecoveryStatus = {
  state: "held",
  canStart: true,
  canContinue: false,
  message: "Your payment setup needs verification.",
}
const progress: PayoutRecoveryStatus = {
  state: "setup_in_progress",
  canStart: false,
  canContinue: true,
  message: "Continue Stripe setup.",
}
const ready: PayoutRecoveryStatus = {
  state: "ready_for_review",
  canStart: false,
  canContinue: false,
  message: "Setup ready for review.",
}
function dateKey(offset: number) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}
function reservation(id: string, startOffset: number, endOffset: number, amount: number) {
  return {
    _id: id,
    vehicleId: "car",
    status: "confirmed",
    startDate: dateKey(startOffset),
    endDate: dateKey(endOffset),
    totalAmount: amount,
    createdAt: Date.now(),
    renter: { name: `Renter ${id}` },
    vehicle: { year: 2026, make: "BMW", model: `M3 ${id}`, images: [] },
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  state.userId = "synthetic-host"
  state.sessionId = "session-a"
  state.loaded = true
  state.convexLoading = false
  state.convexAuthenticated = true
  state.recovery = held
  state.vehicles = []
  state.pending = []
  state.confirmed = []
  state.reviewStats = { averageRating: 4.8, totalReviews: 7 }
  state.analytics = [{ totalViews: 123, totalShares: 12, favoriteCount: 8 }]
  state.legacyRefresh.mockReset().mockResolvedValue({ success: true })
  state.legacyStatus.mockReset().mockResolvedValue({ hasAccount: false, isComplete: false })
  state.legacyStart.mockReset().mockResolvedValue({})
  state.legacyDashboard.mockReset().mockResolvedValue({})
})
afterEach(cleanup)

it.each([
  held,
  progress,
  ready,
])("keeps $state recovery ahead of legacy payout status and setup", (recovery) => {
  state.recovery = recovery
  render(<HostDashboardPage />)
  expect(screen.getByRole("heading", { name: "Hosting dashboard", level: 1 })).toBeVisible()
  for (const link of screen.getAllByRole("link", { name: RECOVERY_LINK })) {
    expect(link).toHaveAttribute("href", "/host/onboarding/payout")
  }
  expect(screen.queryByRole("button", { name: LEGACY_SETUP })).toBeNull()
  expect(screen.queryByRole("button", { name: "Open Stripe dashboard" })).toBeNull()
  expect(state.legacyRefresh).not.toHaveBeenCalled()
  expect(state.legacyStatus).not.toHaveBeenCalled()
  expect(state.legacyStart).not.toHaveBeenCalled()
  expect(state.legacyDashboard).not.toHaveBeenCalled()
  expect(state.otherAction).not.toHaveBeenCalled()
})

it("waits for recovery lookup instead of exposing the legacy provider flow", () => {
  state.recovery = undefined
  render(<HostDashboardPage />)
  expect(screen.getByText("Loading dashboard data...")).toBeVisible()
  expect(screen.queryByRole("button", { name: LEGACY_SETUP })).toBeNull()
  expect(state.legacyRefresh).not.toHaveBeenCalled()
  expect(state.legacyStatus).not.toHaveBeenCalled()
  expect(state.legacyStart).not.toHaveBeenCalled()
})

it("keeps legacy checking separate from an unconfigured account and never starts onboarding on view", async () => {
  state.recovery = null
  state.legacyStatus.mockReturnValue(
    new Promise(() => {
      /* Intentionally pending to verify checking UI. */
    })
  )
  render(<HostDashboardPage />)
  await waitFor(() =>
    expect(state.legacyStatus).toHaveBeenCalledWith({ ownerId: "synthetic-host" })
  )
  expect(screen.getByText(CHECKING)).toBeVisible()
  expect(screen.queryByText("Not set up")).toBeNull()
  expect(state.legacyRefresh).toHaveBeenCalledWith({ ownerId: "synthetic-host" })
  expect(state.legacyStart).not.toHaveBeenCalled()
  expect(state.legacyDashboard).not.toHaveBeenCalled()
})

it("shows a safe provider error and allows only an explicit read-only retry", async () => {
  state.recovery = null
  state.legacyStatus.mockRejectedValueOnce(new Error("private provider detail"))
  render(<HostDashboardPage />)
  expect(await screen.findByText("Failed to load payout status")).toBeVisible()
  expect(screen.queryByText(PRIVATE_ERROR)).toBeNull()
  expect(screen.queryByText("Not set up")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Retry payout status" }))
  await waitFor(() => expect(state.legacyStatus).toHaveBeenCalledTimes(2))
  expect(state.legacyStart).not.toHaveBeenCalled()
  expect(state.legacyDashboard).not.toHaveBeenCalled()
})

it("retains manual setup for unaffected hosts and self-scoped provider arguments", async () => {
  state.recovery = null
  render(<HostDashboardPage />)
  const setup = await within(screen.getByRole("region", { name: "Payments & payouts" })).findByRole(
    "button",
    { name: "Set up payouts" }
  )
  await waitFor(() => expect(setup).toBeEnabled())
  expect(state.legacyStart).not.toHaveBeenCalled()
  expect(state.legacyDashboard).not.toHaveBeenCalled()
  fireEvent.click(setup)
  await waitFor(() =>
    expect(state.legacyStart).toHaveBeenCalledWith({
      ownerId: "synthetic-host",
      returnUrlBase: window.location.origin,
    })
  )
  expect(state.legacyDashboard).not.toHaveBeenCalled()
})

it("keeps connected-account controls manual and does not equate vehicle approval with payout readiness", async () => {
  state.recovery = null
  state.legacyStatus.mockResolvedValue({
    hasAccount: true,
    isComplete: true,
    chargesEnabled: true,
    payoutsEnabled: true,
  })
  state.vehicles = [
    {
      _id: "car",
      year: 2026,
      make: "BMW",
      model: "M3",
      isActive: true,
      isApproved: true,
      dailyRate: 12345,
      images: [],
    },
  ]
  render(<HostDashboardPage />)
  expect(await screen.findByRole("button", { name: "Manage account" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Open Stripe dashboard" })).toBeVisible()
  expect(screen.getByText("Approved", { exact: true })).toBeVisible()
  expect(screen.queryByText("Ready to request")).toBeNull()
  expect(state.legacyStart).not.toHaveBeenCalled()
  expect(state.legacyDashboard).not.toHaveBeenCalled()
})

it("keeps all dashboard reads scoped to the authenticated owner", () => {
  render(<HostDashboardPage />)
  expect(state.query).toHaveBeenCalledWith("payoutRecovery:getMyStatus", {})
  expect(state.query).toHaveBeenCalledWith("users:getHostOnboardingStatus", {})
  expect(state.query).toHaveBeenCalledWith("users:getMyPlatformFee", {})
  for (const name of [
    "vehicles:getByOwner",
    "reservations:getPendingForOwner",
    "reservations:getConfirmedForOwner",
    "vehicleAnalytics:getAllVehicleAnalytics",
  ]) {
    expect(state.query).toHaveBeenCalledWith(name, { ownerId: "synthetic-host" })
  }
  expect(state.query).toHaveBeenCalledWith("reviews:getUserStats", { userId: "synthetic-host" })
  expect(screen.getByRole("link", { name: "Messages" })).toHaveAttribute("href", "/messages")
  expect(screen.getByRole("link", { name: "Reservations" })).toHaveAttribute(
    "href",
    "/host/reservations"
  )
  expect(screen.getByRole("link", { name: "Vehicles" })).toHaveAttribute(
    "href",
    "/host/vehicles/list"
  )
})

it("does not subscribe before authentication/backend readiness and resets queries for a new session", () => {
  state.userId = null
  state.convexAuthenticated = false
  const view = render(<HostDashboardPage />)
  expect(screen.getByRole("heading", { name: "Please sign in" })).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
  state.userId = "synthetic-host"
  state.convexLoading = true
  view.rerender(<HostDashboardPage />)
  expect(screen.getByText("Connecting to your dashboard...")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
  state.convexLoading = false
  state.convexAuthenticated = true
  view.rerender(<HostDashboardPage />)
  expect(state.query).toHaveBeenCalledWith("vehicles:getByOwner", { ownerId: "synthetic-host" })
  state.query.mockClear()
  state.userId = "second-host"
  state.sessionId = "session-b"
  view.rerender(<HostDashboardPage />)
  expect(state.query).toHaveBeenCalledWith("vehicles:getByOwner", { ownerId: "second-host" })
  expect(state.query).not.toHaveBeenCalledWith("vehicles:getByOwner", { ownerId: "synthetic-host" })
})

it("shows the first three pending requests with renter, dates and working reservation destinations", () => {
  state.pending = ["one", "two", "three", "four"].map((id, index) => ({
    ...reservation(id, 10, 12, 10001 + index),
    status: "pending",
    startDate: "2031-01-04",
    endDate: "2031-01-06",
  }))
  render(<HostDashboardPage />)
  const attention = screen.getByRole("region", { name: "Needs your attention" })
  const links = within(attention)
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.includes("reservationId="))
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/host/reservations?status=pending&reservationId=one",
    "/host/reservations?status=pending&reservationId=two",
    "/host/reservations?status=pending&reservationId=three",
  ])
  for (const [index, id] of ["one", "two", "three"].entries()) {
    expect(links[index]).toHaveTextContent(`Renter ${id}`)
    expect(links[index]).toHaveTextContent(`2026 BMW M3 ${id}`)
    expect(links[index]).toHaveTextContent("Jan 4, 2031")
    expect(links[index]).toHaveTextContent("Jan 6, 2031")
  }
  expect(within(attention).queryByText("Renter four")).toBeNull()
})

it("sorts ongoing and future confirmed rentals while excluding the past from the schedule only", () => {
  state.confirmed = [
    reservation("later", 20, 22, 30003),
    reservation("past", -5, -3, 10001),
    reservation("earlier", 10, 12, 40004),
    reservation("ongoing", -2, 0, 20002),
  ]
  render(<HostDashboardPage />)
  const schedule = screen.getByRole("region", { name: "Confirmed rentals" })
  const links = within(schedule)
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.includes("reservationId="))
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/host/reservations?status=confirmed&reservationId=ongoing",
    "/host/reservations?status=confirmed&reservationId=earlier",
    "/host/reservations?status=confirmed&reservationId=later",
  ])
  expect(within(schedule).queryByText("Renter past")).toBeNull()
  expect(screen.getByText("$1,000.10")).toBeVisible()
  expect(screen.queryByText(EARNINGS)).toBeNull()
  expect(screen.getAllByText(CONFIRMED_TOTAL_DESCRIPTION).length).toBeGreaterThan(0)
})

it("explains the empty attention state and keeps performance and payments sections available", () => {
  render(<HostDashboardPage />)
  expect(screen.getByRole("region", { name: "Needs your attention" })).toHaveTextContent(NO_PENDING)
  expect(screen.getByRole("heading", { name: "Your vehicles" })).toBeVisible()
  expect(screen.getByRole("heading", { name: "Payments & payouts" })).toBeVisible()
  const payouts = screen.getByRole("region", { name: "Payments & payouts" })
  expect(within(payouts).getByText("Early adopter")).toBeVisible()
  expect(payouts).toHaveTextContent("Your platform fee is capped at 3%")
  expect(payouts).toHaveTextContent("currently pay 2%")
  expect(screen.getByRole("heading", { name: "Performance" })).toBeVisible()
})

it("shows core host work while performance loads instead of announcing zero analytics", () => {
  state.reviewStats = undefined
  state.analytics = undefined
  const view = render(<HostDashboardPage />)
  expect(screen.getByRole("heading", { name: "Hosting dashboard" })).toBeVisible()
  const performance = screen.getByRole("region", { name: "Performance" })
  expect(within(performance).getByText("Loading performance...")).toBeVisible()
  expect(within(performance).queryByText("Views")).toBeNull()
  state.reviewStats = { averageRating: 4.8, totalReviews: 7 }
  view.rerender(<HostDashboardPage />)
  expect(within(performance).getByText("Loading performance...")).toBeVisible()
  state.analytics = [{ totalViews: 123, totalShares: 12, favoriteCount: 8 }]
  view.rerender(<HostDashboardPage />)
  expect(within(performance).queryByText("Loading performance...")).toBeNull()
  expect(within(performance).getByText("123")).toBeVisible()
  expect(within(performance).getByText("12")).toBeVisible()
  expect(within(performance).getByText("8")).toBeVisible()
})
