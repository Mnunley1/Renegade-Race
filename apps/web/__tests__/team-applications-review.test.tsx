import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TeamApplicationsReview } from "@/components/grid/team-applications-review"
import type { Id } from "@/lib/convex"

const m = vi.hoisted(() => ({ update: vi.fn(), applications: [] as Record<string, unknown>[] }))
vi.mock("convex/react", () => ({ useQuery: () => m.applications, useMutation: () => m.update }))
vi.mock("@/lib/convex", () => ({
  api: { teamApplications: { getByTeam: "list", updateStatus: "review" } },
}))
afterEach(cleanup)
beforeEach(() => {
  m.update.mockReset().mockResolvedValue("application")
  m.applications = [
    {
      _id: "application",
      status: "pending",
      message: "I would like to drive.",
      driverExperience: "Club racing",
    },
  ]
})
it("reviews an application without accepting organization invitations or client-selected identities", async () => {
  render(<TeamApplicationsReview teamId={"team" as Id<"teams">} />)
  expect(screen.getByText("I would like to drive.")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Accept driver" }))
  await waitFor(() =>
    expect(m.update).toHaveBeenCalledWith({ applicationId: "application", status: "accepted" })
  )
})
it("keeps failed reviews recoverable and shows an access-safe error", async () => {
  m.update.mockRejectedValue(new Error("synthetic provider failure"))
  render(<TeamApplicationsReview teamId={"team" as Id<"teams">} />)
  fireEvent.click(screen.getByRole("button", { name: "Decline" }))
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Check your team access"))
  expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled()
})
