# UI recovery for dev

## Source and integration

The broader approved redesign survived in a partial local source snapshot but was never included in the reachable release history. This feature branch restores it on top of dev `4e2843fedc88a1e26afe9c6a771ebfed296b1fbc`, using `dce09b54cf747043681acd26976498fad3f09a4a` as the original comparison base. Missing snapshot files are not treated as deletions. The missing cookie-consent module was recovered from the original local development source map. Local evidence and source maps are excluded from the PR.

Recovered areas include shared typography and controls, responsive web and admin layouts, rental cards and detail/gallery, coaching, profiles, trips/favorites, hosting/reservations, messaging, footer and cookie preferences. Mobile vehicle search and filters open from a button in a left-side drawer. The footer keeps the logo, hero subheading and social links below it, without the email address. The welcome banner is removed.

Current Grid/Paddock seat links, organization membership checks, fresh organization token handling, account/session resets, ownership guards, quote snapshots, card-fee calculations and payout-readiness checks are retained. Older backend and Paddock copies are intentionally excluded because current dev already contains those changes plus newer functionality. No backend, dependency, workflow or provider configuration changes are included.

## Local verification

- Web: 71 suites, 965 tests passed.
- Backend: 71 suites, 1,364 tests passed.
- Admin: 28 tests passed.
- Public-document guard: 16 tests passed.
- All four workspace type checks passed.
- Repository lint passed with existing/recovered warnings and no errors.
- Both application builds passed with CI placeholder configuration. The initial sandboxed build could not fetch existing Google Fonts; the network-enabled local rerun passed.
- Independent reviews found no actionable authorization or payment regressions in the integrated page changes.

Local browser checks render actual components with retained synthetic fixtures, mocked authentication and query responses, and inert actions. Rentals were checked at 390px (left drawer) and 1440px (inline search/sidebar); hosting and conversation content at 320px; vehicle detail at 320px; profile/footer at 390px; reservations at 768px. These representative layouts had no horizontal page overflow. The fixture excludes real provider integration and production assets; it is not a deployed app route.

## Review and release boundary

Open this PR against dev for review. Do not merge or promote it as part of recovery. Canonical staging and production deployments, disabled paid-seat checkout and all payout holds remain unchanged. No transactions or event resends were performed.

After review, staging acceptance should cover authenticated renter, host, coach, team-member and admin navigation; shared dialog/table controls; complete messaging shell and software-keyboard behavior; uploads and galleries; cookie choices and revocation; and booking/invoice totals against the existing backend. Authenticated staging acceptance is not claimed by local fixtures or placeholder builds. Production remains a separately approved release.
