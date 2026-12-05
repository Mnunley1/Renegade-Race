import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import SettingsPage from "@/app/settings/page"

const state = vi.hoisted(() => ({
  userId: "account-a" as string | null,
  session: "session-a",
  ready: true,
  loading: false,
  profile: {} as { stripeCustomerId?: string },
  preferences: {
    reservationUpdates: true,
    messages: true,
    reviewsAndRatings: true,
    paymentUpdates: true,
    marketing: false,
  },
  query: vi.fn(),
  update: vi.fn(),
  updatePassword: vi.fn(),
  createExternalAccount: vi.fn(),
  savePreferences: vi.fn(),
  paymentMethods: vi.fn(),
  invoices: vi.fn(),
  deletion: vi.fn(),
  setTheme: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => {
  const account = {
    id: "account-a",
    firstName: "Morgan",
    lastName: "Driver",
    fullName: "Morgan Driver",
    primaryEmailAddress: { emailAddress: "long-account-email@example.invalid" },
    primaryPhoneNumber: { phoneNumber: "+15555550100" },
    passwordEnabled: true,
    twoFactorEnabled: false,
    externalAccounts: [],
    update: state.update,
    updatePassword: state.updatePassword,
    createExternalAccount: state.createExternalAccount,
  }
  return {
    useUser: () => ({ isLoaded: true, user: state.userId ? account : null }),
    useAuth: () => ({ signOut: vi.fn(), sessionId: state.session, getToken: vi.fn() }),
    useReverification: (handler: unknown) => handler,
  }
})
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    user: state.userId ? { id: state.userId } : null,
    isReady: state.ready && !!state.userId,
    isLoading: state.loading,
    isSignedIn: !!state.userId,
    accountKey: JSON.stringify([state.userId, state.session]),
  }),
  useAccountActivity: () => () => true,
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: state.setTheme }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/error-handler", () => ({ handleErrorWithContext: vi.fn() }))
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref)
    state.query(name, args)
    if (args === "skip") return
    if (name === "users:getByExternalId") return state.profile
    if (name === "users:getNotificationPreferences") return state.preferences
    throw new Error(`Unexpected query ${name}`)
  },
  useMutation: () => state.savePreferences,
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "stripe:getCustomerPaymentMethods") return state.paymentMethods
    if (name === "stripe:getCustomerInvoices") return state.invoices
    if (name === "users:checkUserDeletionEligibility" || name === "users:requestAccountDeletion")
      return state.deletion
    throw new Error(`Unexpected action ${name}`)
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  state.userId = "account-a"
  state.session = "session-a"
  state.ready = true
  state.loading = false
  state.profile = {}
  state.update.mockResolvedValue(undefined)
  state.savePreferences.mockResolvedValue(undefined)
  state.paymentMethods.mockResolvedValue([])
  state.invoices.mockResolvedValue([])
})
afterEach(cleanup)

it("uses one settings navigation, identifies the active section and connects each control to its panel", async () => {
  const user = userEvent.setup()
  render(<SettingsPage />)
  expect(screen.getByRole("heading", { name: "Account settings" })).toBeVisible()
  const nav = screen.getByRole("navigation", { name: "Settings navigation" })
  expect(within(nav).getAllByRole("button")).toHaveLength(5)
  expect(within(nav).getByRole("button", { name: "Account" })).toHaveAttribute(
    "aria-current",
    "page"
  )
  for (const label of ["Security", "Billing", "Notifications", "Preferences", "Account"]) {
    const button = within(nav).getByRole("button", { name: label })
    await user.click(button)
    expect(button).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("region", { name: label })).toHaveAttribute("id", "settings-panel")
    expect(button).toHaveAttribute("aria-controls", "settings-panel")
    expect(
      within(nav)
        .getAllByRole("button")
        .filter((item) => item.hasAttribute("aria-current"))
    ).toHaveLength(1)
  }
  expect(state.deletion).not.toHaveBeenCalled()
  expect(state.updatePassword).not.toHaveBeenCalled()
  expect(state.createExternalAccount).not.toHaveBeenCalled()
})

it("keeps personal details distinct from the destructive account section", () => {
  render(<SettingsPage />)
  expect(screen.getByText("long-account-email@example.invalid")).toBeVisible()
  const personal = screen.getByText("Personal details").closest('[data-slot="card"]')
  const danger = screen.getByText("Danger Zone").closest('[data-slot="card"]')
  expect(personal).not.toBe(danger)
  expect(personal?.contains(screen.getByRole("button", { name: "Delete Account" }))).toBe(false)
  expect(danger).toHaveTextContent(
    "Active rental obligations or outstanding balances can block deletion"
  )
})

it("preserves editable names, provider-managed contact fields and cancel behavior", async () => {
  const user = userEvent.setup()
  render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Edit" }))
  expect(screen.getByLabelText("Email")).toBeDisabled()
  expect(screen.getByLabelText("Phone")).toBeDisabled()
  await user.clear(screen.getByLabelText("First Name"))
  await user.type(screen.getByLabelText("First Name"), "Changed")
  await user.click(screen.getByRole("button", { name: "Cancel" }))
  await user.click(screen.getByRole("button", { name: "Edit" }))
  expect(screen.getByLabelText("First Name")).toHaveValue("Morgan")
  expect(state.update).not.toHaveBeenCalled()
})

it("retains the trimmed Clerk name update payload", async () => {
  const user = userEvent.setup()
  render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Edit" }))
  await user.clear(screen.getByLabelText("First Name"))
  await user.type(screen.getByLabelText("First Name"), "  Alex  ")
  await user.click(screen.getByRole("button", { name: "Save Changes" }))
  expect(state.update).toHaveBeenCalledExactlyOnceWith({ firstName: "Alex", lastName: "Driver" })
})

it("preserves security controls without starting provider actions during navigation", async () => {
  const user = userEvent.setup()
  render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Security" }))
  expect(screen.getByText("Disabled")).toBeVisible()
  expect(screen.getByRole("button", { name: "Connect Google" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Change" }))
  expect(screen.getByLabelText("Current Password")).toHaveAttribute("type", "password")
  expect(screen.getByRole("button", { name: "Update Password" })).toBeDisabled()
  expect(state.updatePassword).not.toHaveBeenCalled()
  expect(state.createExternalAccount).not.toHaveBeenCalled()
})

it("preserves notification toggle state, dirty checks and save payload", async () => {
  const user = userEvent.setup()
  render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Notifications" }))
  expect(screen.getByRole("button", { name: "Save Preferences" })).toBeDisabled()
  await user.click(screen.getByRole("switch", { name: "Marketing & Promotions" }))
  expect(screen.getByText("Unsaved changes")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Save Preferences" }))
  expect(state.savePreferences).toHaveBeenCalledExactlyOnceWith({
    preferences: { ...state.preferences, marketing: true },
  })
})

it("retains billing queries, exact cents, invoice status and view/download controls", async () => {
  state.profile = { stripeCustomerId: "cus_synthetic" }
  state.invoices.mockResolvedValue([
    {
      id: "invoice",
      description: "Synthetic session",
      created: 1733011200,
      amount: 12025,
      currency: "usd",
      status: "paid",
      hostedInvoiceUrl: "https://example.invalid/invoice",
      invoicePdf: "https://example.invalid/invoice.pdf",
    },
  ])
  const user = userEvent.setup()
  render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Billing" }))
  expect(await screen.findByText("$120.25")).toBeVisible()
  expect(screen.getByText("Paid")).toBeVisible()
  expect(screen.getByRole("button", { name: "View" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Download invoice PDF" })).toBeVisible()
  expect(state.paymentMethods).toHaveBeenCalledWith({ customerId: "cus_synthetic" })
  expect(state.invoices).toHaveBeenCalledWith({ customerId: "cus_synthetic", limit: 10 })
})

it("keeps appearance choices and resets local navigation and drafts when the account session changes", async () => {
  const user = userEvent.setup()
  const view = render(<SettingsPage />)
  await user.click(screen.getByRole("button", { name: "Preferences" }))
  await user.click(screen.getByRole("button", { name: "System" }))
  expect(screen.getByRole("menuitem", { name: "Light" })).toBeVisible()
  expect(screen.getByRole("menuitem", { name: "Dark" })).toBeVisible()
  await user.keyboard("{Escape}")
  expect(state.setTheme).not.toHaveBeenCalled()
  state.session = "session-b"
  view.rerender(<SettingsPage />)
  expect(screen.getByRole("region", { name: "Account" })).toBeVisible()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("waits for account readiness and offers a settings return path to guests without private queries", async () => {
  state.ready = false
  state.loading = true
  const view = render(<SettingsPage />)
  expect(screen.getByText("Loading your settings…")).toBeVisible()
  expect(state.query).not.toHaveBeenCalled()
  state.loading = false
  state.userId = null
  view.rerender(<SettingsPage />)
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/sign-in?redirect_url=%2Fsettings"
  )
  await waitFor(() => expect(state.query).not.toHaveBeenCalled())
})
