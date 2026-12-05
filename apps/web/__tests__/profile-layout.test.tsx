import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import ProfilePage from "@/app/profile/page"

const VERIFICATION_CLAIM = /Verified|verification|Identity confirmed/i
const state = vi.hoisted(() => ({
  userId: "account-a" as string | null,
  userName: "Synthetic Driver",
  accountKey: "session-a",
  ready: true,
  loading: false,
  profile: undefined as Record<string, unknown> | null | undefined,
  query: vi.fn(),
  save: vi.fn(),
  authorizeUpload: vi.fn(),
  updateImage: vi.fn(),
  fetch: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  handleError: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    user: state.userId
      ? {
          id: state.userId,
          fullName: state.userName,
          firstName: state.userName.split(" ")[0],
          emailAddresses: [{ emailAddress: "driver@example.test" }],
          createdAt: new Date(2024, 0, 15),
        }
      : null,
  }),
}))
vi.mock("@/hooks/useAccountAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAccountAuth")>()),
  useAccountAuth: () => ({
    user: state.userId ? { id: state.userId } : null,
    isReady: state.ready && !state.loading && !!state.userId,
    isLoading: state.loading,
    isSignedIn: !!state.userId,
    accountKey: state.accountKey,
  }),
}))
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }))
vi.mock("@/lib/error-handler", () => ({ handleErrorWithContext: state.handleError }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: state.ready, isLoading: state.loading }),
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    switch (name) {
      case "users:current":
        return state.profile
      case "reviews:getUserStats":
        return {
          averageRating: 4.8,
          totalReviews: 4,
          categoryAverages: {
            communication: 4.7,
            vehicleCondition: 4.8,
            professionalism: 4.9,
            overallExperience: 4.8,
          },
        }
      case "reservations:getByUser":
        return [{ status: "completed" }, { status: "pending" }, { status: "completed" }]
      case "favorites:getUserFavorites":
        return [{ _id: "saved-one" }, { _id: "saved-two" }]
      default:
        throw new Error(`Unexpected query ${name}`)
    }
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(fn)) {
      case "users:updateProfile":
        return state.save
      case "users:updateProfileImage":
        return state.updateImage
      case "r2:generateProfileImageUploadUrl":
        return state.authorizeUpload
      default:
        throw new Error(`Unexpected mutation ${getFunctionName(fn)}`)
    }
  },
}))
const originalProfile = {
  name: "Synthetic Driver",
  email: "driver@example.test",
  phone: "555-0100",
  bio: "Original track background.",
  location: "Monterey, CA",
  experience: "Advanced",
  interests: ["HPDE"],
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function edit() {
  fireEvent.click(screen.getByRole("button", { name: "Edit Profile" }))
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "Edit your profile" }))
}
function photo() {
  return new File(["synthetic-image-bytes"], "profile.png", { type: "image/png" })
}
beforeEach(() => {
  vi.clearAllMocks()
  state.userId = "account-a"
  state.userName = "Synthetic Driver"
  state.accountKey = "session-a"
  state.ready = true
  state.loading = false
  state.profile = { ...originalProfile }
  state.save.mockReset().mockResolvedValue(undefined)
  state.authorizeUpload.mockReset().mockResolvedValue({
    url: "https://upload.example.test/profile",
    key: "images/profiles/account-a/photo.png",
  })
  state.updateImage.mockReset().mockResolvedValue(undefined)
  state.fetch.mockReset().mockResolvedValue({ ok: true })
  vi.stubGlobal("fetch", state.fetch)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("does not subscribe while account readiness is pending or unavailable, and gives guests a sign-in link", () => {
  state.loading = true
  const view = render(<ProfilePage />)
  expect(screen.getByText("Loading your profile…")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
  state.loading = false
  state.ready = false
  view.rerender(<ProfilePage />)
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to connect to your account")
  expect(state.query).not.toHaveBeenCalled()
  state.userId = null
  view.rerender(<ProfilePage />)
  expect(screen.getByRole("heading", { name: "Please sign in" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/sign-in?redirect_url=%2Fprofile"
  )
  expect(state.query).not.toHaveBeenCalled()
  expect(state.save).not.toHaveBeenCalled()
})

it("describes contact presence without claiming verification or revealing contact values", () => {
  render(<ProfilePage />)
  const contact = screen.getByRole("region", { name: "Contact details" })
  expect(within(contact).getAllByText("Added")).toHaveLength(2)
  expect(within(contact).queryByText(VERIFICATION_CLAIM)).toBeNull()
  expect(screen.queryByText("driver@example.test")).toBeNull()
  expect(screen.queryByText("555-0100")).toBeNull()
  expect(within(contact).getByRole("link", { name: "Account settings" })).toHaveAttribute(
    "href",
    "/settings"
  )
  expect(state.save).not.toHaveBeenCalled()
  expect(state.query).toHaveBeenCalledWith("users:current", {})
  expect(state.query).toHaveBeenCalledWith("reviews:getUserStats", { userId: "account-a" })
  expect(state.query).toHaveBeenCalledWith("reservations:getByUser", {
    userId: "account-a",
    role: "renter",
  })
  expect(state.query).toHaveBeenCalledWith("favorites:getUserFavorites", {})
})

it("lets users add/remove interests and cancel drafts without writing", () => {
  render(<ProfilePage />)
  edit()
  change("Bio", "Unsaved bio")
  change("Location", "Austin, TX")
  change("Interests", " GT3 ")
  fireEvent.keyDown(screen.getByLabelText("Interests"), { key: "Enter" })
  expect(screen.getByRole("button", { name: "Remove GT3" })).toBeVisible()
  change("Interests", "GT3")
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  expect(screen.getAllByRole("button", { name: "Remove GT3" })).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "Remove HPDE" }))
  expect(screen.queryByRole("button", { name: "Remove HPDE" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.getByText("Original track background.")).toBeVisible()
  expect(screen.getByText("HPDE")).toBeVisible()
  expect(screen.queryByText("GT3")).toBeNull()
  expect(state.save).not.toHaveBeenCalled()
})

it("submits the existing profile payload exactly once while busy", async () => {
  const pending = deferred<void>()
  state.save.mockReturnValueOnce(pending.promise)
  render(<ProfilePage />)
  edit()
  change("Bio", "Updated biography")
  change("Location", "Austin, TX")
  fireEvent.keyDown(screen.getByLabelText("Experience level"), { key: "ArrowDown" })
  fireEvent.keyDown(screen.getByRole("option", { name: "Intermediate" }), { key: "Enter" })
  change("Interests", "GT3")
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  submit()
  submit()
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.save).toHaveBeenCalledWith({
    name: "Synthetic Driver",
    email: "driver@example.test",
    bio: "Updated biography",
    location: "Austin, TX",
    experience: "Intermediate",
    interests: ["HPDE", "GT3"],
  })
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled()
  expect(screen.getByLabelText("Bio")).toBeDisabled()
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
  await act(async () => pending.resolve())
  expect(screen.queryByRole("form")).toBeNull()
  expect(state.success).toHaveBeenCalledWith("Profile updated successfully")
})

it("retains editable draft values after a failed save", async () => {
  state.save.mockRejectedValueOnce(new Error("Synthetic save error"))
  render(<ProfilePage />)
  edit()
  change("Bio", "Keep this unsaved biography")
  submit()
  await waitFor(() => expect(state.handleError).toHaveBeenCalled())
  expect(screen.getByLabelText("Bio")).toHaveValue("Keep this unsaved biography")
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled()
  expect(state.success).not.toHaveBeenCalled()
})

it("validates photo type and size locally before authorizing an upload", () => {
  render(<ProfilePage />)
  const input = screen.getByLabelText("Profile photo")
  fireEvent.change(input, {
    target: { files: [new File(["synthetic"], "photo.svg", { type: "image/svg+xml" })] },
  })
  expect(state.error).toHaveBeenLastCalledWith("Please select JPEG, PNG, or WebP")
  const oversized = photo()
  Object.defineProperty(oversized, "size", { value: 5 * 1024 * 1024 + 1 })
  fireEvent.change(input, { target: { files: [oversized] } })
  expect(state.error).toHaveBeenLastCalledWith("Image size must be less than 5MB")
  expect(state.authorizeUpload).not.toHaveBeenCalled()
  expect(state.fetch).not.toHaveBeenCalled()
  expect(state.updateImage).not.toHaveBeenCalled()
})

it("uses only the authorized upload URL, PUT body and issued r2Key", async () => {
  render(<ProfilePage />)
  const file = photo()
  fireEvent.change(screen.getByLabelText("Profile photo"), { target: { files: [file] } })
  await waitFor(() =>
    expect(state.updateImage).toHaveBeenCalledWith({ r2Key: "images/profiles/account-a/photo.png" })
  )
  expect(state.authorizeUpload).toHaveBeenCalledWith({})
  expect(state.fetch).toHaveBeenCalledWith("https://upload.example.test/profile", {
    method: "PUT",
    body: file,
    headers: { "Content-Type": "image/png" },
  })
  expect(state.authorizeUpload.mock.invocationCallOrder[0]).toBeLessThan(
    state.fetch.mock.invocationCallOrder[0] as number
  )
  expect(state.success).toHaveBeenCalledWith("Profile picture updated successfully")
})

it("does not save an uploaded key when the PUT finishes after a session switch", async () => {
  const pending = deferred<{ ok: boolean }>()
  state.fetch.mockReturnValueOnce(pending.promise)
  const view = render(<ProfilePage />)
  fireEvent.change(screen.getByLabelText("Profile photo"), { target: { files: [photo()] } })
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(1))
  state.userId = "account-b"
  state.userName = "Second Driver"
  state.accountKey = "session-b"
  state.profile = { ...originalProfile, name: "Second Driver" }
  view.rerender(<ProfilePage />)
  await act(async () => pending.resolve({ ok: true }))
  expect(state.updateImage).not.toHaveBeenCalled()
  expect(state.success).not.toHaveBeenCalled()
})

it("discards a new profile draft on cancel when no stored profile exists", () => {
  state.profile = null
  render(<ProfilePage />)
  edit()
  change("Bio", "Unsaved new-profile biography")
  change("Location", "Austin, TX")
  change("Interests", "GT3")
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.queryByText("Unsaved new-profile biography")).toBeNull()
  expect(screen.queryByText("Austin, TX")).toBeNull()
  expect(screen.queryByText("GT3")).toBeNull()
  expect(screen.getByRole("button", { name: "Add a bio" })).toBeVisible()
  expect(state.save).not.toHaveBeenCalled()
})
