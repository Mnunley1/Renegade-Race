import { act, cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TeamCalendar } from "@/components/team-calendar"
import type { Id } from "@/lib/convex"

type Event = {
  _id: string
  title: string
  date: string
  type: string
}
const state = vi.hoisted(() => ({
  events: undefined as Event[] | undefined,
  query: vi.fn(),
  rsvp: vi.fn(),
  create: vi.fn(),
  scroll: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    state.query(getFunctionName(ref), args)
    return state.events
  },
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "teamEvents:rsvp") return state.rsvp
    if (name === "teamEvents:create") return state.create
    throw new Error(`Unexpected mutation: ${name}`)
  },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const teamId = "team-a" as Id<"teams">
const fixtures = [
  { _id: "event-old", title: "Past track meeting", date: "2020-03-01", type: "meeting" },
  { _id: "event-future", title: "Future track day", date: "2099-06-20", type: "practice" },
]
beforeEach(() => {
  vi.clearAllMocks()
  state.events = fixtures
  state.rsvp.mockResolvedValue(undefined)
  window.history.replaceState({}, "", "/motorsports/teams/team-a")
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: state.scroll,
  })
})
afterEach(() => {
  cleanup()
  window.history.replaceState({}, "", "/")
})

it("resolves an exact event anchor after asynchronous team events load, without another query", () => {
  window.history.replaceState({}, "", "/motorsports/teams/team-a#event-event-future")
  state.events = undefined
  const view = render(<TeamCalendar isOwner={false} teamId={teamId} />)
  expect(state.scroll).not.toHaveBeenCalled()
  state.events = fixtures
  view.rerender(<TeamCalendar isOwner={false} teamId={teamId} />)
  const event = screen.getByRole("article", { name: "Future track day" })
  expect(event).toHaveAttribute("id", "event-event-future")
  expect(event).toHaveAttribute("tabindex", "-1")
  expect(event).toHaveFocus()
  expect(state.scroll).toHaveBeenCalledExactlyOnceWith({ block: "center" })
  expect(
    state.query.mock.calls.every(
      ([name, args]) => name === "teamEvents:getByTeam" && args.teamId === teamId
    )
  ).toBe(true)
  expect(state.create).not.toHaveBeenCalled()
  expect(state.rsvp).not.toHaveBeenCalled()
})

it("reaches past events and handles hash changes without refocusing on live data refreshes", () => {
  window.history.replaceState({}, "", "/motorsports/teams/team-a#event-event-old")
  const view = render(<TeamCalendar isOwner={false} teamId={teamId} />)
  expect(screen.getByRole("article", { name: "Past track meeting" })).toHaveFocus()
  state.events = [...fixtures]
  view.rerender(<TeamCalendar isOwner={false} teamId={teamId} />)
  expect(state.scroll).toHaveBeenCalledTimes(1)
  act(() => {
    window.history.replaceState({}, "", "/motorsports/teams/team-a#event-event-future")
    window.dispatchEvent(new HashChangeEvent("hashchange"))
  })
  expect(screen.getByRole("article", { name: "Future track day" })).toHaveFocus()
  expect(state.scroll).toHaveBeenCalledTimes(2)
})

it.each([
  "#event-other-team",
  "#event-event-future-extra",
  "#event-%E0%A4%A",
  "#unrelated",
])("ignores unknown or malformed fragment %s without looking it up or mutating events", (hash) => {
  window.history.replaceState({}, "", `/motorsports/teams/team-a${hash}`)
  render(<TeamCalendar isOwner={false} teamId={teamId} />)
  expect(state.scroll).not.toHaveBeenCalled()
  expect(state.query).toHaveBeenCalledExactlyOnceWith("teamEvents:getByTeam", { teamId })
  expect(state.create).not.toHaveBeenCalled()
  expect(state.rsvp).not.toHaveBeenCalled()
})

it("keeps owner creation visibility and the existing explicit RSVP payload", async () => {
  const user = userEvent.setup()
  const view = render(<TeamCalendar isOwner={false} teamId={teamId} />)
  expect(screen.queryByRole("button", { name: "Add Event" })).toBeNull()
  const past = screen.getByRole("article", { name: "Past track meeting" })
  expect(within(past).queryByRole("button", { name: "Going" })).toBeNull()
  const future = screen.getByRole("article", { name: "Future track day" })
  await user.click(within(future).getByRole("button", { name: "Going" }))
  expect(state.rsvp).toHaveBeenCalledExactlyOnceWith({ eventId: "event-future", status: "going" })
  view.rerender(<TeamCalendar isOwner teamId={teamId} />)
  expect(screen.getByRole("button", { name: "Add Event" })).toBeVisible()
  expect(state.create).not.toHaveBeenCalled()
})

it("keeps date-only event labels and today’s RSVP available in the viewer’s timezone", () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2099, 4, 1, 12))
    state.events = [
      { _id: "event-today", title: "Today at the track", date: "2099-05-01", type: "practice" },
    ]
    render(<TeamCalendar isOwner={false} teamId={teamId} />)
    const event = screen.getByRole("article", { name: "Today at the track" })
    expect(within(event).getByText("5/1/2099")).toBeVisible()
    expect(within(event).getByRole("button", { name: "Going" })).toBeVisible()
    expect(within(event).queryByText("Past")).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
