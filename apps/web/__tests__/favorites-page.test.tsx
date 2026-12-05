import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import FavoritesPage from "@/app/favorites/page"

const M3_CARD = /2026 BMW M3/

type Favorite = {
  _creationTime: number
  vehicle?: {
    _id: string
    year: number
    make: string
    model: string
    dailyRate: number
    images: []
    track: { name: string; location: string }
    transmission: string
  } | null
}
const state = vi.hoisted(() => ({
  loaded: true,
  signedIn: true,
  favorites: undefined as (Favorite | null)[] | undefined,
  stats: {} as Record<string, { averageRating: number; totalReviews: number }>,
  search: new URLSearchParams(),
  push: vi.fn(),
  toggle: vi.fn(),
  query: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: state.loaded,
    isSignedIn: state.signedIn,
    user: state.signedIn ? { id: "me" } : null,
  }),
}))
vi.mock("next/navigation", () => ({
  usePathname: () => "/favorites",
  useSearchParams: () => state.search,
  useRouter: () => ({ push: state.push }),
}))
vi.mock("convex/react", () => ({
  useMutation: () => state.toggle,
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    switch (name) {
      case "favorites:getUserFavorites":
        return state.favorites
      case "reviews:getVehicleStatsBatch":
        return state.stats
      case "favorites:isVehicleFavorited":
        return true
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
}))
function favorite(id: string, model: string, rate: number, time: number): Favorite {
  return {
    _creationTime: time,
    vehicle: {
      _id: id,
      year: 2026,
      make: "BMW",
      model,
      dailyRate: rate,
      images: [],
      track: { name: "Test track", location: "Monterey, CA" },
      transmission: "Manual",
    },
  }
}
function cards() {
  return screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/vehicles/"))
}
beforeEach(() => {
  state.loaded = true
  state.signedIn = true
  state.favorites = []
  state.stats = {}
  state.search = new URLSearchParams()
  state.push.mockClear()
  state.toggle.mockReset().mockResolvedValue(null)
  state.query.mockClear()
  // Radix's keyboard highlight scrolls the active option; jsdom has no layout implementation.
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

it("distinguishes identity and saved-list loading from an empty collection", () => {
  state.loaded = false
  const view = render(<FavoritesPage />)
  expect(screen.getByText("Loading saved vehicles...")).toBeInTheDocument()
  expect(screen.queryByText("No favorites yet")).toBeNull()
  state.loaded = true
  state.favorites = undefined
  view.rerender(<FavoritesPage />)
  expect(screen.getByText("Loading saved vehicles...")).toBeInTheDocument()
  expect(screen.queryByText("0 saved vehicles")).toBeNull()
})

it("skips the private favorites query while signed out and preserves the sign-in return path", async () => {
  const user = userEvent.setup()
  state.signedIn = false
  render(<FavoritesPage />)
  expect(screen.getByRole("heading", { name: "Sign in to view favorites" })).toBeVisible()
  expect(state.query).toHaveBeenCalledWith("favorites:getUserFavorites", "skip")
  await user.click(screen.getByRole("button", { name: "Sign In" }))
  expect(state.push).toHaveBeenCalledWith("/sign-in?redirect_url=%2Ffavorites")
})

it("keeps an honest empty state and one valid browse link without a nested button", () => {
  render(<FavoritesPage />)
  expect(screen.getByText("0 saved vehicles")).toBeVisible()
  expect(screen.getByRole("heading", { name: "No favorites yet" })).toBeVisible()
  const browse = screen.getByRole("link", { name: "Browse vehicles" })
  expect(browse).toHaveAttribute("href", "/vehicles")
  expect(within(browse).queryByRole("button")).toBeNull()
  expect(screen.queryByRole("combobox")).toBeNull()
})

it("ignores missing or inaccessible vehicles in counts, price range and stats queries", () => {
  state.favorites = [null, { _creationTime: 1, vehicle: null }, favorite("car", "M3", 12345, 2)]
  state.stats = { car: { averageRating: 4.5, totalReviews: 2 } }
  render(<FavoritesPage />)
  expect(screen.getByText("1 saved vehicle")).toBeVisible()
  expect(screen.getByText("Daily price range")).toBeVisible()
  expect(screen.getAllByText("$123.45")).toHaveLength(2)
  expect(state.query).toHaveBeenCalledWith("reviews:getVehicleStatsBatch", { vehicleIds: ["car"] })
  expect(cards()).toHaveLength(1)
  expect(cards()[0]).toHaveAttribute("href", "/vehicles/car")
})

it("preserves all four sorting modes and daily prices in cents", async () => {
  const user = userEvent.setup()
  state.favorites = [
    favorite("a", "M3", 40000, 1),
    favorite("b", "M4", 12345, 3),
    favorite("c", "M2", 25000, 2),
  ]
  state.stats = {
    a: { averageRating: 5, totalReviews: 2 },
    b: { averageRating: 3, totalReviews: 1 },
    c: { averageRating: 4, totalReviews: 2 },
  }
  render(<FavoritesPage />)
  expect(screen.getByText("3 saved vehicles")).toBeVisible()
  expect(screen.getByText("$123.45 – $400.00")).toBeVisible()
  expect(screen.getByText("Average rating")).toBeVisible()
  expect(screen.getByText("Average rating").nextElementSibling).toHaveTextContent("4.0")
  const order = () => cards().map((link) => link.getAttribute("href"))
  expect(order()).toEqual(["/vehicles/b", "/vehicles/c", "/vehicles/a"])
  const chooseSort = async (name: string) => {
    screen.getByRole("combobox", { name: "Sort saved vehicles" }).focus()
    await user.keyboard("{Enter}")
    await user.click(screen.getByRole("option", { name }))
  }
  await chooseSort("Price: High-Low")
  expect(order()).toEqual(["/vehicles/a", "/vehicles/c", "/vehicles/b"])
  await chooseSort("Price: Low-High")
  expect(order()).toEqual(["/vehicles/b", "/vehicles/c", "/vehicles/a"])
  await chooseSort("Top Rated")
  expect(order()).toEqual(["/vehicles/a", "/vehicles/c", "/vehicles/b"])
  await chooseSort("Newest")
  expect(order()).toEqual(["/vehicles/b", "/vehicles/c", "/vehicles/a"])
  expect(
    within(screen.getByRole("link", { name: M3_CARD }).parentElement as HTMLElement).getByText(
      "$400.00"
    )
  ).toBeVisible()
})

it("uses rental cards while keeping favorite actions outside links and carried dates intact", async () => {
  const user = userEvent.setup()
  state.favorites = [favorite("car", "M3", 12345, 2)]
  state.search = new URLSearchParams("startDate=2031-01-04&endDate=2031-01-06")
  render(<FavoritesPage />)
  expect(cards()[0]).toHaveAttribute(
    "href",
    "/vehicles/car?startDate=2031-01-04&endDate=2031-01-06"
  )
  const remove = screen.getByRole("button", { name: "Remove 2026 BMW M3 from favorites" })
  expect(remove.closest("a")).toBeNull()
  await user.click(remove)
  expect(state.toggle).toHaveBeenCalledWith({ vehicleId: "car" })
})
