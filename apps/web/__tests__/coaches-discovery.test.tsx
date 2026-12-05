import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import type { ComponentProps } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import CoachesPage from "@/app/coaches/page"

type Coach = {
  _id: string
  user: { name: string }
  location: string
  bio: string
  specialties: string[]
  racingType?: "real-world" | "sim-racing" | "both"
  hourlyRate: number
}
const state = vi.hoisted(() => ({
  coaches: undefined as Coach[] | undefined,
  ownProfile: null as { _id: string } | null | undefined,
  query: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (name === "coachProfiles:list") return state.coaches
    if (name === "coachProfiles:getByUser") return state.ownProfile
    throw new Error(`Unexpected query ${name}`)
  },
}))
vi.mock("@/hooks/useDebounce", () => ({ useDebounce: (value: unknown) => value }))
vi.mock("next/image", () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    ...props
  }: ComponentProps<"img"> & { fill?: boolean; priority?: boolean }) => (
    <img {...props} alt={props.alt ?? ""} />
  ),
}))
vi.mock("@/components/coach-card", () => ({
  CoachCard: ({ id, name, hourlyRate }: { id: string; name: string; hourlyRate: number }) => (
    <a data-rate={hourlyRate} href={`/coaches/${id}`}>
      {name}
    </a>
  ),
}))
const fixtures: Coach[] = [
  {
    _id: "track",
    user: { name: "Morgan" },
    location: "Austin, TX",
    bio: "Braking and cornering",
    specialties: ["HPDE"],
    racingType: "real-world",
    hourlyRate: 18025,
  },
  {
    _id: "sim",
    user: { name: "Sasha" },
    location: "Seattle, WA",
    bio: "Racecraft",
    specialties: ["iRacing"],
    racingType: "sim-racing",
    hourlyRate: 9000,
  },
  {
    _id: "both",
    user: { name: "Alex" },
    location: "Austin, TX",
    bio: "Track and sim sessions",
    specialties: ["HPDE", "iRacing"],
    racingType: "both",
    hourlyRate: 12000,
  },
]
// JSDOM lacks these browser APIs used by the actual Radix Select controls.
const selectBrowserApis = [
  "hasPointerCapture",
  "setPointerCapture",
  "releasePointerCapture",
  "scrollIntoView",
] as const
beforeAll(() => {
  for (const name of selectBrowserApis)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      value: vi.fn(() => (name === "hasPointerCapture" ? false : undefined)),
    })
})
afterAll(() => {
  for (const name of selectBrowserApis) Reflect.deleteProperty(HTMLElement.prototype, name)
})
beforeEach(() => {
  state.coaches = fixtures
  state.ownProfile = null
  state.query.mockClear()
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 })
})
afterEach(() => {
  cleanup()
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 })
})

it("preserves initial loading and avoids zero-results claims", () => {
  state.coaches = undefined
  render(<CoachesPage />)
  expect(screen.getByRole("status", { name: "Loading coaches" })).toBeVisible()
  expect(screen.queryByText("No coaches available yet")).toBeNull()
})
it("keeps profile routes and integer-cent rates while avoiding blanket verification claims", () => {
  render(<CoachesPage />)
  expect(screen.getByRole("link", { name: "Morgan" })).toHaveAttribute("href", "/coaches/track")
  expect(screen.getByRole("link", { name: "Morgan" })).toHaveAttribute("data-rate", "18025")
  expect(screen.getByRole("link", { name: "Become a coach" })).toHaveAttribute(
    "href",
    "/coach/onboarding"
  )
  expect(state.query).toHaveBeenCalledWith("coachProfiles:list", {})
})
it("preserves combined track/sim matching and announces filter selection", async () => {
  const user = userEvent.setup()
  render(<CoachesPage />)
  await user.click(screen.getByRole("button", { name: "On track" }))
  expect(screen.getByRole("button", { name: "On track" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByRole("link", { name: "Morgan" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Alex" })).toBeVisible()
  expect(screen.queryByRole("link", { name: "Sasha" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Sim racing" }))
  expect(screen.getByRole("link", { name: "Sasha" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Alex" })).toBeVisible()
  expect(screen.queryByRole("link", { name: "Morgan" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Track + sim" }))
  expect(screen.getByRole("link", { name: "Alex" })).toBeVisible()
  expect(screen.queryByRole("link", { name: "Sasha" })).toBeNull()
})
it("keeps location choices available after filtering and combines specialties", async () => {
  const user = userEvent.setup()
  render(<CoachesPage />)
  await user.click(screen.getByRole("combobox", { name: "Coach location" }))
  await user.click(screen.getByRole("option", { name: "Austin, TX" }))
  expect(screen.queryByRole("link", { name: "Sasha" })).toBeNull()
  await user.click(screen.getByRole("combobox", { name: "Coach location" }))
  expect(screen.getByRole("option", { name: "Seattle, WA" })).toBeVisible()
  await user.keyboard("{Escape}")
  await user.click(screen.getByRole("combobox", { name: "Coaching specialty" }))
  await user.click(screen.getByRole("option", { name: "iRacing" }))
  expect(screen.getByRole("link", { name: "Alex" })).toBeVisible()
  expect(screen.queryByRole("link", { name: "Morgan" })).toBeNull()
})
it("distinguishes a filtered miss from an empty directory and can clear search", async () => {
  const user = userEvent.setup()
  const view = render(<CoachesPage />)
  await user.type(screen.getByRole("textbox", { name: "Search coaches" }), "  nobody  ")
  expect(screen.getByText("No coaches match your search")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Clear all filters" }))
  expect(screen.getByRole("link", { name: "Morgan" })).toBeVisible()
  state.coaches = []
  view.rerender(<CoachesPage />)
  expect(screen.getByText("No coaches available yet")).toBeVisible()
  expect(screen.queryByText("No coaches match your search")).toBeNull()
})
it("uses the left search drawer, returns focus, and closes it at desktop width", async () => {
  const user = userEvent.setup()
  render(<CoachesPage />)
  const trigger = screen.getByRole("button", { name: "Search and filters" })
  await user.click(trigger)
  const dialog = screen.getByRole("dialog")
  await user.type(within(dialog).getByRole("textbox", { name: "Search coaches" }), "Morgan")
  await user.click(within(dialog).getByRole("button", { name: "Show 1 coach" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(trigger).toHaveFocus()
  expect(screen.getByRole("link", { name: "Morgan" })).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Search and filters, 1 active" }))
  window.innerWidth = 1280
  fireEvent(window, new Event("resize"))
  expect(screen.queryByRole("dialog")).toBeNull()
})
it("paginates twelve at a time and resets after search", async () => {
  const user = userEvent.setup()
  state.coaches = Array.from({ length: 13 }, (_, index) => ({
    ...fixtures[0]!,
    _id: `coach-${index}`,
    user: { name: `Coach ${index}` },
  }))
  render(<CoachesPage />)
  expect(screen.queryByRole("link", { name: "Coach 12" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "Load more (1 remaining)" }))
  expect(screen.getByRole("link", { name: "Coach 12" })).toBeVisible()
  await user.type(screen.getByRole("textbox", { name: "Search coaches" }), "missing")
  await user.click(screen.getByRole("button", { name: "Clear all filters" }))
  expect(screen.queryByRole("link", { name: "Coach 12" })).toBeNull()
})
it("waits for the user's own profile before choosing the management destination", () => {
  state.ownProfile = undefined
  const view = render(<CoachesPage />)
  expect(screen.queryByRole("link", { name: "Become a coach" })).toBeNull()
  state.ownProfile = { _id: "mine" }
  view.rerender(<CoachesPage />)
  expect(screen.getByRole("link", { name: "Manage your coaching profile" })).toHaveAttribute(
    "href",
    "/coaches/mine"
  )
})
