import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import CoachOnboardingPage from "@/app/coach/onboarding/page"

const state = vi.hoisted(() => ({
  signedIn: true,
  loaded: true,
  existing: null as Record<string, unknown> | null | undefined,
  current: { name: "Synthetic Coach" } as { name?: string } | null | undefined,
  clerkName: "Clerk Coach" as string | null,
  clerkUpdate: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateUser: vi.fn(),
  push: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  handleError: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isSignedIn: state.signedIn,
    isLoaded: state.loaded,
    user: state.signedIn
      ? {
          fullName: state.clerkName,
          firstName: "Clerk",
          lastName: "Coach",
          update: state.clerkUpdate,
        }
      : null,
  }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }))
vi.mock("sonner", () => ({ toast: { error: state.toastError, success: state.toastSuccess } }))
vi.mock("@/lib/error-handler", () => ({ handleErrorWithContext: state.handleError }))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "coachProfiles:getByUser":
        return state.existing
      case "users:current":
        return state.current
      default:
        throw new Error(`Unexpected query ${getFunctionName(fn)}`)
    }
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "coachProfiles:create":
        return state.create
      case "coachProfiles:update":
        return state.update
      case "users:updateProfile":
        return state.updateUser
      default:
        throw new Error(`Unexpected mutation ${getFunctionName(fn)}`)
    }
  },
}))
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function requiredFields() {
  change("Bio *", "Track instruction and driver development.")
  change("Location *", "Austin, TX")
  change("Specialties *", "GT3")
  change("Hourly ($)", "123.45")
}
function submit() {
  fireEvent.submit(screen.getByRole("form"))
}
beforeEach(() => {
  vi.clearAllMocks()
  state.signedIn = true
  state.loaded = true
  state.existing = null
  state.current = { name: "Synthetic Coach" }
  state.clerkName = "Clerk Coach"
  for (const fn of [state.clerkUpdate, state.create, state.update, state.updateUser])
    fn.mockReset().mockResolvedValue(undefined)
})
afterEach(cleanup)

it("requires sign-in before offering profile controls or any write", () => {
  state.signedIn = false
  render(<CoachOnboardingPage />)
  expect(screen.getByRole("heading", { name: "Sign in to become a coach" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/sign-in?redirect_url=/coach/onboarding"
  )
  expect(screen.queryByRole("form")).toBeNull()
  expect(state.create).not.toHaveBeenCalled()
  expect(state.update).not.toHaveBeenCalled()
  expect(state.updateUser).not.toHaveBeenCalled()
})

it("waits for the existing-profile lookup so a returning coach is not offered creation", () => {
  state.existing = undefined
  const view = render(<CoachOnboardingPage />)
  expect(screen.getByText("Loading your coaching profile...")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Create profile" })).toBeNull()
  state.existing = {
    _id: "coach-existing",
    bio: "Existing bio",
    location: "Monterey, CA",
    specialties: ["HPDE"],
    hourlyRate: 12345,
    halfDayRate: 55025,
  }
  view.rerender(<CoachOnboardingPage />)
  expect(screen.getByRole("heading", { name: "Edit your coach profile" })).toBeVisible()
  expect(screen.getByLabelText("Hourly ($)")).toHaveValue("123.45")
  expect(screen.getByLabelText("Half-day ($)")).toHaveValue("550.25")
  expect(state.create).not.toHaveBeenCalled()
})

it("groups existing fields into labelled sections without submitting on page view", () => {
  render(<CoachOnboardingPage />)
  expect(screen.getByRole("navigation", { name: "Profile sections" })).toBeVisible()
  for (const name of ["Public profile", "Coaching expertise", "Session rates", "Contact & links"])
    expect(screen.getByRole("region", { name })).toBeVisible()
  expect(screen.getByRole("link", { name: "Rates" })).toHaveAttribute("href", "#coach-rates")
  expect(screen.getByLabelText("Display name *")).toHaveValue("Synthetic Coach")
  expect(screen.getByLabelText("Racing type")).toBeVisible()
  expect(screen.getByLabelText("Specialties *")).toBeVisible()
  expect(screen.getByRole("button", { name: "Add Certifications" })).toBeVisible()
  expect(state.clerkUpdate).not.toHaveBeenCalled()
  expect(state.create).not.toHaveBeenCalled()
  expect(state.updateUser).not.toHaveBeenCalled()
})

it("preserves required-field and at-least-one-rate validation before any write", () => {
  render(<CoachOnboardingPage />)
  submit()
  expect(state.toastError).toHaveBeenLastCalledWith(
    "Bio, location, and at least one specialty are required"
  )
  change("Bio *", "Track coaching")
  change("Location *", "Austin, TX")
  change("Specialties *", "GT3")
  submit()
  expect(state.toastError).toHaveBeenLastCalledWith(
    "Set at least one rate (hourly, half-day, or full-day)"
  )
  change("Display name *", "null null")
  submit()
  expect(state.toastError).toHaveBeenLastCalledWith("Your name is required")
  expect(state.clerkUpdate).not.toHaveBeenCalled()
  expect(state.create).not.toHaveBeenCalled()
  expect(state.updateUser).not.toHaveBeenCalled()
})

it("flushes uncommitted expertise drafts and creates exact-cent rates through the existing payload", async () => {
  render(<CoachOnboardingPage />)
  requiredFields()
  change("Display name *", " Alex Example Coach ")
  change("Headline", "  GT3 coaching  ")
  change("Years of experience", "8")
  change("Certifications", "SCCA Instructor")
  change("Tracks you coach at", "Circuit of the Americas")
  change("Half-day ($)", "550.25")
  change("Full-day ($)", "900.01")
  change("Email", " alex@example.test ")
  change("Phone", " 555-555-5555 ")
  change("Instagram", " @trackcoach ")
  change("Website", " https://example.test ")
  fireEvent.keyDown(screen.getByLabelText("Racing type"), { key: "ArrowDown" })
  fireEvent.keyDown(screen.getByRole("option", { name: "Both" }), { key: "Enter" })
  // Leave each draft uncommitted before direct form submission, exercising the
  // established flush path rather than relying on a prior blur or Enter.
  change("Specialties *", "GT3")
  change("Certifications", "SCCA Instructor")
  change("Tracks you coach at", "Circuit of the Americas")
  submit()
  await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
  expect(state.clerkUpdate).toHaveBeenCalledWith({ firstName: "Alex", lastName: "Example Coach" })
  expect(state.updateUser).toHaveBeenCalledWith({ name: "Alex Example Coach" })
  expect(state.create).toHaveBeenCalledWith({
    headline: "GT3 coaching",
    bio: "Track instruction and driver development.",
    location: "Austin, TX",
    yearsExperience: 8,
    racingType: "both",
    specialties: ["GT3"],
    certifications: ["SCCA Instructor"],
    tracksCoachedAt: ["Circuit of the Americas"],
    hourlyRate: 12345,
    halfDayRate: 55025,
    fullDayRate: 90001,
    contactInfo: { email: "alex@example.test", phone: "555-555-5555" },
    socialLinks: { instagram: "@trackcoach", website: "https://example.test" },
  })
  expect(state.update).not.toHaveBeenCalled()
  expect(state.push).toHaveBeenCalledWith("/coach/dashboard")
})

it("hydrates and updates an existing profile without creating a duplicate", async () => {
  state.existing = {
    _id: "coach-existing",
    headline: "Existing headline",
    bio: "Existing bio",
    location: "Monterey, CA",
    yearsExperience: 12,
    racingType: "real-world",
    specialties: ["HPDE"],
    certifications: ["Instructor"],
    tracksCoachedAt: ["Laguna Seca"],
    hourlyRate: 12345,
    halfDayRate: 55025,
    contactInfo: { email: "coach@example.test" },
    socialLinks: { instagram: "@existing" },
  }
  render(<CoachOnboardingPage />)
  expect(screen.getByLabelText("Bio *")).toHaveValue("Existing bio")
  expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/coach/dashboard")
  change("Bio *", "Updated coaching biography")
  submit()
  await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({
      profileId: "coach-existing",
      bio: "Updated coaching biography",
      hourlyRate: 12345,
      halfDayRate: 55025,
      specialties: ["HPDE"],
      certifications: ["Instructor"],
      tracksCoachedAt: ["Laguna Seca"],
      contactInfo: { email: "coach@example.test", phone: undefined },
      socialLinks: { instagram: "@existing", website: undefined },
    })
  )
  expect(state.create).not.toHaveBeenCalled()
  expect(state.push).toHaveBeenCalledWith("/coach/dashboard")
})

it("retains form values after a failed save and does not navigate", async () => {
  state.create.mockRejectedValueOnce(new Error("Synthetic save error"))
  render(<CoachOnboardingPage />)
  requiredFields()
  submit()
  await waitFor(() => expect(state.handleError).toHaveBeenCalled())
  expect(screen.getByLabelText("Bio *")).toHaveValue("Track instruction and driver development.")
  expect(screen.getByLabelText("Hourly ($)")).toHaveValue("123.45")
  expect(screen.getByRole("button", { name: "Create profile" })).toBeEnabled()
  expect(state.push).not.toHaveBeenCalled()
})
