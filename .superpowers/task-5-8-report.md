# Tasks 5–8 Report

## Status

Completed on `codex/remove-vehicle-remnants-weekly`, starting after `7db0ea3`.

- Functions dashboard cache now writes `schemaVersion: 2`, record counts, and activity minutes.
- Functions no longer read or bucket `favorites` or `reservations`.
- Frontend cache schemas safely default empty/v1 documents to cache-v2 zero values without converting distance.
- Overview, monthly metrics, sorting, and organization rows use activity-record terminology and minutes-to-hours formatting.
- Vehicle-only dashboard schemas, types, state, constants, and calculations were removed.
- Legacy reservation/drive notification types aggregate into `legacy_other` (`기타 알림`, neutral gray).

## TDD Evidence

- Functions RED: `dashboardBuilder.test.ts` failed because the old builder still required `parsed.favorites`; 9 existing suites and 72 existing tests passed.
- Functions GREEN: 10 suites, 73 tests passed.
- Frontend RED: two schema-v2 assertions and the 3.5-hour rendering assertion failed against the v1 cache/UI.
- Notification RED: both normalization tests returned `undefined` before the helper existed.
- Frontend GREEN: 3 targeted files, 8 tests passed.

## Commits

- `4f7e921` `test(dashboard): define activity cache v2`
- `ff8c17f` `refactor(dashboard): replace vehicle cache with activity metrics`
- `afe9c9d` `test(dashboard): require activity cache rendering`
- `f0eb417` `refactor(dashboard): consume activity cache v2 core`
- `1ee8106` `refactor(dashboard): remove vehicle-only dashboard state`

## Final Verification

All commands used Node `v22.22.1` via the required `fnm.exe`.

- Targeted frontend: 3 files, 8 tests passed.
- Service identity: 1 file, 2 tests passed.
- Frontend type-check: passed.
- Frontend lint: passed.
- Functions unit tests: 10 suites, 73 tests passed.
- Functions TypeScript build: passed.
- `git diff --check 7db0ea3..HEAD`: passed.

## Concerns

- The emulator expectation file was updated, but the final Functions command intentionally excludes `*.emulator.test.ts` per the repository test script; no running Firebase emulator was available for that integration test.
- The forbidden-term grep reports only the service-identity regression test's own expected literals; the identity gate itself passes.
- No Firestore data was mutated and nothing was deployed.

## Review Follow-up

- Replaced the 30-day `activityRecords` query with a full collection read so total activity minutes, organization totals, and the complete previous month use the same truthful all-time source.
- Removed `driverUid` from production and test code; active-user calculations use `createdBy` only.
- Froze builder tests at 2026-07-30 and added records from the full previous month and older history.
- Added a Functions read-path regression test. RED showed all-time and previous-month activity minutes as 0; GREEN includes the older record in global, organization, and previous-month metrics.
- Final Node 22 verification: Functions 11 suites/74 tests and build passed; frontend targeted 8 tests, identity 2 tests, type-check, and lint passed.
