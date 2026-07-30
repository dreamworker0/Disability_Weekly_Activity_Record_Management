# Remove Vehicle Domain Remnants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the former vehicle-log product from all three welfare-service apps and replace the super-admin cache with activity-record terminology and calculations.

**Architecture:** Implement and verify one domain-neutral dashboard cache contract (`schemaVersion: 2`) in each independent repository. Public identity remains service-specific, while cache fields, tests, and migration behavior stay structurally identical across the three repositories.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, Vitest, Playwright, Firebase Hosting/Functions/Firestore, Zod, Sharp

## Global Constraints

- Required Node.js version is 22.
- Do not delete or mutate existing Firestore data.
- Do not deploy until frontend tests, Functions tests, lint, type-check, and production build pass.
- Preserve every pre-existing uncommitted file in the three original repositories.
- Public screenshots must contain no authenticated data, email address, person name, institution name, or other personal information.
- Every Firebase command must include the exact `--project` value.
- GitHub Actions must not be used; the user has exhausted the Actions quota.
- The only historical vehicle-domain record retained is `docs/archive/vehicle-codebase-lineage.md` in the weekly-activity repository.

## Repository Matrix

| Key | Repository | Firebase project | Service title | Push tag |
|---|---|---|---|---|
| weekly | `D:\apps\Disability_Weekly_Activity_Record_Management` | `disability-record-app` | `장애인 주간활동` | `disability-weekly-activity` |
| integrated | `D:\apps\Disability_Integrated_Care_Program_Management` | `disability-integrated-care` | `장애인 통합돌봄` | `disability-integrated-care` |
| after | `D:\apps\Disability_After_School_Program_Management` | `disability-after-school` | `방과후 교실` | `disability-after-school` |

---

### Task 1: Create isolated worktrees and record the baseline

**Files:**
- No source changes

**Interfaces:**
- Consumes: the three clean committed `master` snapshots while preserving unrelated dirty files in the original checkouts
- Produces: one named `codex/remove-vehicle-remnants-*` branch and worktree per repository

- [ ] **Step 1: Record original state**

Run in each repository:

```powershell
git status --short --branch
git log -1 --oneline
git worktree list
```

Expected: note the current `master` commit and all pre-existing modified/untracked paths.

- [ ] **Step 2: Create worktrees**

Use `superpowers:using-git-worktrees` and create:

```text
<visualization-root>/remove-vehicle-remnants/weekly
<visualization-root>/remove-vehicle-remnants/integrated
<visualization-root>/remove-vehicle-remnants/after-school
```

Branches:

```text
codex/remove-vehicle-remnants-weekly
codex/remove-vehicle-remnants-integrated
codex/remove-vehicle-remnants-after-school
```

- [ ] **Step 3: Verify isolation**

Run in each worktree:

```powershell
git status --short --branch
```

Expected: no modified or untracked files.

---

### Task 2: Add a failing service-identity regression test

**Files:**
- Create in each repository: `src/__tests__/serviceIdentityHygiene.test.ts`
- Modify in each repository: `package.json`

**Interfaces:**
- Consumes: repository-specific expected project URL, service title, and push tag from the matrix
- Produces: `npm run verify:service-identity` and a regression gate covering public/runtime files

- [ ] **Step 1: Write the failing test**

Create a Vitest test using `node:fs`, `node:path`, and `sharp`. The test must:

```ts
const forbiddenRuntimeTerms = [
  'vehicle-drive-log',
  '차량운행일지',
  '차량 운행일지',
  'drive_log_reminder',
  'reservation_cancelled_maintenance',
];
```

Check these runtime/public roots:

```ts
const checkedPaths = [
  'public',
  'src',
  'scripts',
  'functions/src',
  'functions/scripts',
  'e2e',
];
```

Exclude the test file itself and `docs`. Assert:

```ts
expect(matches, `차량 도메인 잔재:\n${matches.join('\n')}`).toEqual([]);
expect(readFileSync('public/robots.txt', 'utf8')).toContain(
  `Sitemap: ${expectedBaseUrl}/sitemap.xml`,
);
expect(readFileSync('public/sitemap.xml', 'utf8')).not.toContain(
  'vehicle-drive-log',
);
expect(await sharp('public/icons/screenshot-mobile.webp').metadata())
  .toMatchObject({ width: 390, height: 844, format: 'webp' });
expect(await sharp('public/icons/screenshot-desktop.webp').metadata())
  .toMatchObject({ width: 1280, height: 800, format: 'webp' });
expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
  .toContain(`title || '${expectedTitle}'`);
expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
  .toContain(`tag: '${expectedPushTag}'`);
```

Add:

```json
"verify:service-identity": "vitest run src/__tests__/serviceIdentityHygiene.test.ts"
```

- [ ] **Step 2: Run the test to verify RED**

Run with Node 22 in each worktree:

```powershell
npm.cmd run verify:service-identity
```

Expected: FAIL listing the current vehicle domain, service-worker strings, scripts, tests, and/or screenshot mismatch.

- [ ] **Step 3: Commit only the failing test**

```powershell
git add package.json src/__tests__/serviceIdentityHygiene.test.ts
git commit -m "test(brand): detect vehicle domain remnants"
```

---

### Task 3: Replace public identity, screenshots, and push defaults

**Files:**
- Modify in each repository: `public/robots.txt`
- Modify in each repository: `public/sitemap.xml`
- Modify in each repository: `public/firebase-messaging-sw.template.js`
- Regenerate in each repository: `public/firebase-messaging-sw.js`
- Regenerate in each repository: `public/icons/screenshot-mobile.webp`
- Regenerate in each repository: `public/icons/screenshot-desktop.webp`
- Delete in each repository: `public/tmap_icon.webp`
- Delete in each repository: `public/icons/tmap_icon.webp`

**Interfaces:**
- Consumes: repository matrix identity values
- Produces: correct search URLs, privacy-safe PWA screenshots, and service-specific background notification defaults

- [ ] **Step 1: Update public text assets**

Use the exact Firebase Hosting base URL from the matrix for every `<loc>` and the robots sitemap line.

Change the service worker fallback:

```js
self.registration.showNotification(title || '<service title>', {
  body: body || '새로운 알림이 있습니다.',
  icon: icon || '/icons/icon-512.png',
  badge: '/icons/icon-192.png',
  tag: '<push tag>',
});
```

- [ ] **Step 2: Delete unused TMAP assets**

Delete the two exact tracked files in each worktree after confirming `git grep tmap_icon` has no consumers.

- [ ] **Step 3: Regenerate the generated service worker**

Run:

```powershell
npm.cmd run prebuild
```

Expected: `public/firebase-messaging-sw.js` contains the same title and push tag as the template.

- [ ] **Step 4: Generate screenshots from the public landing page**

Start the local Vite server with Node 22 on a unique port per worktree, update `scripts/generate-screenshots.ts` to accept:

```ts
const BASE_URL = process.env.SCREENSHOT_BASE_URL ?? 'http://localhost:5173';
```

Run:

```powershell
$env:SCREENSHOT_BASE_URL='http://127.0.0.1:<port>'
npx.cmd tsx scripts/generate-screenshots.ts
```

Visually inspect both files and confirm they show the correct public service landing page and no personal data.

- [ ] **Step 5: Run the identity test**

```powershell
npm.cmd run verify:service-identity
```

Expected: still FAIL only for the code/test/dashboard remnants handled by later tasks; public URL, screenshot, and push assertions pass.

- [ ] **Step 6: Commit public identity changes**

```powershell
git add public scripts/generate-screenshots.ts
git commit -m "fix(brand): replace vehicle public identity"
```

---

### Task 4: Remove obsolete vehicle tests, scripts, and duplicated history

**Files:**
- Delete in each repository: `e2e/vehicle-crud.spec.ts`
- Modify in each repository: `e2e/core-workflows.spec.ts`
- Delete in each repository: `functions/scripts/recalculate-stats.js`
- Delete in each repository: `scripts/restoreArchivedLogs.ts`
- Modify in each repository: `CHANGELOG.md`
- Create only in weekly repository: `docs/archive/vehicle-codebase-lineage.md`

**Interfaces:**
- Consumes: current routes from `src/App.tsx`
- Produces: current welfare-service E2E coverage and one explicit historical archive

- [ ] **Step 1: Replace the E2E skeleton**

`e2e/core-workflows.spec.ts` must contain real current-route assertions:

```ts
test('공개 랜딩에서 현재 서비스 제목과 로그인 동선을 제공한다', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/<service-specific title fragment>/);
  await expect(page.getByRole('link', { name: /로그인/ })).toBeVisible();
});

test('비로그인 사용자는 활동기록 경로를 사용할 수 없다', async ({ page }) => {
  await page.goto('/employee/records');
  await expect(page).not.toHaveURL(/\/employee\/records$/);
});
```

Use the actual accessible role (`link` or `button`) observed in the landing component.

- [ ] **Step 2: Delete dangerous obsolete scripts**

Remove both scripts rather than changing the old project ID. They only understand `driveLogs` archives and vehicle distance aggregation.

- [ ] **Step 3: Consolidate history**

Create the weekly archive with:

```md
# 초기 차량 코드베이스 이력

현재 복지서비스 앱은 초기 차량 운행일지 코드베이스에서 분기되었다.
아래 항목은 현재 기능이 아니라 저장소 계보를 설명하기 위한 기록이다.
```

Move the vehicle-only CHANGELOG sections under that statement. Remove those sections from all three current CHANGELOG files. Do not copy the archive into integrated or after-school.

- [ ] **Step 4: Run targeted E2E collection**

```powershell
npx.cmd playwright test e2e/core-workflows.spec.ts --list
```

Expected: only current service workflow test names; no vehicle text.

- [ ] **Step 5: Commit**

```powershell
git add e2e functions/scripts scripts CHANGELOG.md docs/archive
git commit -m "chore: remove obsolete vehicle workflows"
```

---

### Task 5: Write failing Functions tests for cache schema version 2

**Files:**
- Modify in each repository: `functions/src/__tests__/computeDashboardStats.emulator.test.ts`
- Create in each repository: `functions/src/__tests__/dashboardBuilder.test.ts`

**Interfaces:**
- Consumes: `buildDashboardStats(parsed, orgFilterId, startTime)`
- Produces: the exact cache-v2 contract required by the frontend

- [ ] **Step 1: Write activity-domain builder tests**

Use records:

```ts
const records = [
  {
    id: 'record-1',
    orgId: 'org-1',
    createdBy: 'employee-1',
    date: '2026-07-30',
    startTime: '09:00',
    endTime: '11:30',
  },
  {
    id: 'record-2',
    orgId: 'org-1',
    createdBy: 'employee-1',
    date: '2026-07-30',
    startTime: '13:00',
    endTime: '14:00',
  },
];
```

Assert:

```ts
expect(result.dashboardStats).toMatchObject({
  schemaVersion: 2,
  totalRecords: 2,
  totalActivityMinutes: 210,
});
expect(result.dashboardStats).not.toHaveProperty('totalDistance');
expect(result.dashboardStats).not.toHaveProperty('hipassRatio');
expect(result.dashboardTimeSeries.dailyRecordStats).toContainEqual({
  date: '2026-07-30',
  count: 2,
});
expect(result.dashboardTimeSeries).not.toHaveProperty('quickDriveRatio');
expect(result.dashboardOrgRankings.topOrgs[0]).toMatchObject({
  records: 2,
  activityMinutes: 210,
});
expect(result.dashboardOrgRankings.topOrgs[0]).not.toHaveProperty(
  'lastDriveDate',
);
```

- [ ] **Step 2: Update emulator expectations**

Replace distance expectations with exact record/minute/schema assertions. Also assert the Functions read path no longer requires `favorites` or `reservations`.

- [ ] **Step 3: Run tests to verify RED**

Run from each `functions` directory:

```powershell
npm.cmd test -- --runInBand
```

Expected: FAIL because cache v2 fields do not exist and vehicle fields still exist.

- [ ] **Step 4: Commit failing tests**

```powershell
git add functions/src/__tests__
git commit -m "test(dashboard): define activity cache v2"
```

---

### Task 6: Implement the activity-record Functions cache

**Files:**
- Modify in each repository: `functions/src/caching/computeDashboardStats.ts`
- Modify in each repository: `functions/src/caching/dashboard/builder.ts`
- Modify in each repository: `functions/src/caching/dashboard/utils.ts`
- Modify in each repository: `functions/src/scheduler/computeDashboardStatsScheduler.ts`

**Interfaces:**
- Consumes: organizations, users, activityRecords, beneficiaries, pending orgApplications
- Produces:

```ts
interface DashboardStatsV2 {
  schemaVersion: 2;
  totalRecords: number;
  totalActivityMinutes: number;
  monthlyStats: {
    records: number;
    activityMinutes: number;
    activeUsers: number;
    prevRecords: number;
    prevActivityMinutes: number;
    prevActiveUsers: number;
  };
}
```

- [ ] **Step 1: Remove vehicle collection reads**

Reduce the `Promise.all` query set to:

```ts
organizations
users
activityRecords (recent query)
activityRecords (count aggregation)
beneficiaries
orgApplications (pending count)
```

Delete `favorites`, `reservations`, and their buckets from `ParsedData`.

- [ ] **Step 2: Rename and recalculate builder fields**

Remove `computeDistance`. Sum `computeDuration(startTime, endTime)` into activity minutes. Rename record counters and recent-record timestamps according to the design.

The return documents must contain `schemaVersion: 2` and must not spread or write any former vehicle field.

- [ ] **Step 3: Update scheduler comments and logs**

Use `activityRecords` and `records` terminology exclusively.

- [ ] **Step 4: Run Functions tests**

```powershell
npm.cmd test -- --runInBand
npm.cmd run build
```

Expected: PASS with the cache-v2 tests from Task 5.

- [ ] **Step 5: Commit**

```powershell
git add functions/src
git commit -m "refactor(dashboard): replace vehicle cache with activity metrics"
```

---

### Task 7: Write failing frontend cache and rendering tests

**Files:**
- Modify in each repository: `src/__tests__/components/ServiceDashboard.test.tsx`
- Create in each repository: `src/__tests__/schemas/dashboardCacheV2.test.ts`

**Interfaces:**
- Consumes: Firestore cache documents produced by Task 6
- Produces: tested Zod parsing and user-facing activity-time formatting

- [ ] **Step 1: Write schema tests**

Assert a valid cache-v2 object parses and vehicle fields are absent from parsed data:

```ts
const parsed = CachedDashboardStatsSchema.parse({
  schemaVersion: 2,
  approvedOrgs: 1,
  totalUsers: 2,
  adminCount: 1,
  employeeCount: 1,
  totalRecords: 3,
  totalActivityMinutes: 210,
  pendingApps: 0,
  monthlyStats: {
    monthLabel: '2026년 7월',
    records: 3,
    activityMinutes: 210,
    activeUsers: 1,
    prevRecords: 2,
    prevActivityMinutes: 120,
    prevActiveUsers: 1,
  },
  lastUpdatedAt: '2026-07-30T00:00:00.000Z',
  computeDurationMs: 10,
});

expect(parsed.totalActivityMinutes).toBe(210);
expect(parsed).not.toHaveProperty('totalDistance');
```

Also assert an empty or v1 cache safely falls back without displaying distance as time.

- [ ] **Step 2: Write component assertions**

Render the overview/monthly sections with 210 minutes and assert:

```ts
expect(screen.getByText('3.5')).toBeInTheDocument();
expect(screen.getByText('총 활동시간')).toBeInTheDocument();
expect(screen.queryByText(/km|하이패스|예약 비율|즐겨찾기/)).not.toBeInTheDocument();
```

- [ ] **Step 3: Run targeted tests to verify RED**

```powershell
npm.cmd test -- --run src/__tests__/schemas/dashboardCacheV2.test.ts src/__tests__/components/ServiceDashboard.test.tsx
```

Expected: FAIL because the frontend still consumes the v1 vehicle-shaped cache.

- [ ] **Step 4: Commit failing tests**

```powershell
git add src/__tests__
git commit -m "test(dashboard): require activity cache rendering"
```

---

### Task 8: Implement frontend cache v2 and remove vehicle UI state

**Files:**
- Modify in each repository: `src/schemas/dashboardCache.ts`
- Modify in each repository: `src/hooks/serviceDashboard/types.ts`
- Modify in each repository: `src/hooks/serviceDashboard/useDashboardCacheState.ts`
- Modify in each repository: `src/hooks/serviceDashboard/useDashboardSort.ts`
- Modify in each repository: `src/hooks/useServiceDashboard.ts`
- Modify in each repository: `src/components/superAdmin/dashboard/dashboardUtils.ts`
- Modify in each repository: `src/components/superAdmin/dashboard/DashboardOverviewCards.tsx`
- Modify in each repository: `src/components/superAdmin/dashboard/DashboardMonthlyMetrics.tsx`
- Modify in each repository: `src/components/superAdmin/dashboard/DashboardOrgTable.tsx`
- Modify in each repository: `src/components/superAdmin/ServiceDashboard.tsx`

**Interfaces:**
- Consumes: cache-v2 contracts from Task 6
- Produces: domain-neutral service dashboard with record count, activity hours, and recent record date

- [ ] **Step 1: Replace schemas and types**

Use:

```ts
schemaVersion: z.literal(2).catch(2)
totalRecords: num
totalActivityMinutes: num
dailyRecordStats: Array<{ date: string; count: number }>
records: num
activityMinutes: num
lastRecordDate: string | null
```

Delete fuel, vehicle-type, hipass, favorite, quick-drive, recommendation, and reservation interfaces/constants/states.

- [ ] **Step 2: Add one formatting helper**

In `dashboardUtils.ts`:

```ts
export function minutesToHours(minutes: number): string {
  const hours = Math.max(0, minutes) / 60;
  return Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1);
}
```

- [ ] **Step 3: Update components and sorting**

Use `records` and `lastRecordDate`. Display `minutesToHours(totalActivityMinutes)` and the unit `시간`. Remove every unused vehicle-only panel/state from `ServiceDashboard`.

- [ ] **Step 4: Update notification type bucketing**

Extract a pure helper:

```ts
const LEGACY_NOTIFICATION_TYPES = new Set([
  'drive_log_reminder',
  'reservation_cancelled_maintenance',
  'reservation_confirmed',
  'reservation_reminder',
  'reservation_cancelled',
  'reservation_changed',
  'maintenance',
  'drive',
]);

export function normalizeNotificationType(type: string): string {
  return LEGACY_NOTIFICATION_TYPES.has(type) ? 'legacy_other' : type;
}
```

Map `legacy_other` to `기타 알림` and a neutral gray. Aggregate normalized keys before producing chart rows.

- [ ] **Step 5: Run frontend tests**

```powershell
npm.cmd test -- --run src/__tests__/schemas/dashboardCacheV2.test.ts src/__tests__/components/ServiceDashboard.test.tsx
npm.cmd run verify:service-identity
npm.cmd run type-check
npm.cmd run lint
```

Expected: PASS and no runtime/public vehicle-domain terms.

- [ ] **Step 6: Commit**

```powershell
git add src
git commit -m "refactor(dashboard): consume activity cache v2"
```

---

### Task 9: Complete cross-repository verification

**Files:**
- Modify generated build assets only when the normal build process requires it

**Interfaces:**
- Consumes: all previous tasks in each worktree
- Produces: three deployable, vehicle-free builds

- [ ] **Step 1: Run forbidden-term audit**

Run in each worktree:

```powershell
git grep -n -I -e 'vehicle-drive-log' -e '차량운행일지' -e '차량 운행일지' -- public src scripts functions/src functions/scripts e2e
```

Expected: no matches. Historical matches are allowed only in the weekly archive and the already committed brand design documents under `docs`.

- [ ] **Step 2: Run all tests**

Run with Node 22:

```powershell
npm.cmd test -- --run
Set-Location functions
npm.cmd test -- --runInBand
Set-Location ..
```

Expected: all test suites pass.

- [ ] **Step 3: Run static checks and production builds**

```powershell
npm.cmd run lint
npm.cmd run type-check
npm.cmd run build
```

Expected: exit code 0, bundle budget pass, and screenshots/service-worker included in `dist`.

- [ ] **Step 4: Inspect final diffs**

```powershell
git diff --check master...HEAD
git status --short
git log --oneline master..HEAD
```

Expected: only planned files; no pre-existing user dirty files in worktrees.

---

### Task 10: Review, merge, and manually deploy

**Files:**
- No additional source files

**Interfaces:**
- Consumes: verified feature branches
- Produces: three updated `master` branches and production Firebase releases

- [ ] **Step 1: Request code review**

Use `superpowers:requesting-code-review` for each repository. Address Critical and Important findings before merge.

- [ ] **Step 2: Merge locally**

Use `superpowers:finishing-a-development-branch`, select local merge to `master`, and preserve all original dirty files.

- [ ] **Step 3: Rebuild from original repositories**

Run Node 22 production builds from the original repositories so each real `.env` is used.

- [ ] **Step 4: Deploy Functions and Hosting manually**

Run sequentially:

```powershell
npx.cmd firebase deploy --only functions,hosting --project disability-record-app --non-interactive
npx.cmd firebase deploy --only functions,hosting --project disability-integrated-care --non-interactive
npx.cmd firebase deploy --only functions,hosting --project disability-after-school --non-interactive
```

Do not deploy Firestore/Storage rules in this task because they are unchanged.

- [ ] **Step 5: Refresh cache v2**

Invoke the existing authenticated dashboard refresh path or scheduled cache function for each project. Confirm `system/dashboardStats.schemaVersion == 2`.

- [ ] **Step 6: Verify production**

For each production site:

- HTTP 200 for `robots.txt`, `sitemap.xml`, both PWA screenshots, and the current hashed app assets
- correct service URL in sitemap
- correct service title and push tag in the hosted service worker
- no `vehicle-drive-log`, `차량운행일지`, or `차량 운행일지` in hosted public/runtime assets
- super-admin dashboard displays record counts and activity hours from cache v2

- [ ] **Step 7: Clean owned worktrees**

Remove only the three worktrees created in Task 1 and delete their merged feature branches. Leave all pre-existing worktrees untouched.

