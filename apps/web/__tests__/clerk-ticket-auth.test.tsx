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
    signUp: { create: state.createSignUp },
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
