"use client"

import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import {
  TeamOrganizationWorkspace,
  teamOrganizationsEnabled,
} from "@/components/grid/team-organization"

export default function TeamOrganizationPage() {
  if (!teamOrganizationsEnabled())
    return (
      <div className="container mx-auto px-4 py-12">
        <h1 className="font-bold text-3xl">Team workspace</h1>
        <p className="mt-3 text-muted-foreground">
          Shared team workspaces are not enabled in this environment yet.
        </p>
      </div>
    )
  return (
    <AccountAuthBoundary
      loadingLabel="Loading your team workspace…"
      signedOutDescription="Sign in to access your team workspace."
    >
      {() => <TeamOrganizationWorkspace />}
    </AccountAuthBoundary>
  )
}
