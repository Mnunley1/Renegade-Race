import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { type ReactNode, Suspense, useEffect, useRef } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import TeamOrganizationPage from "@/app/motorsports/organization/page"
import CreateTeamProfilePage from "@/app/motorsports/profile/team/page"
import TeamDetailPage from "@/app/motorsports/teams/[id]/page"
import { TeamOrganizationLink, TeamOrganizationSignup } from "@/components/grid/team-organization"
import type { Id } from "@/lib/convex"

const state = vi.hoisted(() => ({
  role: "org:member",
  edit: "",
  canManage: true as boolean | undefined,
  ready: true,
  teamLoaded: true,
  upload: vi.fn(),
  query: vi.fn(),
  action: vi.fn(),
  mutation: vi.fn(),
  push: vi.fn(),
  team: {
    _id: "team",
    isActive: true,
    name: "Existing Team",
    ownerId: "owner",
    description: "Race together",
    location: "Austin",
    racingType: "real-world",
    specialties: [],
    requirements: [],
    availableSeats: 1,
    contactInfo: {},
  },
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: { id: "member" } }),
  useOrganization: () => ({
    isLoaded: true,
    organization: { id: "org_a", name: "Apex" },
    membership: { role: state.role },
  }),
  OrganizationSwitcher: () => <div>Organization switcher</div>,
  OrganizationProfile: () => <div>Organization membership controls</div>,
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({ isReady: state.ready, accountKey: "member-org_a" }),
  useAccountActivity: () => {
    const ref = useRef(true)
    useEffect(
      () => () => {
        ref.current = false
      },
      []
    )
    return () => ref.current
  },
}))
vi.mock("@/components/team-calendar", () => ({
  TeamCalendar: ({ isOwner }: { isOwner: boolean }) =>
    isOwner ? <button type="button">Create team event</button> : null,
}))
vi.mock("@/components/team-roster", () => ({
  TeamRoster: ({ isOwner }: { isOwner: boolean }) =>
    isOwner ? <p>Owner roster controls</p> : null,
}))
vi.mock("@/components/team-application-form", () => ({ TeamApplicationForm: () => null }))
vi.mock("@/components/profile-analytics", () => ({ ProfileAnalytics: () => null }))
vi.mock("@/components/grid/team-applications-review", () => ({
  TeamApplicationsReview: () => <p>Review team applications</p>,
}))
vi.mock("@/components/account-auth-boundary", () => ({
  AccountAuthBoundary: ({ children }: { children: () => ReactNode }) => children(),
}))
vi.mock("@convex-dev/r2/react", () => ({ useUploadFile: () => state.upload }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
  usePathname: () => "/motorsports/profile/team",
  useSearchParams: () => new URLSearchParams(state.edit ? `edit=${state.edit}` : ""),
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    if (name === "teams:getById") return state.teamLoaded ? state.team : undefined
    if (name === "teams:getSimilar") return []
    if (name === "teamOrganizations:capabilities")
      return state.canManage === undefined
        ? undefined
        : { canManage: state.canManage, isOwner: false, organizationId: "org_a" }
    if (name === "teamOrganizations:managedTeams") return [state.team]
    throw new Error(name)
  },
  useAction: (fn: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
    state.action(getFunctionName(fn), args),
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
    state.mutation(getFunctionName(fn), args),
}))

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TEAM_ORGANIZATIONS_ENABLED", "true")
  state.role = "org:member"
  state.edit = ""
  state.canManage = true
  state.ready = true
  state.teamLoaded = true
  state.upload.mockReset()
  state.team.isActive = true
  state.query.mockClear()
  state.action.mockReset().mockResolvedValue({})
  state.mutation.mockReset().mockResolvedValue("new-team")
  state.push.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

it("keeps rollout-disabled workspaces free of organization queries", () => {
  vi.stubEnv("NEXT_PUBLIC_TEAM_ORGANIZATIONS_ENABLED", "false")
  render(<TeamOrganizationPage />)
  expect(
    screen.getByText("Shared team workspaces are not enabled in this environment yet.")
  ).toBeInTheDocument()
  expect(state.query).not.toHaveBeenCalled()
})

it("lets members select shared team management without offering membership admin rights", () => {
  const onChange = vi.fn()
  render(<TeamOrganizationSignup checked={false} onChange={onChange} />)
  fireEvent.click(screen.getByRole("checkbox"))
  expect(onChange).toHaveBeenCalledWith(true)
  expect(screen.getByText("Organization switcher")).toBeInTheDocument()
})

it("requires an organization admin for owner linking", async () => {
  const view = render(<TeamOrganizationLink teamId={"team" as Id<"teams">} />)
  expect(screen.getByRole("button", { name: "Link team to Apex" })).toBeDisabled()
  state.role = "org:admin"
  view.rerender(<TeamOrganizationLink teamId={"team" as Id<"teams">} />)
  fireEvent.click(screen.getByRole("button", { name: "Link team to Apex" }))
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Team linked."))
  expect(state.action).toHaveBeenCalledWith("teamOrganizations:bindExisting", { teamId: "team" })
})

it("verifies the active organization before creating a shared team", async () => {
  render(<CreateTeamProfilePage />)
  fireEvent.click(screen.getByRole("checkbox", { name: "Share this team with Apex members" }))
  fireEvent.submit(screen.getByRole("button", { name: "Create Team Profile" }).closest("form")!)
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "teams:create",
      expect.objectContaining({ linkOrganization: true })
    )
  )
  expect(state.action).toHaveBeenCalledWith("teamOrganizations:verifyActiveOrganization", {})
  expect(state.action.mock.invocationCallOrder[0]).toBeLessThan(
    state.mutation.mock.invocationCallOrder[0]!
  )
})

it("does not create a team after leaving during organization verification", async () => {
  let resolve!: (value: unknown) => void
  state.action.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  const view = render(<CreateTeamProfilePage />)
  fireEvent.click(screen.getByRole("checkbox", { name: "Share this team with Apex members" }))
  fireEvent.submit(screen.getByRole("button", { name: "Create Team Profile" }).closest("form")!)
  view.unmount()
  await act(async () => resolve({}))
  expect(state.mutation).not.toHaveBeenCalled()
  expect(state.push).not.toHaveBeenCalled()
})

it("updates an authorized existing team instead of creating another profile", async () => {
  state.edit = "team"
  render(<CreateTeamProfilePage />)
  expect(screen.getByDisplayValue("Existing Team")).toBeInTheDocument()
  fireEvent.submit(screen.getByRole("button", { name: "Save Team Profile" }).closest("form")!)
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "teams:update",
      expect.objectContaining({ teamId: "team", name: "Existing Team" })
    )
  )
  expect(state.mutation).not.toHaveBeenCalledWith("teams:create", expect.anything())
  expect(state.action).not.toHaveBeenCalled()
})

it("waits for the account handshake before submitting a shared profile or uploading a logo", async () => {
  state.ready = false
  const view = render(<CreateTeamProfilePage />)
  fireEvent.click(screen.getByRole("checkbox", { name: "Share this team with Apex members" }))
  const submit = screen.getByRole("button", { name: "Create Team Profile" })
  expect(submit).toBeDisabled()
  fireEvent.submit(submit.closest("form")!)
  const logo = view.container.querySelector('input[type="file"]')!
  expect(logo).toBeDisabled()
  fireEvent.change(logo, {
    target: { files: [new File(["synthetic"], "team.png", { type: "image/png" })] },
  })
  expect(state.action).not.toHaveBeenCalled()
  expect(state.mutation).not.toHaveBeenCalled()
  expect(state.upload).not.toHaveBeenCalled()
  state.ready = true
  view.rerender(<CreateTeamProfilePage />)
  expect(submit).toBeEnabled()
  fireEvent.submit(submit.closest("form")!)
  await waitFor(() => expect(state.action).toHaveBeenCalled())
})

it("shows the saved racing type when the existing profile arrives asynchronously", async () => {
  state.edit = "team"
  state.teamLoaded = false
  const view = render(<CreateTeamProfilePage />)
  expect(screen.getByText("Loading team profile…")).toBeInTheDocument()
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
  state.teamLoaded = true
  view.rerender(<CreateTeamProfilePage />)
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Racing Type *" })).toHaveTextContent(
      "Real-World Racing"
    )
  )
  fireEvent.change(screen.getByRole("textbox", { name: "Description *" }), {
    target: { value: "Updated team description" },
  })
  fireEvent.submit(screen.getByRole("button", { name: "Save Team Profile" }).closest("form")!)
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith(
      "teams:update",
      expect.objectContaining({
        teamId: "team",
        racingType: "real-world",
        description: "Updated team description",
      })
    )
  )
})

it("offers membership refresh to returning invited members", async () => {
  render(<TeamOrganizationPage />)
  fireEvent.click(screen.getByRole("button", { name: "Refresh team access" }))
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Team access refreshed.")
  )
  expect(state.action).toHaveBeenCalledWith("teamOrganizations:verifyActiveOrganization", {})
  expect(screen.getByText("Organization membership controls")).toBeInTheDocument()
})

it("gives organization members team tools without owner roster or deletion controls", async () => {
  const params = Promise.resolve({ id: "team" })
  await act(async () => {
    render(
      <Suspense fallback="Loading">
        <TeamDetailPage params={params} />
      </Suspense>
    )
    await params
  })
  expect(screen.getByRole("link", { name: "Edit Team" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Create team event" })).toBeInTheDocument()
  expect(screen.getByText("Review team applications")).toBeInTheDocument()
  expect(screen.queryByText("Owner roster controls")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Delete Team" })).not.toBeInTheDocument()
})

it("lets a verified organization member reactivate a hidden team", async () => {
  state.team.isActive = false
  const params = Promise.resolve({ id: "team" })
  await act(async () => {
    render(
      <Suspense fallback="Loading">
        <TeamDetailPage params={params} />
      </Suspense>
    )
    await params
  })
  expect(screen.getByText("Your team profile is currently hidden")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Make Visible" }))
  await waitFor(() =>
    expect(state.mutation).toHaveBeenCalledWith("teams:update", { teamId: "team", isActive: true })
  )
})

it("does not expose a hidden team's management tools to an unrelated user", async () => {
  state.team.isActive = false
  state.canManage = false
  const params = Promise.resolve({ id: "team" })
  await act(async () => {
    render(
      <Suspense fallback="Loading">
        <TeamDetailPage params={params} />
      </Suspense>
    )
    await params
  })
  expect(screen.getByText("Team not found")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Make Visible" })).not.toBeInTheDocument()
  expect(screen.queryByRole("link", { name: "Edit Team" })).not.toBeInTheDocument()
})

it("waits for capabilities before deciding whether a hidden team is unavailable", async () => {
  state.team.isActive = false
  state.canManage = undefined
  const params = Promise.resolve({ id: "team" })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <Suspense fallback="Loading">
        <TeamDetailPage params={params} />
      </Suspense>
    )
    await params
  })
  expect(screen.queryByText("Team not found")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Make Visible" })).not.toBeInTheDocument()
  state.canManage = true
  view.rerender(
    <Suspense fallback="Loading">
      <TeamDetailPage params={params} />
    </Suspense>
  )
  expect(screen.getByRole("button", { name: "Make Visible" })).toBeInTheDocument()
})
