# Tasks 2–4 report — weekly activity service

## Scope completed

- Added `verify:service-identity` and `src/__tests__/serviceIdentityHygiene.test.ts`.
- The identity test recursively audits `public`, `src`, `scripts`, `functions/src`, `functions/scripts`, and `e2e` for the plan's five forbidden terms. It excludes itself and does not inspect `docs`.
- The test validates the weekly Firebase Hosting URL, sitemap, service-worker default title/tag, and required WebP image dimensions.
- Added SHA-256 deny-list protection for the two replaced legacy screenshot byte sequences:
  - mobile: `ef200b7f91a280a84e2d228c17ade9ac1adae342dbb190719f7e1214d83bdcf6`
  - desktop: `a5cacc084f8a2d439f44cbda84e0cc0eaf71bd2951e40ffd6eb0452f05b61ad9`
- Updated `public/robots.txt` and every sitemap URL to `https://disability-record-app.web.app`.
- Updated the FCM template and regenerated worker to use `장애인 주간활동` and `disability-weekly-activity`.
- Updated `scripts/generate-screenshots.ts` to honor `SCREENSHOT_BASE_URL`.
- Removed both unreferenced TMAP image assets.
- Re-generated PWA screenshots from `https://disability-record-app.web.app` with Node 22 and visually inspected them. They show the anonymous 장애인 활동 지원 public landing page and no personal data.
- Replaced obsolete vehicle E2E coverage with two current flows. The protected target is the real `/employee/my-records` route.
- Removed obsolete drive-log archive/recalculation scripts.
- Moved the vehicle-only Phase 5 and Phase 3 changelog sections into the weekly-only `docs/archive/vehicle-codebase-lineage.md` archive.

## TDD and verification evidence

1. RED: `npm.cmd run verify:service-identity` initially failed on the prior vehicle URLs, FCM strings, vehicle scripts, dashboard remnants, and old screenshots.
2. RED for screenshot guard: Node 22 `verify:service-identity` failed after the hash deny-list was added, naming the legacy mobile hash.
3. Screenshot generation:
   ```powershell
   $env:SCREENSHOT_BASE_URL='https://disability-record-app.web.app'
   fnm.exe exec --using=22 -- npx.cmd tsx scripts/generate-screenshots.ts
   ```
   Result: mobile 20.0 KB and desktop 22.7 KB created successfully.
4. Node 22 E2E collection:
   ```powershell
   fnm.exe exec --using=22 -- npx.cmd playwright test e2e/core-workflows.spec.ts --list
   ```
   Result: two current activity workflow tests, no vehicle test names.
5. Node 22 identity test after the public cleanup:
   ```powershell
   fnm.exe exec --using=22 -- npm.cmd run verify:service-identity
   ```
   Result: public identity/screenshot assertion passes; the only remaining failure is the explicitly deferred Tasks 5–8 dashboard set:
   - `src/components/superAdmin/dashboard/dashboardUtils.ts`
   - `src/hooks/serviceDashboard/loadNotificationStats.ts`
   - `functions/src/caching/dashboard/builder.ts`

## Commits

- `46d796e test(brand): detect vehicle domain remnants`
- `19c0ce4 fix(brand): replace vehicle public identity`
- `89485e4 chore: remove obsolete vehicle workflows`

The reviewer-fix commit is recorded separately after this report is written.
