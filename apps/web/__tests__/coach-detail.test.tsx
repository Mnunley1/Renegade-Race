import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { Suspense } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import CoachDetailPage from "@/app/coaches/[id]/page"

const state = vi.hoisted(() => ({
  coach: undefined as Record<string, unknown> | null | undefined,
  calendar: undefined as
    | {
        availability: { date: string; isAvailable: boolean }[]
        bookings: { startDate: string; endDate: string }[]
      }
    | undefined,
  reviews: undefined as
    | { reviews: Record<string, unknown>[]; stats: { totalReviews: number; averageRating: number } }
    | undefined,
  signedIn: true,
  query: vi.fn(),
  view: vi.fn(),
  toggle: vi.fn(),
  error: vi.fn(),
  booking: vi.fn(),
  contact: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ isSignedIn: state.signedIn }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: state.error } }))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    if (name === "coachProfiles:getById") return state.coach
    if (name === "coachAvailability:getCalendarData") return state.calendar
    if (name === "coachingReviews:getByCoach") return state.reviews
    throw new Error(`Unexpected query ${name}`)
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn) === "coachProfiles:incrementViewCount" ? state.view : state.toggle,
}))
vi.mock("@/components/coach-booking-dialog", () => ({
  CoachBookingDialog: (props: {
    open: boolean
    startDate: Date
    endDate: Date
    hourlyRate?: number
  }) => {
    state.booking(props)
    return props.open ? (
      <div aria-label="Review coaching request" role="dialog">
        Review request
      </div>
    ) : null
  },
}))
vi.mock("@/components/coach-contact-dialog", () => ({
  CoachContactDialog: (props: { open: boolean }) => {
    state.contact(props)
    return props.open ? (
      <div aria-label="Message coach" role="dialog">
        Compose message
      </div>
    ) : null
  },
}))
// Calendar behavior is checked through its actual controlled props, without
// depending on a particular rendered month or a test clock's timezone.
vi.mock("@workspace/ui/components/calendar", () => ({
  Calendar: ({
    disabled,
    onSelect,
  }: {
    disabled: (date: Date) => boolean
    onSelect: (range: { from: Date; to?: Date }) => void
  }) => (
    <div>
      <button
        disabled={disabled(new Date(2031, 0, 1))}
        onClick={() => onSelect({ from: new Date(2031, 0, 1), to: new Date(2031, 0, 1) })}
        type="button"
      >
        Choose open day
      </button>
      <button disabled={disabled(new Date(2031, 0, 2))} type="button">
        Reserved day
      </button>
      <button disabled={disabled(new Date(2031, 0, 4))} type="button">
        Blocked day
      </button>
      <button disabled={disabled(new Date(2020, 0, 1))} type="button">
        Past day
      </button>
      <button
        onClick={() => onSelect({ from: new Date(2031, 0, 5), to: new Date(2031, 0, 6) })}
        type="button"
      >
        Choose open range
      </button>
      <button
        onClick={() => onSelect({ from: new Date(2031, 0, 1), to: new Date(2031, 0, 6) })}
        type="button"
      >
        Range across blocked dates
      </button>
    </div>
  ),
}))
const fixture = {
  _id: "coach",
  user: { name: "Morgan Reyes" },
  isOwner: false,
  isActive: true,
  racingType: "real-world",
  headline: "Track coaching",
  bio: "Track-day preparation\nSession debrief",
  location: "Austin, TX",
  yearsExperience: 12,
  specialties: ["HPDE", "GT3"],
  certifications: ["Instructor"],
  tracksCoachedAt: ["COTA"],
  hourlyRate: 18025,
  halfDayRate: 60050,
  fullDayRate: 110001,
  verificationStatus: "pending",
}
const params = Promise.resolve({ id: "coach" })
async function mount() {
  let result: ReturnType<typeof render>
  await act(async () => {
    await params
    result = render(
      <Suspense fallback={<p>Resolving profile...</p>}>
        <CoachDetailPage params={params} />
      </Suspense>
    )
  })
  return result!
}
beforeEach(() => {
  state.coach = { ...fixture }
  state.calendar = {
    availability: [{ date: "2031-01-04", isAvailable: false }],
    bookings: [{ startDate: "2031-01-02", endDate: "2031-01-03" }],
  }
  state.reviews = { reviews: [], stats: { totalReviews: 0, averageRating: 0 } }
  state.signedIn = true
  vi.clearAllMocks()
  state.view.mockResolvedValue(null)
  state.toggle.mockResolvedValue(false)
})
afterEach(cleanup)

it("keeps loading distinct from an unavailable profile", async () => {
  state.coach = undefined
  const view = await mount()
  expect(screen.queryByRole("heading", { name: "Coach not found" })).toBeNull()
  state.coach = null
  view.rerender(<CoachDetailPage params={params} />)
  expect(screen.getByRole("heading", { name: "Coach not found" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Browse all coaches" })).toHaveAttribute(
    "href",
    "/coaches"
  )
})
it("retains the public facts and exact rates without unsupported verification labels", async () => {
  await mount()
  expect(screen.getByRole("heading", { name: "Morgan Reyes", level: 1 })).toBeVisible()
  expect(screen.getByText("MR")).toBeVisible()
  expect(screen.getByText("HPDE")).toBeVisible()
  expect(screen.getByText("Instructor")).toBeVisible()
  expect(screen.getByText("COTA")).toBeVisible()
  expect(screen.getByText("$180.25")).toBeVisible()
  expect(screen.getByText("$600.50")).toBeVisible()
  expect(screen.getByText("$1,100.01")).toBeVisible()
  expect(screen.queryByText("Verified coach")).toBeNull()
  expect(screen.getByRole("button", { name: "Request session" })).toBeDisabled()
  expect(state.view).toHaveBeenCalledTimes(1)
  expect(screen.getByRole("link", { name: "All coaches" }).querySelector("button")).toBeNull()
})
it("expands the mobile calendar and preserves date guards and booking dialog props", async () => {
  await mount()
  fireEvent.click(screen.getByRole("button", { name: "Choose dates" }))
  expect(screen.getByRole("button", { name: "Choose dates" })).toHaveAttribute(
    "aria-expanded",
    "true"
  )
  expect(screen.getByRole("button", { name: "Reserved day" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Blocked day" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Past day" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Choose open range" }))
  fireEvent.click(screen.getByRole("button", { name: "Request session" }))
  expect(screen.getByRole("dialog", { name: "Review coaching request" })).toBeVisible()
  expect(state.booking).toHaveBeenLastCalledWith(
    expect.objectContaining({
      hourlyRate: 18025,
      startDate: new Date(2031, 0, 5),
      endDate: new Date(2031, 0, 6),
    })
  )
  expect(state.toggle).not.toHaveBeenCalled()
})
it("rejects ranges crossing reserved or blocked days and clears a selection", async () => {
  await mount()
  fireEvent.click(screen.getByRole("button", { name: "Choose dates" }))
  fireEvent.click(screen.getByRole("button", { name: "Range across blocked dates" }))
  expect(state.error).toHaveBeenCalledWith(
    "That range includes an unavailable day — pick dates that are all open."
  )
  expect(state.booking).toHaveBeenLastCalledWith(
    expect.objectContaining({
      startDate: new Date(2031, 0, 1),
      endDate: new Date(2031, 0, 1),
      open: false,
    })
  )
  fireEvent.click(screen.getByRole("button", { name: "Clear session dates" }))
  expect(screen.getByRole("button", { name: "Request session" })).toBeDisabled()
})
it("keeps booking unavailable while calendar data is pending", async () => {
  state.calendar = undefined
  await mount()
  fireEvent.click(screen.getByRole("button", { name: "Choose dates" }))
  expect(screen.getByText("Loading availability...")).toBeVisible()
  expect(screen.getByRole("button", { name: "Choose open day" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Request session" })).toBeDisabled()
})
it("preserves guest sign-in and inactive-profile restrictions", async () => {
  state.signedIn = false
  const view = await mount()
  expect(screen.getByRole("button", { name: "Message coach" })).toBeDisabled()
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in")
  state.signedIn = true
  state.coach = { ...fixture, isActive: false }
  view.rerender(<CoachDetailPage params={params} />)
  expect(screen.getByText("Profile hidden")).toBeVisible()
  expect(screen.getByRole("button", { name: "Message coach" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Request session" })).toBeDisabled()
})
it("preserves owner controls and dashboard access without self-booking", async () => {
  state.coach = { ...fixture, isOwner: true }
  await mount()
  expect(screen.getByRole("link", { name: "Edit profile" })).toHaveAttribute(
    "href",
    "/coach/onboarding"
  )
  expect(screen.getByRole("link", { name: "coach dashboard" })).toHaveAttribute(
    "href",
    "/coach/dashboard"
  )
  expect(screen.queryByRole("button", { name: "Request session" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Message coach" })).toBeNull()
  expect(state.query).toHaveBeenCalledWith("coachAvailability:getCalendarData", "skip")
  expect(state.view).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Hide profile" }))
  expect(state.toggle).toHaveBeenCalledWith({ profileId: "coach" })
})
it("keeps a contact-only coach usable without creating a booking", async () => {
  state.coach = {
    ...fixture,
    hourlyRate: undefined,
    halfDayRate: undefined,
    fullDayRate: undefined,
  }
  await mount()
  expect(screen.queryByRole("button", { name: "Request session" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Contact coach" }))
  expect(screen.getByRole("dialog", { name: "Message coach" })).toBeVisible()
  expect(state.booking).not.toHaveBeenCalled()
})
it("preserves reviews, verification and public contact destinations", async () => {
  state.coach = {
    ...fixture,
    verificationStatus: "verified",
    contactInfo: { email: "coach@example.test", phone: "5550000" },
    socialLinks: {
      instagram: "@trackcoach",
      twitter: "trackcoach",
      linkedin: "trackcoach",
      website: "example.test",
    },
  }
  state.reviews = {
    stats: { totalReviews: 1, averageRating: 5 },
    reviews: [
      {
        _id: "review",
        reviewer: { name: "Guest" },
        rating: 5,
        title: "Great session",
        review: "Useful feedback",
      },
    ],
  }
  await mount()
  expect(screen.getByText("Verified coach")).toBeVisible()
  expect(screen.getByText("Useful feedback")).toBeVisible()
  expect(screen.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible()
  expect(screen.getByRole("link", { name: "coach@example.test" })).toHaveAttribute(
    "href",
    "mailto:coach@example.test"
  )
  expect(screen.getByRole("link", { name: "Instagram" })).toHaveAttribute(
    "href",
    "https://instagram.com/trackcoach"
  )
  expect(screen.getByRole("link", { name: "Website" })).toHaveAttribute(
    "href",
    "https://example.test"
  )
})
