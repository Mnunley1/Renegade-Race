import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { FilterSections } from "@/app/vehicles/filter-sections"
import { MobileFilters } from "@/app/vehicles/mobile-filters"
import { SearchHero } from "@/app/vehicles/search-hero"
import type { FilterActions, FilterState } from "@/app/vehicles/types"

const filters: FilterState = {
  searchQuery: "",
  selectedLocation: "all",
  selectedTrack: "all",
  selectedMake: "all",
  selectedModel: "all",
  selectedDriveType: "all",
  selectedPriceRange: "any",
  customPriceRange: null,
  minHorsepower: "",
  maxHorsepower: "",
  selectedTransmission: "all",
  minYear: "",
  maxYear: "",
  minRating: "",
  selectedDates: { start: "", end: "" },
  userLocation: null,
  locationZipCode: "",
  locationLabel: "",
  maxDistance: 0,
  selectedSafetyEquipment: [],
  selectedExperienceLevel: "all",
  selectedTireType: "all",
  selectedTransmissionExpanded: "all",
  deliveryOnly: false,
}
function actions() {
  const calls = new Map<PropertyKey, ReturnType<typeof vi.fn>>()
  return new Proxy({} as FilterActions, {
    get: (_, key) => {
      if (!calls.has(key)) calls.set(key, vi.fn())
      return calls.get(key)
    },
  })
}
afterEach(cleanup)

it("names rental search fields and makes quick filters operable with Enter", async () => {
  const user = userEvent.setup()
  const a = actions()
  render(
    <SearchHero
      actions={a}
      activeFiltersCount={0}
      datePickerOpen={false}
      dateRange={undefined}
      filters={filters}
      geocodeZipCode={vi.fn()}
      getCurrentLocation={vi.fn()}
      isGeocodingZip={false}
      isGettingLocation={false}
      isMobile
      locationError={null}
      searchSuggestions={[]}
      setDatePickerOpen={vi.fn()}
      tracks={[]}
    />
  )
  expect(screen.getByRole("textbox", { name: "Search vehicles" })).toBeInTheDocument()
  expect(screen.getByRole("textbox", { name: "Location ZIP code" })).toBeInTheDocument()
  const chip = screen.getByRole("button", { name: "RWD", pressed: false })
  chip.focus()
  await user.keyboard("{Enter}")
  expect(a.setSelectedDriveType).toHaveBeenCalledWith("RWD")
})

it("opens mobile filters with focus inside the drawer and returns focus on Escape", async () => {
  const user = userEvent.setup()
  render(
    <MobileFilters
      actions={actions()}
      activeFiltersCount={0}
      filters={filters}
      tracks={[]}
      vehicles={[]}
    />
  )
  const trigger = screen.getByRole("button", { name: "Search and filters" })
  await user.click(trigger)
  const dialog = screen.getByRole("dialog", { name: "Search and filters" })
  expect(dialog).toHaveAccessibleDescription(
    "Search vehicles and adjust filters. Changes update results immediately."
  )
  await waitFor(() =>
    expect(within(dialog).getByRole("heading", { name: "Search and filters" })).toHaveFocus()
  )
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(trigger).toHaveFocus()
})

it("keeps drawer checkbox labels attached to their own controls when desktop filters are mounted", async () => {
  const user = userEvent.setup()
  const desktop = actions(),
    drawer = actions()
  render(
    <>
      <section aria-label="Desktop filters">
        <FilterSections actions={desktop} filters={filters} tracks={[]} vehicles={[]} />
      </section>
      <section aria-label="Drawer filters">
        <FilterSections actions={drawer} filters={filters} tracks={[]} vehicles={[]} />
      </section>
    </>
  )
  await user.click(
    within(screen.getByRole("region", { name: "Desktop filters" })).getByRole("button", {
      name: "Track Requirements",
    })
  )
  const second = within(screen.getByRole("region", { name: "Drawer filters" }))
  await user.click(second.getByRole("button", { name: "Track Requirements" }))
  await user.click(second.getByText("Delivery available only"))
  expect(drawer.setDeliveryOnly).toHaveBeenCalledWith(true)
  expect(desktop.setDeliveryOnly).not.toHaveBeenCalled()
})

it("names rating controls and announces the selected rating", async () => {
  const user = userEvent.setup()
  const a = actions()
  const view = render(<FilterSections actions={a} filters={filters} tracks={[]} vehicles={[]} />)
  await user.click(screen.getByRole("button", { name: "Details" }))
  await user.click(screen.getByRole("button", { name: "At least 3 stars", pressed: false }))
  expect(a.setMinRating).toHaveBeenCalledWith("3")
  view.rerender(
    <FilterSections
      actions={a}
      filters={{ ...filters, minRating: "3" }}
      tracks={[]}
      vehicles={[]}
    />
  )
  expect(
    screen.getByRole("button", { name: "At least 3 stars", pressed: true })
  ).toBeInTheDocument()
})
