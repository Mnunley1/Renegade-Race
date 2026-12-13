# RacingEngineer concept preview

This is a fictional UI demonstration for partnership discussions, not an integration or a data partnership announcement.

- Branch: `codex/racingengineer-demo`, based on `dev`.
- Route: `/demo/racingengineer`. Public for an anonymous walkthrough on this branch's Vercel Preview. Existing Vercel deployment protection still applies.
- The server page and proxy both return 404 outside local development or Vercel Preview with `VERCEL_GIT_COMMIT_REF=codex/racingengineer-demo`. No enablement flag or production setting needs changing.
- The page is marked noindex/nofollow, is absent from primary navigation and does not modify shared staging.
- Three in-memory fixtures demonstrate consistent, mixed and limited history. No database seeding, provider calls, inquiries, payments, signing or payout changes. Existing application shell/auth providers remain in place.
- The existing repository car photograph is illustrative. All team, car-history, event and seat facts are fictional. RacingEngineer attribution is proposed; its homepage link is not presented as a real team-history link.

## Definitions

Finish rate: classified finishes / all starts. Podiums: P1–P3 in finished races. Mean finish: unweighted finishing positions among finishes. Laps percentage: mean per-race completed laps / class winner laps among finishes. Both means exclude DNFs and are labeled accordingly. Mechanical issues include repairs even when a race finishes, with unknown repair records counted separately. DNF causes are explicitly authored sample labels, not inferred. The trend normalizes bar height within each race's class field; the table retains actual position and field size. No green-flag pace is claimed.

## Verification

Run `pnpm --filter web test -- racingengineer-demo`, `pnpm --filter web typecheck`, and `pnpm lint:check`; CI also runs existing web/backend suites and builds. Browser acceptance: anonymous preview access, all three scenarios, expandable results/definitions, keyboard selector and details, 390px and 1280px layouts, no page overflow, precise seat sample price, and no usable booking/payment controls. Only the results table should scroll horizontally on narrow screens. Confirm production environment returns 404 even if the preview branch name is present.

## Pilot discussion

Review with Tyler: source/event coverage, team and car identifiers across seasons, update cadence, DNF/repair provenance and unknown states, metric definitions, attribution/deep links, and licensing. Start with a few matched teams/cars. No live integration is authorized by this demo.
