"use client"

import { OrganizationProfile, OrganizationSwitcher, useOrganization } from "@clerk/nextjs"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { useAction, useQuery } from "convex/react"
import Link from "next/link"
import { useState } from "react"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import { api, type Id } from "@/lib/convex"

export function teamOrganizationsEnabled() {
  return process.env.NEXT_PUBLIC_TEAM_ORGANIZATIONS_ENABLED === "true"
}

export function TeamOrganizationSignup({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { organization, isLoaded } = useOrganization()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your team workspace</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          Keep your personal account and invite people to support your race team. Every organization
          member can manage team profiles, events, applications and open-seat announcements.
        </p>
        <OrganizationSwitcher
          afterCreateOrganizationUrl="/motorsports/profile/team"
          afterSelectOrganizationUrl="/motorsports/profile/team"
          afterSelectPersonalUrl="/motorsports/profile/team"
          hidePersonal={false}
        />
        {organization ? (
          <label className="flex items-start gap-3 text-sm">
            <input
              checked={checked}
              className="mt-1"
              onChange={(e) => onChange(e.target.checked)}
              type="checkbox"
            />
            <span>Share this team with {organization.name} members</span>
          </label>
        ) : (
          <p className="text-muted-foreground text-sm">
            {isLoaded
              ? "Create or select an organization above to share team management. You can also create an individual-owned profile and link it later."
              : "Loading organizations…"}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

export function TeamOrganizationLink({ teamId }: { teamId: Id<"teams"> }) {
  const { organization, membership } = useOrganization()
  const bind = useAction(api.teamOrganizations.bindExisting)
  const active = useAccountActivity()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState("")
  const canLink = !!organization && membership?.role === "org:admin"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Share team management</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          Link your team to an organization you administer. Its active members can manage team tools
          using their own accounts. Personal messages and financial access stay separate.
        </p>
        <OrganizationSwitcher
          afterCreateOrganizationUrl={`/motorsports/teams/${teamId}`}
          afterSelectOrganizationUrl={`/motorsports/teams/${teamId}`}
          afterSelectPersonalUrl={`/motorsports/teams/${teamId}`}
          hidePersonal={false}
        />
        {!canLink && (
          <p className="text-sm">
            Select an organization where you are an admin to link this team.
          </p>
        )}
        <Button
          disabled={!canLink || busy}
          onClick={async () => {
            setBusy(true)
            setResult("")
            try {
              await bind({ teamId })
              if (active())
                setResult("Team linked. Active organization members can now manage its tools.")
            } catch {
              if (active())
                setResult(
                  "Unable to link this team. Confirm your organization admin access and try again."
                )
            } finally {
              if (active()) setBusy(false)
            }
          }}
          type="button"
        >
          {busy ? "Linking…" : `Link team${organization ? ` to ${organization.name}` : ""}`}
        </Button>
        {result && <p role="status">{result}</p>}
      </CardContent>
    </Card>
  )
}

export function TeamOrganizationWorkspace() {
  const auth = useAccountAuth()
  return <OrganizationSession key={auth.accountKey} ready={auth.isReady} />
}

function OrganizationSession({ ready }: { ready: boolean }) {
  const { organization } = useOrganization()
  const verify = useAction(api.teamOrganizations.verifyActiveOrganization)
  const active = useAccountActivity()
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState("")
  const teams = useQuery(api.teamOrganizations.managedTeams, ready ? {} : "skip")
  return (
    <div className="container mx-auto min-w-0 space-y-8 px-4 py-8">
      <div className="space-y-3">
        <p className="font-mono text-primary text-xs uppercase tracking-widest">The Grid</p>
        <h1 className="font-bold text-3xl">Team workspace</h1>
        <p className="max-w-2xl text-muted-foreground">
          Your account stays yours. Switch between personal mode and your race teams, and manage
          organization membership here.
        </p>
        <OrganizationSwitcher
          afterCreateOrganizationUrl="/motorsports/organization"
          afterSelectOrganizationUrl="/motorsports/organization"
          afterSelectPersonalUrl="/motorsports/organization"
          hidePersonal={false}
        />
      </div>
      {organization && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">
            Joined a team or changed membership? Refresh to verify your current access.
          </p>
          <Button
            disabled={!ready || refreshing}
            onClick={async () => {
              setRefreshing(true)
              setStatus("")
              try {
                await verify({})
                if (active()) setStatus("Team access refreshed.")
              } catch {
                if (active())
                  setStatus("Unable to verify team access. Confirm your membership and try again.")
              } finally {
                if (active()) setRefreshing(false)
              }
            }}
            type="button"
            variant="outline"
          >
            {refreshing ? "Refreshing…" : "Refresh team access"}
          </Button>
          {status && <p role="status">{status}</p>}
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Your team profiles</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {teams === undefined ? (
            <p>Loading team access…</p>
          ) : teams.length ? (
            teams.map((team) => (
              <div
                className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
                key={team._id}
              >
                <span className="min-w-0 break-words font-medium">{team.name}</span>
                <Button asChild variant="outline">
                  <Link href={`/motorsports/teams/${team._id}`}>Manage team</Link>
                </Button>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">
              No linked team in this workspace. Create a team profile, or ask the existing owner to
              link it.
            </p>
          )}
          <Button asChild>
            <Link href="/motorsports/profile/team">Create team profile</Link>
          </Button>
        </CardContent>
      </Card>
      {organization && (
        <div className="min-w-0 overflow-x-auto">
          <OrganizationProfile routing="hash" />
        </div>
      )}
    </div>
  )
}
