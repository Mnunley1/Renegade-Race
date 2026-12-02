# The Grid: teams, drivers and open seats

The Grid lives at `/motorsports`. Its three views are `?view=teams`,
`?view=drivers` and `?view=seats`. Team/driver discovery, profile creation,
applications, matching and existing profile links remain available.

This implementation adds **unpaid announcements and inquiries**. It does not
advance the deferred paid endurance-seat product in REN-14.

## Announcements and ownership

Team owners, or all verified active members of a linked Clerk organization,
can publish, edit, close and reopen an announcement from
`/motorsports/manage`. An announcement belongs to one of that team’s existing
race/practice events and its team. Its team/event cannot be retargeted by editing.
Create the event in the existing team calendar first. Event dates use the shared
local-date display helpers; expired or invalid events cannot accept new inquiries.

Announcements store a title, description (up to 3,000 characters), an informational
seat count of 1–20, and an optional experience level. They have no price, deposit,
checkout, payment or reservation fields. A seat count is not a capacity promise.
An inquiry never decrements it, reserves inventory or adds team membership.
Closed announcements stop discovery and new inquiries. Inactive/missing teams,
past or missing events, and unavailable owners cannot accept inquiries.

Public summaries contain announcement copy and minimal team/event metadata.
Private contact, moderation and financial details are not published. Team
management can retain historical entries whose event has disappeared so they
remain readable and closable.

Discovery searches the latest 200 open announcement candidates. Team management
uses the latest 100 accessible teams and latest 200 events/announcements per team.
These are bounded recent windows, not an exhaustive historical search. Add
pagination before adopting larger catalogs that exceed these limits.

## Driver inquiries and message history

A driver must have an active profile and an available authenticated account.
The server derives the sender from authentication, resolves the team owner from
the team, validates the event and announcement, checks both directions of user
blocking, and refuses inquiries to one's own team or an existing active team
membership. Clients cannot choose the recipient or driver identity.

An explicit inquiry creates a `grid` conversation in the existing messages inbox.
The conversation stores `seatAnnouncementId`; its initial message includes the
announcement/event context. Grid conversation queries project public team and
driver summaries. Existing participant checks protect private messages.

One announcement/driver pair reuses its canonical conversation transactionally;
concurrent retries do not duplicate messages. A visible active conversation is
returned unchanged, including when only the receiver has hidden it. If the driver
has deleted the thread or the thread was archived, an explicit new inquiry
reopens the same conversation with one new rate-limited message. Per-party
reopening cutoffs keep deleted old history hidden. A changed team owner fails
closed instead of redirecting an inquiry to a former owner.

This uses neither paid `seatOfferings`/`seatBookings` nor their payment or refund
handlers. Rental, coaching and invoice checkout and all payout holds are outside
this change.

## Navigation and Paddock

The Grid is a fourth primary destination on desktop/mobile. Signed-in tools live
in a Grid group in the user dropdown: driver profile, team profile, applications
and open-seat management.

Open announcements can be attached to Paddock posts. The management Share link
opens `/paddock?seatAnnouncementId=…` with a preview, and never publishes it.
The author still submits the post explicitly. Closed/unavailable announcements
cannot be selected or exposed as live attachment cards. A post has at most one
primary vehicle, coach, event or seat-announcement attachment.

Older clients must not receive the new `seat` card variant unexpectedly.
`posts.listFeed` and `posts.getPost` accept optional
`includeSeatAnnouncements`, default false. Legacy callers receive the text post
without that unfamiliar card; new callers opt in only when both Grid and Paddock
connection flags are enabled. This applies to global, mixed and following feeds.

## Rollout and local verification

`NEXT_PUBLIC_GRID_SEATS_ENABLED` defaults to false. The restored Grid navigation
and team/driver network work independently; the new seats routes explain their
availability without calling undeployed endpoints when disabled. Enable the flag
only after the reviewed schema/functions are on the matching backend. Paddock
seat connections also require `NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED`.

Follow `backend-workflow.md` and `releases.md` for an authorized rollout. Review
schema/index additions and the generated API, deploy the backend once to the
verified target, verify legacy/capable callers, then enable the matching frontend
flag. A frontend rollback leaves backend data intact. No production deployment
is authorized by this implementation.

The local preview at `http://127.0.0.1:3020/motorsports?view=seats` renders the real
components with labeled synthetic data and simulated Guest/Driver/Team-owner
roles. Its mutations affect browser fixture state only, with no actual messages,
provider calls or payments. It is a visual/workflow preview, not evidence of a
native Clerk/Convex session. Native backend behavior is covered separately by
Convex integration tests.

Use `pnpm --filter @renegade/backend test`, `pnpm --filter web test`,
`pnpm typecheck` and `pnpm lint:check`. Grid tests include authorization/privacy,
invalid/inactive parents, owner changes, blocked/unavailable accounts, concurrent
inquiry retries and recovery with deleted-history cutoffs. Frontend tests cover
flag compatibility, account switches, explicit submits and old Paddock callers.

## Shared team workspaces

Clerk Organizations are an additional, separately gated feature. Every active
organization member can manage the linked team's nonfinancial profile, calendar,
applications and announcements. The sporting driver/crew roster remains separate.
Existing two-party inquiry histories and all payment/payout permissions remain
individual. See [team-organizations.md](team-organizations.md) for binding,
revocation, switching and native staging acceptance requirements.
