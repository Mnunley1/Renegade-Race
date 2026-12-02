"use client"

import { Button } from "@workspace/ui/components/button"
import { useMutation, useQuery } from "convex/react"
import { useState } from "react"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"

/** Mount only inside the authenticated, team-capable workspace. Server rechecks every operation. */
export function TeamApplicationsReview({ teamId }: { teamId: Id<"teams"> }) {
  const applications = useQuery(api.teamApplications.getByTeam, { teamId })
  const update = useMutation(api.teamApplications.updateStatus)
  const active = useAccountActivity()
  const [busy, setBusy] = useState<Id<"teamApplications"> | null>(null)
  const [error, setError] = useState("")
  async function review(id: Id<"teamApplications">, status: "accepted" | "declined") {
    if (busy) return
    setBusy(id)
    setError("")
    try {
      await update({ applicationId: id, status })
    } catch {
      if (active())
        setError("Unable to update this application. Check your team access and try again.")
    } finally {
      if (active()) setBusy(null)
    }
  }
  return (
    <section aria-label="Team applications" className="min-w-0 space-y-4 rounded-xl border p-5">
      <div>
        <h2 className="font-semibold text-xl">Team applications</h2>
        <p className="text-muted-foreground text-sm">
          Review driver requests. Accepting a driver adds them to the sporting roster; workspace
          access requires a separate organization invitation.
        </p>
      </div>
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      {applications === undefined ? (
        <p role="status">Loading applications…</p>
      ) : applications.length === 0 ? (
        <p className="text-muted-foreground text-sm">No applications yet.</p>
      ) : (
        <ul className="space-y-3">
          {applications.map((application) => (
            <li className="min-w-0 space-y-3 rounded-lg border p-4" key={application._id}>
              <p className="font-medium text-sm capitalize">{application.status}</p>
              <p className="whitespace-pre-wrap break-words text-sm">{application.message}</p>
              <p className="break-words text-muted-foreground text-sm">
                {application.driverExperience}
              </p>
              {application.status === "pending" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={busy !== null}
                    onClick={() => review(application._id, "accepted")}
                    size="sm"
                  >
                    Accept driver
                  </Button>
                  <Button
                    disabled={busy !== null}
                    onClick={() => review(application._id, "declined")}
                    size="sm"
                    variant="outline"
                  >
                    Decline
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
