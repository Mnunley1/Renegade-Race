import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HostProfilePage from "@/app/r/[id]/page"

const UNSUPPORTED_VERIFICATION = /Identity confirmed|Verified Member|Email verified|Phone verified/
const INVALID_DATE = /Invalid Date/
const CONTACT_LABELS = /Email provided|Phone provided/

const state = vi.hoisted(() => ({
  user: undefined as Record<string, unknown> | null | undefined,
  vehicles: undefined as Record<string, unknown>[] | undefined,
  reviews: undefined as Record<string, unknown>[] | undefined,
  stats: undefined as
    | { averageRating: number; totalReviews: number; ratingBreakdown?: Record<number, number> }
    | undefined,
  push: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "host-document" }),
  useRouter: () => ({ push: state.push }),
}))
vi.mock("@/components/vehicle-card", () => ({
  VehicleCard: ({
    id,
    name,
    pricePerDay,
    appearance,
  }: {
    id: string
    name: string
    pricePerDay: number
    appearance: string
  }) => (
    <a data-appearance={appearance} data-price={pricePerDay} href={`/vehicles/${id}`}>
      {name}
    </a>
  ),
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return
    switch (getFunctionName(fn)) {
      case "users:getById":
        return state.user
      case "vehicles:getByOwner":
        return state.vehicles
      case "reviews:getUserStats":
        return state.stats
      case "reviews:getByUser":
        return state.reviews
      case "reviews:getVehicleStatsBatch":
        return {}
      default:
        throw new Error(`Unexpected query ${getFunctionName(fn)}`)
    }
  },
}))
beforeEach(() => {
  state.user = {
    name: "Track Host",
    externalId: "host-clerk",
    isEmailVerified: true,
    isPhoneVerified: true,
  }
  state.vehicles = []
  state.reviews = []
  state.stats = { averageRating: 0, totalReviews: 0 }
  state.push.mockClear()
})
afterEach(cleanup)

it("resolves a missing profile while its dependent queries stay skipped", () => {
  state.user = undefined
  state.vehicles = undefined
  const view = render(<HostProfilePage />)
  expect(screen.getByText("Loading profile...")).toBeVisible()
  state.user = null
  view.rerender(<HostProfilePage />)
  expect(screen.getByRole("heading", { name: "User Not Found" })).toBeVisible()
  expect(screen.queryByText("Loading profile...")).not.toBeInTheDocument()
})

it("waits for listings without announcing an empty profile", () => {
  state.vehicles = undefined
  render(<HostProfilePage />)
  expect(screen.getByText("Loading profile...")).toBeVisible()
  expect(screen.queryByText("No Vehicles Listed")).toBeNull()
})

it("uses accurate contact labels, one stats group, and omits an empty sidebar", () => {
  render(<HostProfilePage />)
  expect(screen.getByRole("heading", { name: "Track Host" })).toBeVisible()
  expect(screen.getByText("Email provided")).toBeVisible()
  expect(screen.getByText("Phone provided")).toBeVisible()
  expect(screen.queryByText(UNSUPPORTED_VERIFICATION)).toBeNull()
  expect(screen.getAllByText("Completed rentals")).toHaveLength(1)
  expect(screen.queryByRole("complementary", { name: "Profile details" })).toBeNull()
  expect(screen.getByRole("link", { name: "Back to rentals" })).toHaveAttribute("href", "/vehicles")
})

it("retains public details and uses rental cards with unchanged prices and routes", () => {
  state.user = {
    ...state.user,
    bio: "Track days and endurance racing",
    experience: "Advanced",
    interests: ["Endurance"],
    memberSince: "2024-01-15",
    location: "Monterey, CA",
  }
  state.vehicles = [
    {
      _id: "car",
      year: 2026,
      make: "BMW",
      model: "M3",
      dailyRate: 12345,
      images: [],
      track: { name: "Laguna Seca", location: "Monterey, CA" },
    },
  ]
  render(<HostProfilePage />)
  const car = screen.getByRole("link", { name: "2026 BMW M3" })
  expect(car).toHaveAttribute("href", "/vehicles/car")
  expect(car).toHaveAttribute("data-price", "12345")
  expect(car).toHaveAttribute("data-appearance", "rental")
  const about = screen.getByRole("complementary", { name: "Profile details" })
  expect(within(about).getByText("Track days and endurance racing")).toBeVisible()
  expect(within(about).getByText("Advanced")).toBeVisible()
  expect(within(about).getByText("Endurance")).toBeVisible()
  expect(screen.getByText("Joined Jan 2024")).toBeVisible()
  expect(
    screen.getByRole("tabpanel").compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
})

it("distinguishes loading reviews from empty reviews and keeps review responses and vehicle links", async () => {
  const user = userEvent.setup()
  state.reviews = undefined
  const view = render(<HostProfilePage />)
  await user.click(screen.getByRole("tab", { name: "Reviews (0)" }))
  expect(screen.getByText("Loading reviews...")).toBeVisible()
  expect(screen.queryByText("No Reviews Yet")).toBeNull()
  state.reviews = []
  view.rerender(<HostProfilePage />)
  expect(screen.getByText("No Reviews Yet")).toBeVisible()
  state.reviews = [
    {
      _id: "review",
      rating: 5,
      review: "Great weekend",
      title: "Excellent",
      createdAt: Date.now(),
      vehicleId: "car",
      vehicle: { year: 2026, make: "BMW", model: "M3" },
      reviewer: { name: "Guest" },
      response: { text: "Thank you" },
    },
  ]
  state.stats = { averageRating: 5, totalReviews: 1, ratingBreakdown: { 5: 1 } }
  state.user = { ...state.user, totalRentals: 25 }
  view.rerender(<HostProfilePage />)
  expect(screen.getByText("Great weekend")).toBeVisible()
  expect(screen.getByText("Thank you")).toBeVisible()
  expect(screen.getByRole("link", { name: "2026 BMW M3" })).toHaveAttribute("href", "/vehicles/car")
  expect(screen.getByRole("heading", { name: "Rating breakdown" })).toBeVisible()
  expect(screen.getByRole("heading", { name: "Host highlights" })).toBeVisible()
  expect(screen.getAllByRole("img", { name: "5.0 out of 5 stars" })).toHaveLength(2)
})

it("handles a profile without related identity or valid membership date", () => {
  state.user = { name: "Member", memberSince: "not-a-date" }
  state.vehicles = undefined
  render(<HostProfilePage />)
  expect(screen.getByRole("heading", { name: "Member" })).toBeVisible()
  expect(screen.getByText("No Vehicles Listed")).toBeVisible()
  expect(screen.queryByText(INVALID_DATE)).toBeNull()
  expect(screen.queryByText(CONTACT_LABELS)).toBeNull()
})
