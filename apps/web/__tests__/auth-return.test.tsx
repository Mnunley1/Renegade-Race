import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import SignInPage from "@/app/(auth)/sign-in/[[...sign-in]]/page"
import SignUpPage from "@/app/(auth)/sign-up/[[...sign-up]]/page"
import SsoCallbackPage from "@/app/(auth)/sso-callback/page"
import VerifyEmailPage from "@/app/(auth)/verify-email/page"

const mock = vi.hoisted(() => ({
  params: "",
  push: vi.fn(),
  setActive: vi.fn(),
  create: vi.fn(),
  prepare: vi.fn(),
  verify: vi.fn(),
  oauth: vi.fn(),
  callback: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mock.params),
  useRouter: () => ({ push: mock.push }),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isSignedIn: false, isLoaded: true }),
  useSignIn: () => ({
    isLoaded: true,
    setActive: mock.setActive,
    signIn: {
      create: mock.create,
      authenticateWithRedirect: mock.oauth,
      prepareFirstFactor: mock.prepare,
      attemptFirstFactor: mock.verify,
    },
  }),
  useSignUp: () => ({
    isLoaded: true,
    setActive: mock.setActive,
    signUp: {
      create: mock.create,
      unverifiedFields: ["email_address"],
      prepareEmailAddressVerification: mock.prepare,
      attemptEmailAddressVerification: mock.verify,
      authenticateWithRedirect: mock.oauth,
    },
  }),
  AuthenticateWithRedirectCallback: (props: unknown) => {
    mock.callback(props)
    return <p>Completing sign in</p>
  },
}))
vi.mock("@/components/auth/otp-input", () => ({
  OtpInput: ({ onChange, value }: { onChange: (value: string) => void; value: string }) => (
    <input
      aria-label="Verification code"
      onChange={(e) => onChange(e.target.value)}
      value={value}
    />
  ),
}))
const GOOGLE_BUTTON = /Continue with Google/
const returnPath = "/checkout?vehicleId=vehicle&resume=1"
const query = `redirect_url=${encodeURIComponent(returnPath)}`
beforeEach(() => {
  vi.resetAllMocks()
  mock.params = query
  mock.create.mockResolvedValue({ status: "complete", createdSessionId: "session" })
  mock.verify.mockResolvedValue({ status: "complete", createdSessionId: "session" })
  mock.prepare.mockResolvedValue(undefined)
  mock.setActive.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it.each([
  SignInPage,
  SignUpPage,
])("preserves a validated checkout return through account crosslinks and Google", (Page) => {
  render(<Page />)
  const destination = Page === SignInPage ? "/sign-up" : "/sign-in"
  const links = screen.getAllByRole("link")
  expect(
    links.some(
      (link) =>
        link.getAttribute("href") ===
        `${destination}?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1`
    )
  ).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: GOOGLE_BUTTON }))
  expect(mock.oauth).toHaveBeenCalledWith({
    strategy: "oauth_google",
    redirectUrl: "/sso-callback?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1",
    redirectUrlComplete: returnPath,
  })
})
it("preserves the destination while creating an account that requires email verification", async () => {
  mock.create.mockResolvedValue({ status: "missing_requirements" })
  render(<SignUpPage />)
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.submit(screen.getByRole("button", { name: "Create account" }).closest("form")!)
  await waitFor(() => expect(mock.prepare).toHaveBeenCalledWith({ strategy: "email_code" }))
  expect(mock.push).toHaveBeenCalledWith(
    "/verify-email?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1"
  )
})
it("returns a completed signup to checkout after activating the session", async () => {
  render(<SignUpPage />)
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.submit(screen.getByRole("button", { name: "Create account" }).closest("form")!)
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith(returnPath))
  expect(mock.setActive).toHaveBeenCalledWith({ session: "session" })
})
it("preserves the destination through email verification and its back link", async () => {
  render(<VerifyEmailPage />)
  expect(screen.getByRole("link", { name: "Go back" })).toHaveAttribute(
    "href",
    "/sign-up?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1"
  )
  fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), {
    target: { value: "424242" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }))
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith(returnPath))
  expect(mock.setActive).toHaveBeenCalledWith({ session: "session" })
})
it("gives OAuth completion and account transfer the same checkout destination", () => {
  render(<SsoCallbackPage />)
  expect(mock.callback).toHaveBeenCalledWith(
    expect.objectContaining({
      signInFallbackRedirectUrl: returnPath,
      signUpFallbackRedirectUrl: returnPath,
      signInUrl: "/sign-in?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1",
      signUpUrl: "/sign-up?redirect_url=%2Fcheckout%3FvehicleId%3Dvehicle%26resume%3D1",
    })
  )
})
it.each([
  SignInPage,
  SignUpPage,
])("uses a safe fallback for malicious auth return input", (Page) => {
  mock.params = "redirect_url=%2F%2Fevil.example"
  render(<Page />)
  fireEvent.click(screen.getByRole("button", { name: GOOGLE_BUTTON }))
  expect(mock.oauth).toHaveBeenCalledWith(expect.objectContaining({ redirectUrlComplete: "/" }))
})

const emailAttempt = {
  status: "needs_first_factor",
  supportedFirstFactors: [
    { strategy: "password" },
    { strategy: "email_code", emailAddressId: "provider-email-id" },
  ],
}
async function requestSignInCode() {
  mock.create.mockResolvedValue(emailAttempt)
  render(<SignInPage />)
  fireEvent.click(screen.getByRole("button", { name: "Use an email code instead" }))
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "driver@example.com" } })
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }))
  await screen.findByLabelText("Verification code")
}
function verifyCode() {
  fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "424242" } })
  fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }))
}
it("requests only the provider-supported email factor inside the app", async () => {
  await requestSignInCode()
  expect(mock.create).toHaveBeenCalledWith({ identifier: "driver@example.com" })
  expect(mock.prepare).toHaveBeenCalledWith({
    strategy: "email_code",
    emailAddressId: "provider-email-id",
  })
  expect(screen.getByLabelText("Email")).toBeDisabled()
  expect(screen.getByRole("button", { name: "Resend code" })).toBeDisabled()
  expect(mock.setActive).not.toHaveBeenCalled()
})
it("awaits verified session activation before returning to the requested booking", async () => {
  mock.params = "redirect_url=%2Fmotorsports%2Fbookings%3Fview%3Dteam"
  let activate!: () => void
  mock.setActive.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        activate = resolve
      })
  )
  await requestSignInCode()
  verifyCode()
  await waitFor(() => expect(mock.setActive).toHaveBeenCalledWith({ session: "session" }))
  expect(mock.verify).toHaveBeenCalledWith({ strategy: "email_code", code: "424242" })
  expect(mock.push).not.toHaveBeenCalled()
  await act(async () => {
    activate()
    await Promise.resolve()
  })
  expect(mock.push).toHaveBeenCalledWith("/motorsports/bookings?view=team")
})
it("sanitizes the email-code return destination", async () => {
  mock.params = "redirect_url=https%3A%2F%2Fevil.example"
  await requestSignInCode()
  verifyCode()
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith("/"))
})
it.each([
  "needs_second_factor",
  "needs_first_factor",
  "needs_client_trust",
  "pending",
])("does not activate incomplete email-code sign-in (%s)", async (status) => {
  mock.verify.mockResolvedValueOnce({ status, createdSessionId: "must-not-activate" })
  await requestSignInCode()
  verifyCode()
  expect(await screen.findByRole("alert")).toHaveTextContent("Additional verification is required")
  expect(mock.setActive).not.toHaveBeenCalled()
  expect(mock.push).not.toHaveBeenCalled()
})
it("does not activate a complete response without a session ID", async () => {
  mock.verify.mockResolvedValueOnce({ status: "complete", createdSessionId: null })
  await requestSignInCode()
  verifyCode()
  await screen.findByRole("alert")
  expect(mock.setActive).not.toHaveBeenCalled()
})
it.each([
  "Invalid code",
  "This verification has expired",
])("allows retry after provider rejection: %s", async (message) => {
  mock.verify.mockRejectedValueOnce({ errors: [{ message }] })
  await requestSignInCode()
  verifyCode()
  expect(await screen.findByRole("alert")).toHaveTextContent(message)
  expect(mock.setActive).not.toHaveBeenCalled()
  expect(mock.push).not.toHaveBeenCalled()
  verifyCode()
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith(returnPath))
})
it("refuses email-code preparation when the provider does not offer it", async () => {
  mock.create.mockResolvedValueOnce({
    status: "needs_first_factor",
    supportedFirstFactors: [{ strategy: "password" }],
  })
  render(<SignInPage />)
  fireEvent.click(screen.getByRole("button", { name: "Use an email code instead" }))
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "driver@example.com" } })
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("not available")
  expect(mock.prepare).not.toHaveBeenCalled()
  expect(mock.setActive).not.toHaveBeenCalled()
})
it("clears the old factor and code when changing email or returning to passwords", async () => {
  await requestSignInCode()
  fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "123456" } })
  fireEvent.click(screen.getByRole("button", { name: "Change email" }))
  expect(screen.queryByLabelText("Verification code")).not.toBeInTheDocument()
  expect(screen.getByLabelText("Email")).toBeEnabled()
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }))
  expect(await screen.findByLabelText("Verification code")).toHaveValue("")
  fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }))
  expect(screen.getByLabelText("Password")).toHaveValue("")
  expect(mock.setActive).not.toHaveBeenCalled()
})
it("keeps password sign-in and its validated return working", async () => {
  render(<SignInPage />)
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "driver@example.com" } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "existing-password" } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith(returnPath))
  expect(mock.create).toHaveBeenCalledWith({
    identifier: "driver@example.com",
    password: "existing-password",
  })
  expect(mock.setActive).toHaveBeenCalledWith({ session: "session" })
})
it("keeps resend disabled for thirty seconds and reuses the provider factor", async () => {
  await requestSignInCode()
  vi.useFakeTimers()
  // Reset the flow so its cooldown timer is created under the fake clock.
  fireEvent.click(screen.getByRole("button", { name: "Change email" }))
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }))
    await Promise.resolve()
  })
  expect(screen.getByRole("button", { name: "Resend code" })).toBeDisabled()
  act(() => vi.advanceTimersByTime(30_000))
  expect(screen.getByRole("button", { name: "Resend code" })).toBeEnabled()
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }))
    await Promise.resolve()
  })
  expect(mock.prepare).toHaveBeenLastCalledWith({
    strategy: "email_code",
    emailAddressId: "provider-email-id",
  })
  expect(screen.getByRole("button", { name: "Resend code" })).toBeDisabled()
})
