# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **First, read [.agent/agents.md](.agent/agents.md)** — the project's agent constitution (D1~D19 prohibitions and conflict-resolution priority). It is the authoritative entry point; this file is a quick orientation that links into it.

## Project

장애인 주간 활동 지원 관리 PWA — multi-tenant web app for social welfare organizations to manage disability activity support records, weekly/monthly plans, OCR-driven org verification, and Kakao alimtalk/FCM notifications. Frontend is Vite + React 19 + TS; backend is Firebase (Firestore, Auth, Cloud Functions ESM on Node 22, Storage, Hosting).

## Commands

Run from repo root unless noted. Node 22 is required (`fnm use 22`).

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server at localhost:5173 |
| `npm run build` | Production build (runs `generate-sw-config.ts` pre, `check-bundle-size.ts` post) |
| `npm run lint` | ESLint (flat config in `eslint.config.js`); enforces `no-explicit-any` and `no-restricted-globals` for `alert`/`confirm`/`prompt` |
| `npm run type-check` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (jsdom) |
| `npm run test:e2e` | Playwright (mock 인증, 비로그인 화면 위주) |
| `npm run test:e2e:emulator` | Playwright + Firebase Auth/Firestore 에뮬레이터 — 실제 인증·rules·실데이터 플로우 (`e2e/emulator/README.md` 참고) |
| `npm run audit` / `health` / `db-export` / `db-seed` | Custom `tsx scripts/*.ts` utilities |
| `cd functions && npm test` | Jest (ts-jest) for Cloud Functions; emulator tests run separately via `npm run test:emulator` |
| `cd functions && npm run build` | Compile Functions TS → `functions/lib/` (also copies `src/lib/faqData.ts` into functions tree) |
| `firebase deploy` / `--only functions` / `--only firestore:rules,storage` | Deploy |

Single test: `npx vitest run path/to/file.test.ts` (frontend) or `cd functions && npx jest path/to/file.test.ts` (backend).

Pre-commit runs lint-staged: ESLint --fix + `vitest related --run` on staged JS/TS only. Type-check and full build are NOT in the hook — they run in CI / before push.

## Architecture

### Three roles, one codebase
RBAC is the central design constraint (`.agent/rules/role-based-access.md`):
- `superAdmin` — platform owner; org approval/management
- `admin` — org manager; org's beneficiaries, staff, plans, records, settings
- `employee` (활동지원사) — only their assigned beneficiaries and own records

UI lives in `src/components/{superAdmin,admin,employee,common,auth}/`. Role gating is enforced **twice**: conditionally in React via `useAuth`, AND again in `firestore.rules` + every Cloud Function. Never rely on hidden UI for security.

### Multi-tenant data isolation
Every org-scoped Firestore doc carries an org-isolation field — but the **field name differs by collection**: `orgId` for most collections (`activityRecords`, `activityPlans`, `beneficiaries`, `programs`, `groups`, `voucherPayments`, …) and `organizationId` for a few (`organizations`, `users`, `classMatchings`). Check `.agent/rules/coding-conventions.md` §3.3 for the mapping before writing a query. All CRUD helpers in `src/lib/firestore/*.ts` take the org ID as their first parameter (named `orgId`). `firestore.rules` enforces this via `belongsToMyOrg()` / `newBelongsToMyOrg()` / `isOrgMember(orgId)` / `isOrgAdmin(orgId)` helpers (see `.agent/rules/firestore-rules.md`). When adding a collection: write the rule with these helpers, **never** put subcollection rules at the top level — nest them inside the parent `match` block and use the parent wildcard as the orgId.

### Data flow
- React components consume **custom hooks** in `src/hooks/` (domain folders for complex features: `monthlyActivityReport/`, `programManager/`, `serviceDashboard/`, `voucherVerification/`, `auth/`, `firestore/`).
- Hooks call **domain CRUD functions** in `src/lib/firestore/{domain}.ts` (re-exported from `src/lib/firestore/index.ts`). Components should not call Firestore directly except for a one-shot `getDoc`.
- Real-time subscriptions use `onSnapshot`; the `useEffect` must return its `unsubscribe`.
- Denormalize across docs (e.g. names alongside IDs) to avoid client-side joins; keep denormalized fields in sync on update.

### Validation & error resilience (AI_RULES.md — strict)
- **Never** bind Firestore/API data with `as` casts or bare `schema.parse()`. Use `schema.safeParse()` or `.catch()` fallbacks on the Zod schema so render never crashes on malformed data. Schemas live in `src/schemas/`.
- **Never** auto-redirect or `signOut()` on `permission-denied` / 401 / 403. First try `auth.currentUser.getIdToken(true)` to refresh; otherwise surface a toast with an explicit user action. See `.agent/skills/handle-firebase-auth-stability/SKILL.md`.

### UI conventions
- Toasts via `useToast()`; confirms via `useConfirm()`. `window.alert/confirm/prompt` are ESLint-banned.
- TailwindCSS **v4** (`@tailwindcss/vite`; CSS-first config — `@import "tailwindcss"` + `@theme` in `src/index.css`, no tailwind.config file). v4 emits `oklch()` palette colors, which html2canvas-based DOM capture (PDF download) cannot parse — reuse the `inlineModernColors` conversion in `useMonthlyDownloads.ts` for any new capture feature. Dark mode is system+user toggle (`useTheme`, `useForceLightMode` for landing/auth).
- PWA: service worker config generated at build time by `scripts/generate-sw-config.ts`; `public/firebase-messaging-sw.js` handles FCM.

### Cloud Functions (`functions/src/`)
TypeScript ESM, `firebase-functions` v6 (2nd gen). Layout: `api/` (callable/HTTP), `triggers/` (Firestore triggers), `scheduler/` (scheduled), `utils/` (shared helpers, e.g. `sendNotification.ts`, `notifyNewApplication.ts`), `caching/`, `scripts/` (one-shot ops). `index.ts` only re-exports — keep business logic in dedicated modules.

Standard config: `region: "asia-northeast3"`, `cors: true` for HTTP, `timeZone: "Asia/Seoul"` + `retryCount: 0` for schedules. Bump `memory`/`timeoutSeconds` only for OCR/AI (512MiB/120s) or backup (1GiB/540s). For triggers that may rewrite their own doc, gate with a `syncSource` flag or before/after field comparison to avoid loops. For race-prone writes (e.g. duplicate reservations, mileage counters), use `db.runTransaction` and re-read inside the transaction.

Alimtalk: Kakao messages go through a Cafe24 PHP proxy → Aligo. Requires `ALIMTALK_PROXY_URL`, `ALIMTALK_PROXY_TOKEN`, `X-API-Token` header; template body must match the registered Aligo template character-for-character (LF newlines).

### Build entry points
`src/main.tsx` is the standard entry. `src/lightEntry.tsx` and `src/appEntry.tsx` exist for split entries (lighter bundle for landing vs full app) — check `vite.config.js` before changing entry behavior.

## Key references
- `.agent/rules/` — authoritative coding conventions (`coding-conventions.md`), Cloud Functions (`cloud-functions.md`), Firestore rules (`firestore-rules.md`), RBAC (`role-based-access.md`), error handling, offline-first, PWA mobile-first, design system, secure coding, pre-commit, monthly-activity-report.
- `.agent/skills/` — task playbooks (add-component, add-cloud-function, add-hook, modify-firestore-schema, add-zod-validation, advanced-zod-error-handling, handle-firebase-auth-stability, react-performance-optimization, write-test, etc.). Consult the relevant skill before non-trivial changes in its area.
- `AI_RULES.md` — the two non-negotiable safety rules (Zod-safe parsing, safe auth error handling).
- `README.md` — feature list, env var names, Cloud Functions catalogue.
- `OPERATIONS.md`, `ROLLBACK.md` — deploy/incident playbooks.
