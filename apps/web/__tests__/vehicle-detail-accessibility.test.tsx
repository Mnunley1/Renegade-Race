import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import VehicleDetailsPage from "@/app/vehicles/[id]/page"
import { VehicleCard } from "@/components/vehicle-card"

const mutation = vi.hoisted(() => vi.fn().mockResolvedValue(null))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isSignedIn: false, user: null }),
}))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "vehicle" }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock("next/head", () => ({ default: () => null }))
vi.mock("@/components/vehicle-gallery", () => ({ VehicleGallery: () => null }))
vi.mock("convex/react", () => ({
  useMutation: () => mutation,
  useQuery: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "vehicles:getById":
        return {
          _id: "vehicle",
          ownerId: "host",
          owner: { _id: "host", name: "Test Host" },
          year: 2026,
          make: "Synthetic",
          model: "Test Car",
          dailyRate: 10000,
          description: "Synthetic vehicle for local accessibility checks",
          isActive: true,
          hostStripeReady: true,
          images: [],
          track: { name: "Test Circuit" },
        }
      case "reviews:getByVehicle":
        return []
      case "reviews:getVehicleStats":
        return { averageRating: 0, totalReviews: 0 }
      default:
        return null
    }
  },
}))

afterEach(cleanup)

it.each([
  "Add to favorites",
  "Message Host",
])("names the sign-in dialog and returns keyboard focus to %s after Escape", async (name) => {
  const user = userEvent.setup()
  render(<VehicleDetailsPage />)
  const opener = screen.getByRole("button", { name })
  await user.click(opener)
  const dialog = screen.getByRole("dialog", { name: "Sign In Required" })
  expect(dialog).toHaveAccessibleDescription(
    "Please sign in to save your favorite vehicles and access them anytime."
  )
  expect(within(dialog).getByRole("button", { name: "Sign In" })).toHaveFocus()
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  await waitFor(() => expect(opener).toHaveFocus())
})

it.each([
  "grid",
  "list",
] as const)("names the %s rental card favorite control and restores focus after dismissing sign-in", async (layout) => {
  const user = userEvent.setup()
  render(
    <VehicleCard
      id="vehicle"
      image=""
      layout={layout}
      make="Synthetic"
      model="Test Car"
      name="2026 Synthetic Test Car"
      pricePerDay={10000}
      year={2026}
    />
  )
  const opener = screen.getByRole("button", {
    name: "Add 2026 Synthetic Test Car to favorites",
  })
  expect(opener.closest("a")).toBeNull()
  expect(screen.getByRole("link", { name: "View 2026 Synthetic Test Car" })).toHaveAttribute(
    "href",
    "/vehicles/vehicle"
  )
  await user.click(opener)
  const dialog = screen.getByRole("dialog", { name: "Sign In Required" })
  expect(dialog).toHaveAccessibleDescription(
    "Please sign in to save your favorite vehicles and access them anytime."
  )
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  await waitFor(() => expect(opener).toHaveFocus())
})
