import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PaddockAttachment } from "@/components/paddock/paddock-attachment"
import { PaddockDiscussion } from "@/components/paddock/paddock-discussion"
import { PaddockFeed } from "@/components/paddock/paddock-feed"

const SHARED_SEAT = /Open seat Shared open seat/
const POST_LABEL = "What’s happening at the track?"
const DRAFT_FAILURE = /Your draft is still here/
const UNAVAILABLE_PICKER = /Linked items are unavailable right now/
const vehicle: PaddockAttachment = {
  type: "vehicle",
  id: "vehicle-document",
  title: "BMW M3",
  href: "/vehicles/vehicle-document",
}
const coach: PaddockAttachment = {
  type: "coach",
  id: "coach-document",
  title: "Track Coach",
  href: "/coaches/coach-document",
}
const trackEvent: PaddockAttachment = {
  type: "event",
  id: "event-document",
  title: "Winter practice",
  href: "/motorsports/teams/team-document#event-event-document",
  date: "2031-01-04",
}
type FeedPost = {
  _kind: "post"
  _id: string
  createdAt: number
  content: string
  author: { name: string; profileHref: string }
  reactionCount: number
  commentCount: number
  attachments?: PaddockAttachment[]
}
const state = vi.hoisted(() => ({
  userId: "member" as string | null,
  session: "session-a",
  ready: true,
  loading: false,
  feed: [] as FeedPost[] | undefined,
  post: undefined as FeedPost | null | undefined,
  options: { vehicle: undefined, coach: undefined, event: undefined, seat: undefined } as Record<
    PaddockAttachment["type"],
    PaddockAttachment[] | undefined
  >,
  optionsError: false,
  queries: vi.fn(),
  create: vi.fn(),
  react: vi.fn(),
  comment: vi.fn(),
  removeComment: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    isSignedIn: !!state.userId,
    user: state.userId ? { id: state.userId, firstName: "Member" } : null,
  }),
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: !!state.userId,
    userId: state.userId,
    sessionId: state.session,
  }),
}))
vi.mock("@/hooks/useAccountAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAccountAuth")>()),
  // useAccountActivity remains the real mounted-session guard.
  useAccountAuth: () => ({
    isReady: state.ready,
    isLoading: state.loading,
    isSignedIn: !!state.userId,
    user: state.userId ? { id: state.userId } : null,
    accountKey: JSON.stringify([state.userId, state.session]),
  }),
}))
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: state.loading, isAuthenticated: state.ready }),
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.queries(name, args)
    if (args === "skip") return
    switch (name) {
      case "posts:listFeed":
        return state.feed
      case "posts:listAttachmentOptions": {
        if (state.optionsError) throw new Error("Attachment endpoint unavailable")
        return state.options[(args as { type: PaddockAttachment["type"] }).type]
      }
      case "grid:get":
        return {
          _id: (args as { id: string }).id,
          title: "Shared open seat",
          status: "open",
          availableSeats: 2,
          team: { name: "Racing team" },
          event: { date: "2099-05-01" },
        }
      case "posts:discover":
        return { vehicles: [], coaches: [], events: [] }
      case "posts:listOnlineNow":
      case "posts:listComments":
        return []
      case "posts:getPost":
        return state.post
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "posts:createPost":
        return state.create
      case "posts:toggleReaction":
        return state.react
      case "posts:addComment":
        return state.comment
      case "posts:deleteComment":
        return state.removeComment
      default:
        throw new Error(`Unexpected mutation ${getFunctionName(fn)}`)
    }
  },
}))
function feedPost(id: string, attachment?: PaddockAttachment): FeedPost {
  return {
    _kind: "post",
    _id: id,
    createdAt: Date.now(),
    content: `Update ${id}`,
    author: { name: "Track member", profileHref: "/profile/member" },
    reactionCount: 1,
    commentCount: 0,
    attachments: attachment ? [attachment] : [],
  }
}
async function attach(user: ReturnType<typeof userEvent.setup>, item: PaddockAttachment) {
  await user.click(screen.getByRole("button", { name: "Link a car, coach or event" }))
  const picker = within(screen.getByRole("dialog", { name: "Link to your update" }))
  const label = { vehicle: "Vehicle", coach: "Coach", event: "Track event", seat: "Open seat" }[
    item.type
  ]
  await user.click(picker.getByRole("button", { name: label }))
  await user.click(picker.getByRole("button", { name: (name) => name.startsWith(item.title) }))
}
function attachmentLink(item: PaddockAttachment) {
  const link = screen.getAllByRole("link").find((row) => row.getAttribute("href") === item.href)
  if (!link) throw new Error(`Missing attachment link ${item.href}`)
  return link
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED", "true")
  state.userId = "member"
  state.session = "session-a"
  state.ready = true
  state.loading = false
  state.feed = []
  state.post = undefined
  state.options = { vehicle: [vehicle], coach: [coach], event: [trackEvent], seat: [] }
  state.optionsError = false
  state.queries.mockClear()
  state.create.mockReset().mockResolvedValue("new-post")
  state.react.mockReset().mockResolvedValue(null)
  state.comment.mockReset().mockResolvedValue(null)
  state.removeComment.mockReset().mockResolvedValue(null)
})
afterEach(() => {
  vi.unstubAllEnvs()
  cleanup()
  vi.restoreAllMocks()
})

it.each([
  "guest",
  "connecting",
])("keeps %s readers public and never loads a private following feed", async (mode) => {
  const user = userEvent.setup()
  state.ready = false
  state.userId = mode === "guest" ? null : "member"
  state.loading = mode === "connecting"
  state.feed = [feedPost("public")]
  render(<PaddockFeed />)
  expect(screen.getByText("Update public")).toBeVisible()
  expect(screen.queryByRole("form", { name: "Share a Paddock update" })).toBeNull()
  expect(screen.getByRole("button", { name: "React to post (1)" })).toBeDisabled()
  await user.click(screen.getByRole("button", { name: "Following" }))
  expect(state.queries).toHaveBeenCalledWith("posts:listFeed", "skip")
  expect(
    state.queries.mock.calls.some(
      ([name, args]) =>
        name === "posts:listFeed" &&
        args !== "skip" &&
        (args as { scope?: string }).scope === "following"
    )
  ).toBe(false)
  expect(state.create).not.toHaveBeenCalled()
  expect(state.react).not.toHaveBeenCalled()
  expect(state.queries.mock.calls.some(([name]) => name === "posts:listAttachmentOptions")).toBe(
    false
  )
})

it.each([
  { item: vehicle, field: "vehicleId" },
  { item: coach, field: "coachProfileId" },
  { item: trackEvent, field: "eventId" },
])("shares trimmed text with exactly one $field attachment", async ({ item, field }) => {
  const user = userEvent.setup()
  render(<PaddockFeed />)
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "  Ready for the track\n  " },
  })
  await attach(user, item)
  expect(attachmentLink(item)).toHaveAttribute("href", item.href)
  expect(state.create).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() =>
    expect(state.create).toHaveBeenCalledWith({ content: "Ready for the track", [field]: item.id })
  )
  expect(state.create).toHaveBeenCalledTimes(1)
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("")
  expect(screen.queryByRole("button", { name: "Remove linked item" })).toBeNull()
  expect(screen.getByText("Your update is in the paddock.")).toBeVisible()
})

it("replaces or removes a linked item without retaining hidden attachment IDs", async () => {
  const user = userEvent.setup()
  render(<PaddockFeed />)
  await attach(user, vehicle)
  await attach(user, coach)
  expect(attachmentLink(coach)).toBeVisible()
  expect(
    screen.getAllByRole("link").some((link) => link.getAttribute("href") === vehicle.href)
  ).toBe(false)
  await user.click(screen.getByRole("button", { name: "Remove linked item" }))
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "Text only after removing the link" },
  })
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() =>
    expect(state.create).toHaveBeenCalledWith({ content: "Text only after removing the link" })
  )
})

it("distinguishes picker loading and empty results, trims searches and resets search when changing types", async () => {
  const user = userEvent.setup()
  state.options.vehicle = undefined
  const view = render(<PaddockFeed />)
  await user.click(screen.getByRole("button", { name: "Link a car, coach or event" }))
  expect(screen.getByText("Finding connections…")).toBeVisible()
  state.options.vehicle = []
  view.rerender(<PaddockFeed />)
  expect(screen.getByText("No matching vehicles in recent listings.")).toBeVisible()
  const search = screen.getByRole("textbox", { name: "Search connections" })
  fireEvent.change(search, { target: { value: "  BMW  " } })
  expect(state.queries).toHaveBeenCalledWith("posts:listAttachmentOptions", "skip")
  expect(screen.getByText("Finding connections…")).toBeVisible()
  await waitFor(() =>
    expect(state.queries).toHaveBeenCalledWith("posts:listAttachmentOptions", {
      type: "vehicle",
      search: "BMW",
    })
  )
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Coach" }))
  expect(search).toHaveValue("")
  await waitFor(() =>
    expect(state.queries).toHaveBeenCalledWith("posts:listAttachmentOptions", {
      type: "coach",
      search: "",
    })
  )
  expect(
    within(screen.getByRole("dialog")).getByRole("button", { name: coach.title })
  ).toBeVisible()
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Track event" }))
  expect(state.queries).toHaveBeenCalledWith("posts:listAttachmentOptions", {
    type: "event",
    search: "",
  })
  expect(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Track event" })
  ).toHaveAttribute("aria-pressed", "true")
})

it("keeps text posting available if the attachment backend is unavailable", async () => {
  const user = userEvent.setup()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  state.optionsError = true
  render(<PaddockFeed />)
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "Text without a connection" },
  })
  await user.click(screen.getByRole("button", { name: "Link a car, coach or event" }))
  expect(screen.getByText(UNAVAILABLE_PICKER)).toBeVisible()
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }))
  await user.click(screen.getByRole("button", { name: "Post update" }))
  expect(state.create).toHaveBeenCalledWith({ content: "Text without a connection" })
})

it("retains a failed draft and its attachment for an explicit retry", async () => {
  const user = userEvent.setup()
  state.create.mockRejectedValueOnce(new Error("The linked event is no longer available"))
  render(<PaddockFeed />)
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "  Unsent draft  " },
  })
  await attach(user, trackEvent)
  await user.click(screen.getByRole("button", { name: "Post update" }))
  expect(await screen.findByRole("alert")).toHaveTextContent(DRAFT_FAILURE)
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("  Unsent draft  ")
  expect(attachmentLink(trackEvent)).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2))
  expect(state.create).toHaveBeenLastCalledWith({ content: "Unsent draft", eventId: trackEvent.id })
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("")
})

it("resets private drafts and attachments per session and ignores stale completion callbacks", async () => {
  const user = userEvent.setup()
  let reject: (error: Error) => void = () => {
    throw new Error("Post has not started")
  }
  state.create.mockImplementationOnce(
    () =>
      new Promise<string>((_resolve, no) => {
        reject = no
      })
  )
  const view = render(<PaddockFeed />)
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "Old session draft" },
  })
  await attach(user, vehicle)
  await user.click(screen.getByRole("button", { name: "Post update" }))
  state.session = "session-b"
  view.rerender(<PaddockFeed />)
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("")
  expect(screen.queryByRole("button", { name: "Remove linked item" })).toBeNull()
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "Next session draft" },
  })
  await act(async () => reject(new Error("Old request failed")))
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("Next session draft")
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.queryByText("Your update is in the paddock.")).toBeNull()
})

it("allows one post in flight and keeps all composer edits disabled until it settles", async () => {
  let finish: (id: string) => void = () => {
    throw new Error("Post has not started")
  }
  state.create.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve
      })
  )
  render(<PaddockFeed />)
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "One update" },
  })
  const form = screen.getByRole("form", { name: "Share a Paddock update" })
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(state.create).toHaveBeenCalledTimes(1)
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Link a car, coach or event" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Posting…" })).toBeDisabled()
  await act(async () => finish("new-post"))
  expect(screen.getByRole("textbox", { name: POST_LABEL })).toBeEnabled()
})

it("enforces the 5000-character maximum and does not submit whitespace-only content", async () => {
  render(<PaddockFeed />)
  const input = screen.getByRole("textbox", { name: POST_LABEL })
  expect(input).toHaveAttribute("maxlength", "5000")
  fireEvent.change(input, { target: { value: " \n " } })
  expect(screen.getByRole("button", { name: "Post update" })).toBeDisabled()
  fireEvent.submit(screen.getByRole("form", { name: "Share a Paddock update" }))
  expect(state.create).not.toHaveBeenCalled()
  // Programmatic values bypass the browser's maxlength; the submit guard still rejects them.
  fireEvent.change(input, { target: { value: "x".repeat(5001) } })
  fireEvent.submit(screen.getByRole("form", { name: "Share a Paddock update" }))
  expect(state.create).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "x".repeat(5000) } })
  fireEvent.submit(screen.getByRole("form", { name: "Share a Paddock update" }))
  expect(state.create).toHaveBeenCalledWith({ content: "x".repeat(5000) })
  await screen.findByText("Your update is in the paddock.")
})

it("renders resolved vehicle, coach and event destinations in the feed and discussion with local calendar dates", () => {
  state.feed = [
    feedPost("car-post", vehicle),
    feedPost("coach-post", coach),
    feedPost("event-post", trackEvent),
  ]
  const feedView = render(<PaddockFeed />)
  expect(attachmentLink(vehicle)).toHaveAttribute("href", "/vehicles/vehicle-document")
  expect(attachmentLink(coach)).toHaveAttribute("href", "/coaches/coach-document")
  expect(attachmentLink(trackEvent)).toHaveAttribute(
    "href",
    "/motorsports/teams/team-document#event-event-document"
  )
  expect(within(attachmentLink(trackEvent)).getByText("Jan 4, 2031")).toBeVisible()
  feedView.unmount()
  state.post = feedPost("event-post", trackEvent)
  render(<PaddockDiscussion postId="event-post" />)
  expect(attachmentLink(trackEvent)).toHaveAttribute("href", trackEvent.href)
  expect(within(attachmentLink(trackEvent)).getByText("Jan 4, 2031")).toBeVisible()
  expect(state.comment).not.toHaveBeenCalled()
  expect(state.create).not.toHaveBeenCalled()
})

it.each([
  undefined,
  "false",
])("never calls undeployed connection functions with rollout %s and still posts text", async (flag) => {
  vi.stubEnv("NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED", flag)
  state.optionsError = true
  const user = userEvent.setup()
  render(<PaddockFeed />)
  expect(screen.getByRole("button", { name: "Link a car, coach or event" })).toBeDisabled()
  expect(
    within(screen.getByRole("complementary", { name: "Paddock discovery" })).getByRole("link", {
      name: "Find a track car",
    })
  ).toHaveAttribute("href", "/vehicles")
  expect(
    state.queries.mock.calls.some(
      ([name]) => name === "posts:discover" || name === "posts:listAttachmentOptions"
    )
  ).toBe(false)
  await user.type(
    screen.getByRole("textbox", { name: "What’s happening at the track?" }),
    "Text still works"
  )
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() => expect(state.create).toHaveBeenCalledWith({ content: "Text still works" }))
})

it("retains a linked draft but requires removing it when connections are disabled", async () => {
  const user = userEvent.setup()
  const view = render(<PaddockFeed />)
  await user.type(
    screen.getByRole("textbox", { name: "What’s happening at the track?" }),
    "Keep my update"
  )
  await attach(user, coach)
  vi.stubEnv("NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED", "false")
  view.rerender(<PaddockFeed />)
  await user.click(screen.getByRole("button", { name: "Post update" }))
  expect(state.create).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toHaveTextContent("Remove the linked item")
  expect(screen.getByRole("textbox", { name: "What’s happening at the track?" })).toHaveValue(
    "Keep my update"
  )
  await user.click(screen.getByRole("button", { name: "Remove linked item" }))
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() => expect(state.create).toHaveBeenCalledWith({ content: "Keep my update" }))
})

it("gates open seat selection and new queries when rollout is off", async () => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "false")
  const user = userEvent.setup()
  render(<PaddockFeed />)
  await user.click(screen.getByRole("button", { name: "Link a car, coach or event" }))
  expect(screen.queryByRole("button", { name: "Open seat" })).toBeNull()
  expect(
    state.queries.mock.calls.some(([name, args]) => name === "grid:get" && args !== "skip")
  ).toBe(false)
})

it("publishes a seat link only on explicit submission", async () => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "true")
  state.options.seat = [
    {
      type: "seat",
      id: "seat-announcement",
      title: "Race seat",
      href: "/motorsports/seats/seat-announcement",
    },
  ]
  const user = userEvent.setup()
  render(<PaddockFeed />)
  await user.click(screen.getByRole("button", { name: "Link a car, coach or event" }))
  await user.click(screen.getByRole("button", { name: "Open seat" }))
  await user.click(screen.getByRole("button", { name: "Race seat" }))
  expect(state.create).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole("textbox", { name: POST_LABEL }), {
    target: { value: "Our race" },
  })
  await user.click(screen.getByRole("button", { name: "Post update" }))
  await waitFor(() =>
    expect(state.create).toHaveBeenCalledWith({
      content: "Our race",
      seatAnnouncementId: "seat-announcement",
    })
  )
})

it("previews a shared seat announcement without publishing or retaining another session’s text", async () => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "true")
  const id = "a".repeat(32)
  window.history.replaceState({}, "", `/paddock?seatAnnouncementId=${id}`)
  try {
    render(<PaddockFeed />)
    expect(await screen.findByRole("link", { name: SHARED_SEAT })).toHaveAttribute(
      "href",
      `/motorsports/seats/${id}`
    )
    expect(state.create).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: POST_LABEL })).toHaveValue("")
  } finally {
    window.history.replaceState({}, "", "/")
  }
})

it.each([
  false,
  true,
])("negotiates seat cards for feed and discussion only when both flags permit: %s", (enabled) => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", String(enabled))
  render(<PaddockFeed />)
  render(<PaddockDiscussion postId="post-a" />)
  for (const name of ["posts:listFeed", "posts:getPost"]) {
    const request = state.queries.mock.calls.find(
      ([fn, args]) => fn === name && args !== "skip"
    )?.[1]
    if (enabled) expect(request).toHaveProperty("includeSeatAnnouncements", true)
    else expect(request).not.toHaveProperty("includeSeatAnnouncements")
  }
})

it("omits capability arguments when Paddock connections are disabled even if Grid is enabled", () => {
  vi.stubEnv("NEXT_PUBLIC_GRID_SEATS_ENABLED", "true")
  vi.stubEnv("NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED", "false")
  render(<PaddockFeed />)
  render(<PaddockDiscussion postId="post-a" />)
  for (const [name, args] of state.queries.mock.calls) {
    if (["posts:listFeed", "posts:getPost"].includes(name) && args !== "skip")
      expect(args).not.toHaveProperty("includeSeatAnnouncements")
  }
})
