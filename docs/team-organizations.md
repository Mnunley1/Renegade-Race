# Race-team workspaces with Clerk Organizations

Each person retains an individual Clerk account and personal profile. A race-team
workspace links one Clerk organization to one team. All active organization
members can manage the nonfinancial team profile, calendar, driver applications
and unpaid Grid announcements. Organization admins manage invitations and roles
through Clerk. Sporting roster roles and organization access are separate:
accepting a driver application never grants workspace membership.

## Boundaries

Organization membership does not grant access to another person's inbox, invoices,
Stripe destinations, payouts or paid-seat tools. Existing financial and paid-seat
helpers remain unchanged. The original owner ID remains historical provenance
and the destination for existing two-party inquiries. This feature does not add
a shared team inbox. Permanent deletion of linked team profiles is unavailable;
organization removal must not erase race-team or reservation history.

Existing teams remain owner-managed until their current owner explicitly links
an organization that they administer. Names, email domains and roster membership
cannot claim an existing team. New signup creates or selects an organization,
verifies it with the backend, then creates the linked team profile. Failed team
creation must leave a recoverable organization that can be selected on retry.

## Authorization and rollout

Both `NEXT_PUBLIC_TEAM_ORGANIZATIONS_ENABLED` and backend
`TEAM_ORGANIZATIONS_ENABLED` default off. No production or provider settings are
changed by local implementation. Deploy and configure only through the established
release workflow after staging acceptance.

The backend must validate signed active-organization claims plus its verified
membership state; client-supplied organization identifiers are insufficient.
Initial linking verifies the current membership with Clerk. Lifecycle events use
the existing signature-verified Clerk webhook. Removal/deletion must revoke access
without falling back to the original individual owner's privileges. Missing,
unverified or stale organization state fails closed until verified again.

Switching organization, personal mode or organization role resets the Convex
authentication boundary and account-scoped team drafts. A stale operation callback
must not change the next workspace.

## Required staging acceptance

- Enable Organizations in the staging Clerk instance only; retain personal mode.
- Configure the existing Convex JWT template with the active organization ID and
  role claims: `org_id: "{{org.id}}"` and `org_role: "{{org.role}}"`.
  The backend requires `org_id` from the signed token. Verify claims without printing
  tokens. Preserve the existing issuer/audience and personal authentication.
- Subscribe the signed staging Clerk endpoint to organization and membership
  lifecycle events: `organization.created`, `organization.updated`,
  `organization.deleted`, `organizationMembership.created`,
  `organizationMembership.updated` and `organizationMembership.deleted`.
  Verify the existing backend `CLERK_INSTANCE_ID` matches the staging instance.
  Test removals, deletions,
  duplicates and out-of-order delivery, not just successful invitations.
- Verify new signup, retry after a failed profile save, explicit legacy linking,
  invitation acceptance, and management as two separate personal users.
- Verify a removed member, outsider, anonymous caller and member of another
  organization cannot manage the team. A pending invitation grants no access.
- Verify personal/team switches clear old forms and subscriptions.
- Verify accepted drivers remain roster-only unless separately invited; members
  cannot access the original owner's private messages or financial tools.

Local component/provider tests and Convex integration tests are separate evidence
from native staging Clerk sessions. The synthetic Grid preview cannot establish
that provider configuration or invitation delivery is correct.

References: [Clerk Organizations](https://clerk.com/docs/guides/organizations/overview),
[Clerk JWT templates](https://clerk.com/docs/guides/sessions/jwt-templates),
[Convex authentication](https://docs.convex.dev/auth/functions-auth).
