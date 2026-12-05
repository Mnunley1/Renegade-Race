import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import VehiclesPage from "@/app/vehicles/page"
import {
  matchesPriceBounds,
  parsePriceRange,
  priceFilterDollars,
  readPriceFilter,
} from "@/app/vehicles/price-filter"

const showMatchingListings = /Show .* matching listings/
const filterDialogName = /Search and filters/

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }))
const inventory = [1022, 1023, 1024, 49999, 50000, 50001].map((dailyRate) => ({
  _id: `vehicle-${dailyRate}`,
  dailyRate,
  year: 2026,
  make: "Test",
  model: `${dailyRate}`,
  images: [],
  track: { name: "Test Track" },
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => navigation,
}))
vi.mock("convex/react", () => ({
  useAction: () => vi.fn(),
  useQuery: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "tracks:getAll":
        return []
      case "vehicles:searchWithAvailability":
        return inventory
      case "reviews:getVehicleStatsBatch":
        return {}
      default:
        return null
    }
  },
}))
vi.mock("@/app/vehicles/recently-viewed", () => ({ RecentlyViewed: () => null }))
vi.mock("@/app/vehicles/compare-bar", () => ({ CompareBar: () => null }))
vi.mock("@/app/vehicles/compare-modal", () => ({ CompareModal: () => null }))
vi.mock("@/components/vehicle-card", () => ({
  VehicleCard: ({ id }: { id: string }) => <div data-testid="matching-vehicle">{id}</div>,
}))

beforeEach(() => {
  navigation.params = new URLSearchParams()
  navigation.replace.mockClear()
  sessionStorage.clear()
})
afterEach(cleanup)

function matchingPrices() {
  return screen
    .queryAllByTestId("matching-vehicle")
    .map((card) => Number(card.textContent?.replace("vehicle-", "")))
}

function changePrice(label: string, value: string) {
  const input = screen.getByRole("spinbutton", { name: label })
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

describe("catalog dollar input and cent filtering", () => {
  it("uses a $10.23 inclusive range, emits dollar URLs and clears the filter", () => {
    render(<VehiclesPage />)
    changePrice("Minimum price (USD)", "10.23")
    changePrice("Maximum price (USD)", "10.23")
    expect(matchingPrices()).toEqual([1023])
    expect(screen.getByText("Price: $10.23–$10.23/day")).toBeInTheDocument()
    expect(navigation.replace).toHaveBeenLastCalledWith("?priceUsd=10.23-10.23", { scroll: false })
    fireEvent.click(screen.getByRole("button", { name: "Clear price filter" }))
    expect(matchingPrices()).toEqual([1022, 1023, 1024, 49999, 50000, 50001])
    expect(navigation.replace.mock.lastCall?.[0]).not.toContain("price")
    expect(screen.getByRole("spinbutton", { name: "Minimum price (USD)" })).toHaveValue(10.22)
  })

  it.each([
    "price=1023-1023",
    "priceUsd=10.23-10.23",
  ])("restores bounds and displayed dollars from %s", (query) => {
    navigation.params = new URLSearchParams(query)
    render(<VehiclesPage />)
    expect(matchingPrices()).toEqual([1023])
    expect(screen.getByRole("spinbutton", { name: "Minimum price (USD)" })).toHaveValue(10.23)
    expect(screen.getByRole("spinbutton", { name: "Maximum price (USD)" })).toHaveValue(10.23)
  })

  it("keeps an unbounded restored minimum explicit and clears all URL price parameters", () => {
    navigation.params = new URLSearchParams("priceUsd=10.23%2B&price=1022-1022")
    render(<VehiclesPage />)
    expect(matchingPrices()).toEqual([1023, 1024, 49999, 50000, 50001])
    expect(screen.getByRole("spinbutton", { name: "Maximum price (USD)" })).toHaveValue(null)
    expect(screen.getByRole("slider", { name: "Minimum" })).toHaveAttribute(
      "aria-valuenow",
      "10.23"
    )
    fireEvent.click(screen.getAllByRole("button", { name: "Clear all" })[0] as HTMLElement)
    expect(matchingPrices()).toEqual([1022, 1023, 1024, 49999, 50000, 50001])
    expect(navigation.replace.mock.lastCall?.[0]).not.toContain("price")
  })

  it("does not restore stored bounds for an invalid explicit URL", () => {
    sessionStorage.setItem(
      "renegade-vehicle-filters",
      JSON.stringify({ selectedPriceRange: "1023-1023" })
    )
    navigation.params = new URLSearchParams("priceUsd=invalid")
    render(<VehiclesPage />)
    expect(matchingPrices()).toEqual([1022, 1023, 1024, 49999, 50000, 50001])
  })

  it("formats the empty-results price badge in dollars and clears it", () => {
    navigation.params = new URLSearchParams("q=no-matching-vehicle&priceUsd=10.23-10.23")
    render(<VehiclesPage />)
    expect(screen.getByRole("heading", { name: "No matching listings" })).toBeInTheDocument()
    const priceBadges = screen.getAllByText("Price: $10.23–$10.23/day")
    expect(priceBadges).toHaveLength(2)
    expect(screen.queryByText("Price: 1023-1023")).not.toBeInTheDocument()
    fireEvent.click(priceBadges[1] as HTMLElement)
    expect(screen.queryByText("Price: $10.23–$10.23/day")).not.toBeInTheDocument()
    expect(navigation.replace.mock.lastCall?.[0]).not.toContain("price")
  })

  it("retains session-stored cent ranges without multiplying them", () => {
    sessionStorage.setItem(
      "renegade-vehicle-filters",
      JSON.stringify({ selectedPriceRange: "1023-1023", timestamp: Date.now() })
    )
    render(<VehiclesPage />)
    expect(matchingPrices()).toEqual([1023])
  })

  it("applies the $500 quick chip to 50000 cents and toggles back to any price", () => {
    render(<VehiclesPage />)
    fireEvent.click(screen.getByText("$500/day or less"))
    expect(matchingPrices()).toEqual([1022, 1023, 1024, 49999, 50000])
    expect(navigation.replace).toHaveBeenLastCalledWith("?priceUsd=0.00-500.00", { scroll: false })
    fireEvent.click(screen.getByText("$500/day or less"))
    expect(matchingPrices()).toEqual([1022, 1023, 1024, 49999, 50000, 50001])
  })

  it("rejects reversed and negative bounds without changing the active filter", () => {
    navigation.params = new URLSearchParams("priceUsd=10.23-10.24")
    render(<VehiclesPage />)
    changePrice("Minimum price (USD)", "20")
    expect(screen.getByRole("alert")).toHaveTextContent("minimum no greater than")
    expect(matchingPrices()).toEqual([1023, 1024])
    changePrice("Minimum price (USD)", "-1")
    expect(matchingPrices()).toEqual([1023, 1024])
  })

  it("rounds non-round input safely and permits a zero lower bound", () => {
    render(<VehiclesPage />)
    changePrice("Maximum price (USD)", "10.225")
    changePrice("Minimum price (USD)", "0")
    expect(matchingPrices()).toEqual([1022, 1023])
    expect(screen.getByRole("spinbutton", { name: "Maximum price (USD)" })).toHaveValue(10.23)
  })
})

describe("price URL conventions", () => {
  it("gives explicit dollars precedence and retains legacy plus links", () => {
    expect(readPriceFilter(new URLSearchParams("priceUsd=10.23%2B&price=9999-10000"))).toBe("1023+")
    expect(readPriceFilter(new URLSearchParams("price=1023%2B"))).toBe("1023+")
    expect(priceFilterDollars("1023+")).toBe("10.23+")
    expect(matchesPriceBounds(1022, parsePriceRange("1023+"))).toBe(false)
    expect(matchesPriceBounds(1023, parsePriceRange("1023+"))).toBe(true)
  })

  it.each([
    "-1-10",
    "10-1",
    "NaN-20",
    "Infinity+",
    "1e3-2000",
    "9007199254740992+",
    "10.23-20",
  ])("ignores malformed/unsafe legacy range %s", (range) => {
    expect(parsePriceRange(range)).toEqual({})
  })

  it("invalid new URLs do not fall back to unrelated legacy bounds", () => {
    expect(readPriceFilter(new URLSearchParams("priceUsd=oops&price=1023-1023"))).toBe("any")
  })
})

describe("responsive vehicle filter interactions", () => {
  it("lets keyboard users toggle quick filters and exposes their selected state", async () => {
    const user = userEvent.setup()
    render(<VehiclesPage />)
    await user.click(screen.getByRole("button", { name: filterDialogName }))
    const dialog = screen.getByRole("dialog", { name: filterDialogName })
    const manual = within(dialog).getByRole("button", { name: "Manual" })
    expect(manual).toHaveAttribute("aria-pressed", "false")
    manual.focus()
    await user.keyboard(" ")
    expect(manual).toHaveAttribute("aria-pressed", "true")
    expect(navigation.replace.mock.lastCall?.[0]).toContain("transmission=Manual")
    await user.keyboard(" ")
    expect(manual).toHaveAttribute("aria-pressed", "false")
    expect(navigation.replace.mock.lastCall?.[0]).not.toContain("transmission")
  })

  it("keeps filter changes when closing the drawer, clears them, and restores trigger focus", async () => {
    const user = userEvent.setup()
    render(<VehiclesPage />)
    const trigger = screen.getByRole("button", { name: filterDialogName })
    await user.click(trigger)
    let dialog = screen.getByRole("dialog", { name: filterDialogName })
    expect(within(dialog).getByRole("button", { name: "Clear all" })).toBeDisabled()
    await user.click(within(dialog).getByRole("button", { name: "Performance" }))
    await user.click(
      within(within(dialog).getByRole("region", { name: "Performance" })).getByRole("button", {
        name: "Manual",
      })
    )
    expect(navigation.replace.mock.lastCall?.[0]).toContain("transmission=Manual")
    await user.click(within(dialog).getByRole("button", { name: showMatchingListings }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Manual" })).toHaveAttribute("aria-pressed", "true")
    await user.click(trigger)
    dialog = screen.getByRole("dialog", { name: filterDialogName })
    await user.click(within(dialog).getByRole("button", { name: "Clear all" }))
    expect(navigation.replace.mock.lastCall?.[0]).not.toContain("transmission")
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})

it("preserves the drawer search across close/reopen and clears it with the other filters", async () => {
  const user = userEvent.setup()
  render(<VehiclesPage />)
  const trigger = screen.getByRole("button", { name: filterDialogName })
  await user.click(trigger)
  let dialog = screen.getByRole("dialog", { name: filterDialogName })
  await user.type(within(dialog).getByRole("textbox", { name: "Search vehicles" }), "Test")
  await waitFor(() => expect(navigation.replace.mock.lastCall?.[0]).toContain("q=Test"))
  await user.click(within(dialog).getByRole("button", { name: "$500/day or less" }))
  expect(navigation.replace.mock.lastCall?.[0]).toContain("priceUsd=0.00-500.00")
  await user.click(within(dialog).getByRole("button", { name: showMatchingListings }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  await user.click(trigger)
  dialog = screen.getByRole("dialog", { name: filterDialogName })
  expect(within(dialog).getByRole("textbox", { name: "Search vehicles" })).toHaveValue("Test")
  expect(within(dialog).getByRole("button", { name: "$500/day or less" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  await user.click(within(dialog).getByRole("button", { name: "Clear all" }))
  await waitFor(() => expect(navigation.replace.mock.lastCall?.[0]).not.toContain("q="))
  expect(within(dialog).getByRole("textbox", { name: "Search vehicles" })).toHaveValue("")
  expect(within(dialog).getByRole("button", { name: "$500/day or less" })).toHaveAttribute(
    "aria-pressed",
    "false"
  )
})

it("closes the nested date picker when dismissing the search drawer", async () => {
  const user = userEvent.setup()
  render(<VehiclesPage />)
  const trigger = screen.getByRole("button", { name: filterDialogName })
  await user.click(trigger)
  const dialog = screen.getByRole("dialog", { name: filterDialogName })
  await user.click(within(dialog).getByRole("button", { name: "Any dates" }))
  expect(screen.getAllByRole("grid").length).toBeGreaterThan(0)
  await user.click(within(dialog).getByRole("button", { name: "Close" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  await user.click(trigger)
  expect(
    within(screen.getByRole("dialog", { name: filterDialogName })).getByRole("button", {
      name: "Any dates",
    })
  ).toHaveAttribute("aria-expanded", "false")
})

it("closes the compact filter drawer when resizing to the desktop sidebar", async () => {
  const originalWidth = window.innerWidth
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 })
  try {
    const user = userEvent.setup()
    render(<VehiclesPage />)
    const trigger = screen.getByRole("button", { name: filterDialogName })
    await user.click(trigger)
    expect(screen.getByRole("dialog", { name: filterDialogName })).toBeInTheDocument()
    window.innerWidth = 1440
    fireEvent(window, new Event("resize"))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  } finally {
    window.innerWidth = originalWidth
  }
})
