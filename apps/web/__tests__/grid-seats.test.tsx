import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SeatAnnouncements, SeatDetail } from "@/components/grid/seat-announcements"
import { SeatWorkspace } from "@/components/grid/seat-workspace"
import type { Id } from "@/lib/convex"

const RACE_SEAT_NAME = /Race seat/
const PAYMENT_ACTION = /pay|book/i
const PRICE_FIELD = /price|deposit/i
const MISSING_EVENT = /Event unavailable/

const state = vi.hoisted(() => ({
  accountKey: "first",
  ready: true,
  signedIn: true,
  query: vi.fn(),
  mutate: vi.fn(),
  workspace: {
    teams: [] as unknown[],
    announcements: [] as unknown[],
    driverProfileId: "driver" as string | null,
  },
  row: {
    _id: "seat",
    teamId: "team",
    eventId: "event",
    title: "Race seat",
    description: "Join us for a race",
    status: "open",
    availableSeats: 2,
    team: { name: "Team", location: "Track" },
    event: { title: "Race", date: "2099-05-01" },
  },
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: state.ready,
    isSignedIn: state.signedIn,
    isLoading: false,
    user: state.signedIn ? { id: "driver" } : null,
    accountKey: state.accountKey,
  }),
  useAccountActivity: () => () => true,
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    if (name === "grid:list") return [state.row]
    if (name === "grid:get") return state.row
    if (name === "grid:workspace") return state.workspace
    throw new Error(name)
  },
  useMutation: () => state.mutate,
}))
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "true")
  state.accountKey = "first"
  state.ready = true
  state.signedIn = true
  state.workspace = { teams: [], announcements: [] as unknown[], driverProfileId: "driver" }
  state.mutate.mockReset().mockResolvedValue({ conversationId: "conversation" })
  state.query.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})
it("makes no new queries with the rollout disabled", () => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "false")
  render(
    <>
      <SeatAnnouncements />
      <SeatDetail id={"seat" as Id<"seatAnnouncements">} />
      <SeatWorkspace />
    </>
  )
  expect(state.query).not.toHaveBeenCalled()
  expect(screen.getAllByText("Open Seats")).toHaveLength(3)
})
it("renders an announcement with an event date and no checkout", () => {
  render(<SeatAnnouncements />)
  expect(screen.getByRole("link", { name: RACE_SEAT_NAME })).toHaveAttribute(
    "href",
    "/motorsports/seats/seat"
  )
  expect(screen.queryByRole("button", { name: PAYMENT_ACTION })).toBeNull()
})
it("preserves sign-in return path and skips private queries until auth ready", () => {
  state.ready = false
  state.signedIn = false
  render(<SeatDetail id={"seat" as Id<"seatAnnouncements">} />)
  expect(screen.getByRole("link", { name: "Sign in to inquire" })).toHaveAttribute(
    "href",
    "/sign-in?redirect_url=%2Fmotorsports%2Fseats%2Fseat"
  )
  expect(state.query).toHaveBeenCalledWith("grid:workspace", "skip")
  expect(state.mutate).not.toHaveBeenCalled()
})
it("requires a driver profile instead of permitting a message", () => {
  state.workspace.driverProfileId = null
  render(<SeatDetail id={"seat" as Id<"seatAnnouncements">} />)
  expect(screen.getByRole("link", { name: "Create a driver profile to inquire" })).toBeVisible()
  expect(screen.queryByRole("button", { name: "Send inquiry" })).toBeNull()
})
it("submits one explicit inquiry and opens its existing conversation", async () => {
  render(<SeatDetail id={"seat" as Id<"seatAnnouncements">} />)
  fireEvent.change(screen.getByLabelText("Introduce yourself to the team"), {
    target: { value: "I am available and have several years of track experience." },
  })
  fireEvent.click(screen.getByRole("button", { name: "Send inquiry" }))
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Open your conversation →" })).toHaveAttribute(
      "href",
      "/messages/conversation"
    )
  )
  expect(state.mutate).toHaveBeenCalledTimes(1)
  expect(state.mutate).toHaveBeenCalledWith({
    id: "seat",
    message: "I am available and have several years of track experience.",
  })
})
it("owner management waits for account readiness", () => {
  state.ready = false
  render(<SeatWorkspace />)
  expect(state.query).not.toHaveBeenCalled()
  expect(state.mutate).not.toHaveBeenCalled()
})

it("clears inquiry state and ignores an old session’s pending response", async () => {
  let resolve!: (value: { conversationId: string }) => void
  state.mutate.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r
    })
  )
  const view = render(<SeatDetail id={"seat" as Id<"seatAnnouncements">} />)
  fireEvent.change(screen.getByLabelText("Introduce yourself to the team"), {
    target: { value: "This message belongs only to the first session." },
  })
  fireEvent.click(screen.getByRole("button", { name: "Send inquiry" }))
  state.accountKey = "second"
  view.rerender(<SeatDetail id={"seat" as Id<"seatAnnouncements">} />)
  expect(screen.getByLabelText("Introduce yourself to the team")).toHaveValue("")
  resolve({ conversationId: "old-private-conversation" })
  await waitFor(() =>
    expect(screen.queryByRole("link", { name: "Open your conversation →" })).toBeNull()
  )
})

it("publishes an event-specific announcement with informational seat counts only", async () => {
  state.workspace.teams = [
    {
      _id: "team",
      name: "Team",
      events: [{ _id: "event", title: "Race", date: "2099-05-01", type: "race" }],
    },
  ]
  render(<SeatWorkspace />)
  fireEvent.change(screen.getByLabelText("Team"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Race or practice event"), { target: { value: "event" } })
  fireEvent.change(screen.getByLabelText("Announcement title"), { target: { value: "Race seat" } })
  fireEvent.change(screen.getByLabelText("Announcement description"), {
    target: { value: "Looking for an experienced driver for the next race." },
  })
  fireEvent.change(screen.getByLabelText("Open seats"), { target: { value: "2" } })
  fireEvent.click(screen.getByRole("button", { name: "Publish announcement" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith({
      teamId: "team",
      eventId: "event",
      title: "Race seat",
      description: "Looking for an experienced driver for the next race.",
      availableSeats: 2,
    })
  )
  expect(screen.queryByLabelText(PRICE_FIELD)).toBeNull()
})
it("keeps an owner's missing-event history readable and closable", async () => {
  state.workspace.announcements = [{ ...state.row, event: null }]
  render(<SeatWorkspace />)
  expect(screen.getByText(MISSING_EVENT)).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Close announcement" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledExactlyOnceWith({ id: "seat", status: "closed" })
  )
})
