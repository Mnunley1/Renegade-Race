import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import SignInPage from "@/app/(auth)/sign-in/[[...sign-in]]/page"
import SignUpPage from "@/app/(auth)/sign-up/[[...sign-up]]/page"
import { authReturnLink } from "@/lib/auth-return"

const state = vi.hoisted(() => ({
  params: "",
  signedIn: false,
  loaded: true,
  createSignIn: vi.fn(),
  createSignUp: vi.fn(),
  prepareSignup: vi.fn(),
  setActive: vi.fn(),
  push: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.params),
  useRouter: () => ({ push: state.push }),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isSignedIn: state.signedIn, isLoaded: state.loaded }),
  useSignIn: () => ({
    isLoaded: state.loaded,
    setActive: state.setActive,
    signIn: { create: state.createSignIn },
  }),
  useSignUp: () => ({
    isLoaded: state.loaded,
    setActive: state.setActive,
    signUp: {
      create: state.createSignUp,
      unverifiedFields: ["email_address"],
      prepareEmailAddressVerification: state.prepareSignup,
    },
  }),
}))

const ticket = "synthetic-opaque-ticket"
const destination = "/motorsports/organization"
function params(status?: string) {
  return new URLSearchParams({
    __clerk_ticket: ticket,
    ...(status ? { __clerk_status: status } : {}),
    redirect_url: destination,
  }).toString()
}
beforeEach(() => {
  vi.clearAllMocks()
  state.signedIn = false
  state.loaded = true
  state.params = params("sign_in")
  state.createSignIn.mockReset().mockRejectedValue(new Error("Expired ticket"))
  state.createSignUp
    .mockReset()
    .mockResolvedValue({ status: "complete", createdSessionId: "new-session" })
  state.prepareSignup.mockReset().mockResolvedValue(undefined)
  state.setActive.mockReset().mockResolvedValue(undefined)
  window.history.replaceState(null, "", `/sign-in?${state.params}`)
})
afterEach(cleanup)

it("scrubs ticket and status before sending the opaque ticket to Clerk, including before SDK readiness", async () => {
  state.loaded = false
  const view = render(<SignInPage />)
  expect(window.location.search).not.toContain("__clerk_ticket")
  expect(window.location.search).not.toContain("__clerk_status")
  expect(state.createSignIn).not.toHaveBeenCalled()
  state.loaded = true
  view.rerender(<SignInPage />)
  await waitFor(() =>
    expect(state.createSignIn).toHaveBeenCalledWith({ strategy: "ticket", ticket })
  )
  expect(screen.getByRole("alert")).toHaveTextContent("expired or already been used")
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
})

it("retries an invalid ticket from memory after the URL has been scrubbed without falling back to password", async () => {
  render(<SignInPage />)
  await screen.findByRole("button", { name: "Try again" })
  expect(window.location.search).not.toContain(ticket)
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  await waitFor(() => expect(state.createSignIn).toHaveBeenCalledTimes(2))
  expect(state.createSignIn).toHaveBeenLastCalledWith({ strategy: "ticket", ticket })
  expect(state.createSignUp).not.toHaveBeenCalled()
})

it("activates only a completed Clerk ticket session and waits for activation without an already-signed-in redirect race", async () => {
  let finishActivation!: () => void
  state.createSignIn.mockResolvedValue({ status: "complete", createdSessionId: "ticket-session" })
  state.setActive.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishActivation = resolve
      })
  )
  const view = render(<SignInPage />)
  await waitFor(() => expect(state.setActive).toHaveBeenCalledWith({ session: "ticket-session" }))
  state.signedIn = true
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {
    /* Capture unexpected navigation errors. */
  })
  view.rerender(<SignInPage />)
  expect(errorSpy).not.toHaveBeenCalled()
  expect(state.createSignIn).toHaveBeenCalledTimes(1)
  // Unmount before releasing the request: stale activation must not navigate a new account page.
  view.unmount()
  await act(async () => finishActivation())
  expect(errorSpy).not.toHaveBeenCalled()
  errorSpy.mockRestore()
})

it("does not activate an incomplete ticket response", async () => {
  state.createSignIn.mockResolvedValue({ status: "needs_second_factor", createdSessionId: null })
  render(<SignInPage />)
  await screen.findByRole("alert")
  expect(state.setActive).not.toHaveBeenCalled()
})

it("does not activate a ticket whose Clerk verification completes after leaving the page", async () => {
  let finishVerification!: (value: unknown) => void
  state.createSignIn.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishVerification = resolve
      })
  )
  const view = render(<SignInPage />)
  await waitFor(() => expect(state.createSignIn).toHaveBeenCalledTimes(1))
  view.unmount()
  await act(async () =>
    finishVerification({ status: "complete", createdSessionId: "old-ticket-session" })
  )
  expect(state.setActive).not.toHaveBeenCalled()
})

it("does not replace another sign-in that completes while a ticket is being verified", async () => {
  let finishVerification!: (value: unknown) => void
  state.createSignIn.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishVerification = resolve
      })
  )
  const view = render(<SignInPage />)
  await waitFor(() => expect(state.createSignIn).toHaveBeenCalledTimes(1))
  state.signedIn = true
  view.rerender(<SignInPage />)
  await act(async () =>
    finishVerification({ status: "complete", createdSessionId: "old-ticket-session" })
  )
  expect(state.setActive).not.toHaveBeenCalled()
  expect(screen.getByRole("link", { name: "Continue to team workspace" })).toHaveAttribute(
    "href",
    destination
  )
})

it("preserves a new-user invitation when moving from sign-in to sign-up", () => {
  state.params = params("sign_up")
  render(<SignInPage />)
  expect(state.createSignIn).not.toHaveBeenCalled()
  expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute(
    "href",
    authReturnLink("/sign-up", destination, { ticket, status: "sign_up" })
  )
})

it("keeps invited signup behind terms consent and submits the ticket instead of an editable email", async () => {
  state.params = params("sign_up")
  render(<SignUpPage />)
  fireEvent.change(screen.getByLabelText("First Name"), { target: { value: "Synthetic" } })
  fireEvent.change(screen.getByLabelText("Last Name"), { target: { value: "Invitee" } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "synthetic-test-only" } })
  expect(screen.queryByLabelText("Email")).not.toBeInTheDocument()
  const form = screen.getByRole("button", { name: "Create account" }).closest("form")
  if (!form) throw new Error("Missing signup form")
  fireEvent.submit(form)
  expect(state.createSignUp).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.submit(form)
  await waitFor(() => expect(state.push).toHaveBeenCalledWith(destination))
  expect(state.createSignUp).toHaveBeenCalledWith({
    strategy: "ticket",
    ticket,
    firstName: "Synthetic",
    lastName: "Invitee",
    password: "synthetic-test-only",
  })
  expect(state.setActive).toHaveBeenCalledWith({ session: "new-session" })
})

it("does not create an account for an existing-user invitation on the signup route", () => {
  render(<SignUpPage />)
  expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
    "href",
    authReturnLink("/sign-in", destination, { ticket, status: "sign_in" })
  )
  expect(state.createSignUp).not.toHaveBeenCalled()
})

it.each([
  "sign_in",
  "complete",
])("does not replace an already signed-in identity for %s invitation URLs", (status) => {
  state.signedIn = true
  state.params = params(status)
  render(<SignInPage />)
  expect(state.createSignIn).not.toHaveBeenCalled()
  expect(state.setActive).not.toHaveBeenCalled()
  expect(screen.getByRole("link", { name: "Continue to team workspace" })).toHaveAttribute(
    "href",
    destination
  )
})

it("does not let an untrusted complete status grant authentication or an external redirect", () => {
  state.params = new URLSearchParams({
    __clerk_ticket: ticket,
    __clerk_status: "complete",
    redirect_url: "//evil.example",
  }).toString()
  render(<SignInPage />)
  expect(state.setActive).not.toHaveBeenCalled()
  expect(screen.getByRole("link", { name: "Continue to team workspace" })).toHaveAttribute(
    "href",
    "/sign-in"
  )
})

it("leaves failed ticket mode through a full document navigation rather than retaining same-route ticket state", async () => {
  render(<SignInPage />)
  await screen.findByRole("button", { name: "Try again" })
  const link = screen.getByRole("link", { name: "Use another sign-in method" })
  expect(link).toHaveAttribute("href", authReturnLink("/sign-in", destination))
  // Next Link intercepts clicks; an ordinary anchor must leave the in-memory ticket component.
  const click = new MouseEvent("click", { bubbles: true, cancelable: true })
  expect(link.dispatchEvent(click)).toBe(true)
})

function submitInvitedSignup() {
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.submit(screen.getByRole("button", { name: "Create account" }).closest("form")!)
}

it("does not activate an invited signup that completes after leaving the page", async () => {
  state.params = params("sign_up")
  let finish!: (value: unknown) => void
  state.createSignUp.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const view = render(<SignUpPage />)
  submitInvitedSignup()
  await waitFor(() => expect(state.createSignUp).toHaveBeenCalledTimes(1))
  view.unmount()
  await act(async () => finish({ status: "complete", createdSessionId: "stale-session" }))
  expect(state.setActive).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("does not replace another sign-in while invitation signup is pending", async () => {
  state.params = params("sign_up")
  let finish!: (value: unknown) => void
  state.createSignUp.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const view = render(<SignUpPage />)
  submitInvitedSignup()
  await waitFor(() => expect(state.createSignUp).toHaveBeenCalledTimes(1))
  state.signedIn = true
  view.rerender(<SignUpPage />)
  await act(async () => finish({ status: "complete", createdSessionId: "stale-session" }))
  expect(state.setActive).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("does not navigate after leaving while an invited signup session activates", async () => {
  state.params = params("sign_up")
  let finish!: () => void
  state.setActive.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const view = render(<SignUpPage />)
  submitInvitedSignup()
  await waitFor(() => expect(state.setActive).toHaveBeenCalled())
  view.unmount()
  await act(async () => finish())
  expect(state.push).not.toHaveBeenCalled()
})

it.each([
  "leave",
  "sign-in",
])("does not navigate when invited verification preparation finishes after %s", async (mode) => {
  state.params = params("sign_up")
  state.createSignUp.mockResolvedValue({ status: "missing_requirements" })
  let finish!: () => void
  state.prepareSignup.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const view = render(<SignUpPage />)
  submitInvitedSignup()
  await waitFor(() => expect(state.prepareSignup).toHaveBeenCalled())
  if (mode === "leave") view.unmount()
  else {
    state.signedIn = true
    view.rerender(<SignUpPage />)
  }
  await act(async () => finish())
  expect(state.push).not.toHaveBeenCalled()
  expect(state.setActive).not.toHaveBeenCalled()
})

it("does not run delayed invited verification recovery after leaving", async () => {
  state.params = params("sign_up")
  state.createSignUp.mockResolvedValue({ status: "missing_requirements" })
  state.prepareSignup.mockRejectedValue(new Error("Synthetic verification failure"))
  const timeout = vi.spyOn(window, "setTimeout")
  const view = render(<SignUpPage />)
  submitInvitedSignup()
  await screen.findByText(
    "Account created but failed to send verification email. Please try resending from the verification page."
  )
  const delayed = timeout.mock.calls.find((call) => call[1] === 2000)?.[0]
  expect(typeof delayed).toBe("function")
  view.unmount()
  if (typeof delayed === "function") act(() => delayed())
  expect(state.push).not.toHaveBeenCalled()
  timeout.mockRestore()
})
