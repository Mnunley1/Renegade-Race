# Responsive application design

## Direction

Retain Renegade's red-and-white identity, charcoal text, vehicle photography and short racing headings. Use the loaded Lato face for body copy and operational headings, Oxanium for h1/h2, existing semantic color roles, restrained borders and half-rem default corners. Avoid decorative gradients, continuous motion, dramatic hover lifts and nested cards when a normal section is sufficient.

Shared tokens and primitives live in `packages/ui/src/styles/globals.css` and `packages/ui/src/components`. Apps use those components instead of independent button/input/font systems. No new dependencies were added.

## Layout conventions

- General content uses bounded containers, mobile gutters and explicit `min-w-0` on shrinking grid/flex children. Forms use a narrower reading width; dashboards can use wider grids.
- Default controls are 44px tall; large buttons are 48px. Mobile inputs use readable 16px text. Local icon and compact table controls must retain accessible names and adequate targets.
- Below 1280px, one compact search/filter button opens a left-side drawer containing keyword, location, dates, quick filters and advanced filters. The page no longer renders the full search form or active-filter badge list at those widths. Desktop retains inline search and a bounded filter sidebar. Search and quick filters wrap inside the drawer. Results computation, URLs, price units, date policy and payout readiness are unchanged.
- Shared dialogs, popovers and menus respect viewport gutters and available height. Fullscreen media explicitly overrides those limits and restores opener focus.
- Mobile galleries show one large image with access to all photos. Desktop retains the multi-image grid. Booking action bars include safe-area padding and content spacers.
- Checkout summaries become sticky only on larger screens. Names, required add-on badges, prices and actions can wrap independently.
- Messaging uses bounded scrolling, wrapping bubbles, accessible actions and safe-area-aware composer spacing.
- Admin navigation uses a drawer below 1024px. Tables and calendars keep all information in labeled keyboard-accessible horizontal scroll regions; the page itself does not scroll horizontally. Status labels remain whole.
- Keep Rentals, Coaching, Paddock and the existing Grid in primary navigation. Signed-in tools stay in the user dropdown. Do not add Deals or People tabs.

## Reference patterns

- [Turo web search](https://mobbin.com/screens/145637d4-68ca-4ddf-911d-7ba3006ac3ef): compact search and filters above photography-led listings.
- [Perk car results](https://mobbin.com/screens/cfe484a1-96ab-4d9b-a7f8-3fd03b21162c): grouped search fields and a separate results/sort area.
- [Airbnb filters](https://mobbin.com/screens/dad4c99d-a212-419f-a44f-2f373d2f83db): scrolling filters with separate reset/results actions.
- [The Performance Lab](https://mobbin.com/sites/sections/8da262f1-ff5b-4152-a27a-85d99807d5f3): short athletic typography and restrained accent placement; Renegade retains its own palette and fonts.

Exact breakpoints, wording and touch sizing are implementation choices, not measurements of those products.

## Verification and release boundary

This recovery is a feature PR targeting dev. It does not deploy, change provider configuration, migrate data, initiate transactions, resend events or release payout holds. Backend source is unchanged.

Local browser checks render actual page components with synthetic data, mocked authentication/query responses and inert actions. They verify presentation and selected UI interactions, not real provider/backend integration. The visual harness and screenshots are local evidence, not application routes or deployed fixtures.

Earlier local design work checked representative home, vehicle browse/details, checkout, host dashboard, messages, invoice and Paddock layouts at 320, 768 and 1440px with no page overflow. Populated checkout add-ons, message list, invoice list and Paddock were checked at 320 and 768px. The populated conversation and composer also fit at 320, 768 and 1440px. Trips, coaching browse, help and terms were also checked on mobile. Admin reservations, vehicles, calendar and dashboard were checked at 320, 768 and 1440px. Fullscreen vehicle photos were checked at 320px, including next-photo navigation and return focus. Earlier filter work also checked375, 390, 1024 and 1280px.

The recovered design inventory below records 72 web and 35 admin page entrypoints from the earlier design pass. Current dev has 79 web and 38 admin entrypoints; newer Grid, team and paid-seat routes retain their current implementations and inherit the shared primitives. It does not claim that every populated route/state has been exercised in a browser. Authenticated staging acceptance remains required before release: realistic renter/host/coach/admin records, loading/empty/error states, galleries/uploads, mobile software keyboard, 200% zoom, reduced motion, date pickers, long text, and all payment/hold/ownership controls. Use 320,390, 768, 1024 and 1440px plus intermediate widths. Do not merge to main or promote production without separate release approval.

Validation commands:

```sh
pnpm --filter web test
pnpm test:admin
pnpm typecheck
pnpm lint:check
pnpm --filter web build
pnpm --filter admin build
```

Builds use CI placeholder configuration; local build success does not verify live credentials or deployment bindings. Source review found and corrected narrow checkout add-on rows, long vehicle-card titles, homepage transform overflow and host dashboard min-content overflow.

## Route source coverage

“Direct” means that route's own layout was updated. “Inherited” means shared shells/components/styles supply the change. Redirects and provider callbacks retain their behavior. All entries were included in the source review; browser coverage is described separately above.

| Application | Page entrypoint | Design coverage |
| --- | --- | --- |
| Web | `(auth)/reset-password/page.tsx` | Direct |
| Web | `(auth)/sign-in/[[...sign-in]]/page.tsx` | Direct |
| Web | `(auth)/sign-up/[[...sign-up]]/page.tsx` | Direct |
| Web | `(auth)/sso-callback/page.tsx` | Provider callback preserved |
| Web | `(auth)/verify-email/page.tsx` | Direct |
| Web | `cancellation-policy/page.tsx` | Direct |
| Web | `checkout/page.tsx` | Direct |
| Web | `checkout/pay/page.tsx` | Direct |
| Web | `checkout/pay-coaching/page.tsx` | Direct |
| Web | `checkout/request-sent/page.tsx` | Direct |
| Web | `checkout/success/page.tsx` | Direct |
| Web | `coach/availability/page.tsx` | Direct |
| Web | `coach/dashboard/page.tsx` | Direct |
| Web | `coach/onboarding/page.tsx` | Direct |
| Web | `coaches/[id]/page.tsx` | Direct |
| Web | `coaches/page.tsx` | Direct |
| Web | `contact/page.tsx` | Direct |
| Web | `cookie-preferences/page.tsx` | Direct |
| Web | `damage-payment/success/page.tsx` | Direct |
| Web | `deals/invoices/[id]/page.tsx` | Inherited |
| Web | `deals/invoices/page.tsx` | Inherited |
| Web | `deals/page.tsx` | Direct |
| Web | `favorites/page.tsx` | Direct |
| Web | `help/page.tsx` | Direct |
| Web | `host/damage-claim/[reservationId]/page.tsx` | Direct |
| Web | `host/dashboard/page.tsx` | Direct |
| Web | `host/onboarding/amenities/page.tsx` | Direct |
| Web | `host/onboarding/availability/page.tsx` | Direct |
| Web | `host/onboarding/complete/page.tsx` | Direct |
| Web | `host/onboarding/page.tsx` | Direct |
| Web | `host/onboarding/payout/page.tsx` | Direct |
| Web | `host/onboarding/photos/page.tsx` | Direct |
| Web | `host/onboarding/refresh/page.tsx` | Direct |
| Web | `host/onboarding/safety/page.tsx` | Direct |
| Web | `host/onboarding/vehicle/page.tsx` | Direct |
| Web | `host/reservations/page.tsx` | Direct |
| Web | `host/returns/[reservationId]/page.tsx` | Direct |
| Web | `host/vehicles/[id]/availability/page.tsx` | Direct |
| Web | `host/vehicles/[id]/edit/page.tsx` | Direct |
| Web | `host/vehicles/[id]/page.tsx` | Direct |
| Web | `host/vehicles/list/page.tsx` | Direct |
| Web | `host/vehicles/new/page.tsx` | Direct |
| Web | `how-it-works/page.tsx` | Direct |
| Web | `messages/[id]/page.tsx` | Direct |
| Web | `messages/page.tsx` | Direct |
| Web | `motorsports/applications/page.tsx` | Direct |
| Web | `motorsports/drivers/[id]/page.tsx` | Direct |
| Web | `motorsports/drivers/page.tsx` | Redirect preserved |
| Web | `motorsports/page.tsx` | Direct |
| Web | `motorsports/profile/driver/page.tsx` | Direct |
| Web | `motorsports/profile/team/page.tsx` | Direct |
| Web | `motorsports/teams/[id]/page.tsx` | Direct |
| Web | `motorsports/teams/page.tsx` | Redirect preserved |
| Web | `notifications/page.tsx` | Direct |
| Web | `paddock/[id]/page.tsx` | Inherited |
| Web | `paddock/page.tsx` | Inherited |
| Web | `page.tsx` | Direct |
| Web | `privacy/page.tsx` | Direct |
| Web | `profile/[id]/page.tsx` | Inherited |
| Web | `profile/page.tsx` | Direct |
| Web | `r/[id]/page.tsx` | Direct |
| Web | `safety/page.tsx` | Direct |
| Web | `settings/page.tsx` | Direct |
| Web | `terms/page.tsx` | Direct |
| Web | `trips/dispute/[reservationId]/page.tsx` | Direct |
| Web | `trips/disputes/[id]/page.tsx` | Direct |
| Web | `trips/disputes/page.tsx` | Direct |
| Web | `trips/page.tsx` | Direct |
| Web | `trips/return/[reservationId]/page.tsx` | Direct |
| Web | `trips/review/[reservationId]/page.tsx` | Direct |
| Web | `vehicles/[id]/page.tsx` | Direct |
| Web | `vehicles/page.tsx` | Direct |
| Admin | `(auth)/sign-in/page.tsx` | Direct |
| Admin | `(dashboard)/analytics/bookings/page.tsx` | Inherited |
| Admin | `(dashboard)/analytics/revenue/page.tsx` | Inherited |
| Admin | `(dashboard)/analytics/users/page.tsx` | Direct |
| Admin | `(dashboard)/analytics/vehicles/page.tsx` | Direct |
| Admin | `(dashboard)/coaching/bookings/page.tsx` | Inherited |
| Admin | `(dashboard)/coaching/coaches/[id]/page.tsx` | Direct |
| Admin | `(dashboard)/coaching/coaches/page.tsx` | Inherited |
| Admin | `(dashboard)/coaching/reviews/page.tsx` | Inherited |
| Admin | `(dashboard)/damage-invoices/[id]/page.tsx` | Direct |
| Admin | `(dashboard)/damage-invoices/page.tsx` | Inherited |
| Admin | `(dashboard)/dashboard/page.tsx` | Direct |
| Admin | `(dashboard)/disputes/[id]/page.tsx` | Direct |
| Admin | `(dashboard)/disputes/page.tsx` | Inherited |
| Admin | `(dashboard)/mass-emails/page.tsx` | Direct |
| Admin | `(dashboard)/messages/[conversationId]/page.tsx` | Direct |
| Admin | `(dashboard)/messages/page.tsx` | Direct |
| Admin | `(dashboard)/payments/[id]/page.tsx` | Inherited |
| Admin | `(dashboard)/payments/page.tsx` | Inherited |
| Admin | `(dashboard)/payments/payouts/page.tsx` | Inherited |
| Admin | `(dashboard)/payments/refunds/page.tsx` | Inherited |
| Admin | `(dashboard)/reports/page.tsx` | Direct |
| Admin | `(dashboard)/reservations/[id]/page.tsx` | Inherited |
| Admin | `(dashboard)/reservations/calendar/page.tsx` | Direct |
| Admin | `(dashboard)/reservations/page.tsx` | Inherited |
| Admin | `(dashboard)/reviews/[id]/page.tsx` | Direct |
| Admin | `(dashboard)/reviews/page.tsx` | Inherited |
| Admin | `(dashboard)/settings/fees/page.tsx` | Inherited |
| Admin | `(dashboard)/settings/page.tsx` | Direct |
| Admin | `(dashboard)/tracks/page.tsx` | Inherited |
| Admin | `(dashboard)/users/[id]/page.tsx` | Inherited |
| Admin | `(dashboard)/users/page.tsx` | Inherited |
| Admin | `(dashboard)/vehicles/[id]/page.tsx` | Inherited |
| Admin | `(dashboard)/vehicles/page.tsx` | Inherited |
| Admin | `page.tsx` | Redirect preserved |


## Vehicle detail pages

The gallery and rental-request summary share the desktop grid; only the booking
summary sticks while scrolling. Mobile uses one bottom request bar, including
valid carried dates, while the desktop summary is hidden. Date-only labels use
the shared local-date formatter and the existing inclusive 1–3-day validation.
The detail page does not calculate an unvalidated trip total; dates, add-ons and
the final quote remain in the existing checkout/request flow.

Cancellation disclosure on the detail page reads the same pure tier metadata as
`calculateRefundTier`. The thresholds and calculator's existing calendar/date
arithmetic are preserved. Other callers of the legacy shared cancellation UI
are unchanged and need their own review before migration.

## Public host profiles

The `/r/[id]` profile uses one compact identity header and one activity summary.
Vehicle and review tabs precede supporting profile details in document order for
mobile; populated details sit beside the tabs on desktop. Empty About/ratings
sections do not reserve a sidebar column. Profile listings reuse the existing
rental card appearance, with prices and vehicle destinations preserved.

Public contact flags currently represent stored contact information, not provider
identity verification. Display them as "Email provided" and "Phone provided";
never infer identity confirmation or reveal the contact values. Missing profiles
resolve independently of skipped listing queries, and pending review queries show
a loading state before an empty state.

## Messaging pages

The inbox and conversation routes use a viewport-height flex layout below the
existing navigation. The site footer is hidden only for `/messages` and its child
routes; other pages retain the site shell. Search and conversation controls stay
above the independently scrolling inbox. Bulk selections only include visible
rows and clear when search or filters change.

Chat keeps participant/booking context and the composer outside the scrolling
message region. Per-message menus retain own-message copy/edit/delete and received
message reply actions, including edit-window restrictions. Quick replies fill the
draft without sending; Enter sends, Shift+Enter inserts a newline, and IME
composition is excluded from Enter submission. The scroll anchor follows both
server and optimistic messages. Message date dividers include the year for older
years. Authentication/loading/error wrappers fit the contained messaging layout.

Known pre-existing backend follow-up: `bulkHostConversationActions` in
`packages/backend/convex/conversations.ts` handles `mark_read` by resetting
`unreadCountOwner` even for renter callers. This UI pass preserves the mutation
contract; it does not fix that server behavior. No real messages, archive/delete
actions, provider changes or production deployments are part of this pass.

## Coaching discovery

Coaching uses an editorial header with existing local motorsport photography on
wider screens. The image is decorative and is not a coach portrait or evidence of
an affiliation. Mobile omits that image and puts search, coaching type, location
and specialty in the existing left-hand Sheet pattern, with a scrolling body and
fixed clear/results actions. At 1024px the drawer closes and inline controls take
over.

The existing public active-profile query supplies stable filter choices. Local
location/specialty predicates and combined track/sim matching mirror
`coachProfiles.list`; filtering does not change public visibility, ordering or
12-item pagination. Cards preserve supplied profile facts and rate precedence,
show exact USD cents, use initials for missing portraits, and contain one profile
link. Verification is shown only for an explicitly verified profile; missing
reviews say "No reviews yet" rather than implying the coach is new. No backend,
payment, payout, provider or production changes are included.

## Coach detail pages

Coach profiles share the directory's initials/photo treatment and accurate
verification labels. Biography, specialties, certifications, tracks, public
contact links and reviews use separate reading sections. Session planning sits
beside these on desktop and precedes them on mobile. The mobile calendar expands
on demand; its cell size fits the 320px card without page overflow.

The existing range validation and booking/contact dialogs remain in use. Dates
and requests stay disabled until the visible month's availability data loads;
owner, sign-in, active-profile and unavailable-date guards remain. Rates on the
page and request dialog use exact USD cents, with no changes to price arithmetic,
session defaults, approval/payment rules or request payloads. Browser review opens
and dismisses the request form only; it does not send bookings or messages.

## Trips and favorites

My Trips uses a single rental-count summary and horizontally scrolling category
tabs on small screens. Requests remains reachable when its last item resolves.
Rental search/order share a compact toolbar; Coaching searches coach names, events
and session labels. Existing `coachingBookingId` redirects open the Coaching tab.
Account readiness gates private queries, with explicit guest sign-in recovery and
session-keyed local UI state. Category/status/payment classifications are retained.

Trip cards keep payment-ledger and settlement notices, all conditional actions,
and refund-aware cancellation confirmation. Compact photos, local-date pickup and
return labels, wrapping add-ons/damage rows and 44px actions fit narrow viewports.
Coaching rows show both session dates and exact cents. Existing records and stored
amounts/durations are not corrected by this presentation change.

Favorites reuses the rental card appearance, including the separate favorite
button. A labeled sort control retains newest, ascending/descending price and
rating order; existing saved counts, daily price range and average-rating summary
are preserved. Loading, guest and empty states have compact recovery actions.
No real favorites, reservations, payments or payout holds are changed by UI QA.

## Host dashboard

Hosting puts requests, confirmed rental dates and vehicle management in one
workspace with a local Host tools navigation. The pending preview retains the
three most recent requests; the confirmed preview uses the already-authorized
confirmed list, excludes ended bookings and sorts upcoming/ongoing dates. All
confirmed records remain in the subtotal calculation. Figures are rental
subtotals before fees, not paid earnings or available payout balances. Vehicle
approval is labeled separately from payment setup.

Recovery notices and holds continue to supersede the legacy Stripe flow. Normal
provider checks display checking/error states without falsely declaring an
account unconfigured; retry reads status only. Onboarding and Stripe dashboard
links require explicit actions. Existing automatic legacy refresh/status behavior
is retained; stale callbacks ignore unmounted accounts. Performance can load
independently without blocking the reservation workspace or showing false zeros.

Dashboard links use `/host/reservations?status=…&reservationId=…`. The management
page resolves targets only from its existing authorized owner list, switches a
stale status to the target's current tab, and highlights/focuses the matching row.
Unknown IDs trigger no additional lookup. Approval, decline, return, payment and
settlement handlers remain unchanged. Populated browser QA uses an isolated local
fixture with inert actions, synthetic long names and held payout states; actual
staging navigation is read-only. Production and all payout holds are preserved.

## Reservations, coaching onboarding and account workspaces

Host reservations use compact vehicle/renter rows with local-date ranges, saved
quotes, settlement warnings and explicit actions. Search covers the authorized
owner list only; ordering never mutates query results. Return cards keep their
review routes. Message navigation checks for an existing participant conversation
on explicit click; removed conversations show support recovery rather than an
unreadable destination. Busy and session guards suppress repeated/stale actions.

Become a Coach groups profile, expertise, rates and contact fields with section
links and a desktop progress sidebar. Existing profiles finish loading before the
create/edit form appears. Required fields, chip entry, exact cent conversion and
submission payloads are retained.

Invoices provide local direction/status filters and search over authorized results,
with itemized detail and separate payment/deposit panels. Counts describe invoice
statuses rather than earnings. Card/ACH selection, fee arithmetic and refund limits retain their existing
calculations. Booking-related collection now follows the validated supplemental
invoice policy described below.

Settings uses a horizontally scrolling mobile navigation and desktop sidebar.
Personal details, billing, notifications and preferences wrap within narrow cards;
account deletion remains separate, with all provider verification and obligation
checks intact. Browser QA is read-only on connected services; populated invoice
and reservation checks use isolated synthetic fixtures with inert actions.

## Personal profile

The signed-in `/profile` page uses a compact identity header and activity strip,
with About Me before completion/contact details on mobile and beside them on
desktop. Profile editing stays inline with labeled fields, wrapping interest
chips and Save/Cancel below the fields. Contact labels indicate stored details,
not identity or provider verification. Unknown membership dates are omitted.

Account readiness gates private subscriptions and remounts drafts for each
session. Saves retain their existing payload and prevent repeated submissions;
image upload validation and owned-key attachment remain intact. Asynchronous
responses from a previous account cannot update the new profile UI or attach an
old upload. Connected browser QA opens and cancels editing without submitting
profile changes; upload and save verification use mocks only.

## Paddock

The Paddock uses a continuous post column with compact author/timestamp headers,
a text composer and one optional linked vehicle, coach or track event. Discovery
sits beside the feed on desktop and opens from a compact disclosure on mobile.
Latest/Following/Posts labels describe the existing chronological scopes. Saved
previews use public projections and route back to the matching detail/calendar;
withdrawn records disappear from previews without deleting post history. Recently
active means a presence record seen in the previous five minutes, not a guarantee
that a person is online. See [Paddock behavior and rollout](paddock.md).


## Booking-first invoice creation

Invoice creation starts with one searchable booking field. It supplies the
customer, dates, booking reference and original total as context; only manually
specified additional charges enter the invoice total. Pending requests permit
drafts, while sending and payment initiation require the original booking to be
paid. Standalone invoicing is a separate mode with one searchable recipient field.
Saved drafts can be resumed, edited and explicitly sent. The selector supports
keyboard navigation, scrolling active options into view and clearing stale IDs
when search text changes. Existing invoices stay accessible while the new backend
rollout is disabled. See [booking invoice policy and verification](booking-invoices.md).

## Payment fee disclosure

Rental, coaching and invoice card payment screens show the subtotal, card
processing fee and full total before confirmation. All amounts retain exact USD
cents. Loading or inconsistent quotes never display a lower subtotal as the final
card total. Selected invoice methods and historical receipts retain their stored
amounts. See [the retained card-fee policy and validation](card-processing-fees.md).
