# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Before changing code, read [.agent/agents.md](.agent/agents.md) §1–§2** — the authoritative prohibitions (D-numbered), conflict-resolution priority, and the verification loop. This file is a quick orientation that links into it.
> [AGENTS_SHARED.md](AGENTS_SHARED.md) is the single source for facts shared with Antigravity (tech stack, data-access pattern, **org-isolation field table §4**). Its S-numbered core list overlaps the D list — its `D 대응` column maps each S to its D where one exists, so read them as one rule set, not two.
> **Before restoring "missing" code or re-adding a library, check [.agent/rules/do-not-reintroduce.md](.agent/rules/do-not-reintroduce.md)** — things deliberately removed after real incidents (R-numbered list; entries keep growing — never assume you know the full range).

## Project

장애인 주간 활동 지원 관리 PWA — multi-tenant web app for social welfare organizations to manage disability activity support records, weekly/monthly plans, OCR-driven org verification, and Kakao alimtalk/FCM notifications. Frontend is Vite + React 19 + TS; backend is Firebase (Firestore, Auth, Cloud Functions on Node 24, Storage, Hosting).

## Commands

Run from repo root unless noted. Node 24 is required (`fnm use 24`).

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server at localhost:5173 |
| `npm run build` | Production build (pre: `generate-sw-config.ts`; then `npx cap copy` for Capacitor; post: `check-bundle-size.ts`) |
| `npm run lint` | ESLint (flat config in `eslint.config.js`) with `--max-warnings=0`, so warnings fail too. Covers **both** `src/` and `functions/src/` (only `functions/lib` is ignored). Enforces `no-explicit-any`, `no-restricted-globals` for `alert`/`confirm`/`prompt`, and `no-restricted-imports` for the do-not-reintroduce list |
| `npm run type-check` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (jsdom) |
| `npm run test:e2e` | Playwright (mock 인증, 비로그인 화면 위주) |
| `npm run test:e2e:emulator` | Playwright + Firebase Auth/Firestore 에뮬레이터 — 실제 인증·rules·실데이터 플로우 (`e2e/emulator/README.md` 참고) |
| `npm run test:rules` | Firestore security rules unit tests (`npm run test:rules:ci` wraps in emulator) |
| `npm run check:agent-docs` | Agent docs/skills sync check (also runs in CI + pre-commit) — keeps `.agent/`·CLAUDE.md·skill tables aligned with disk |
| `npm run check:dead-code` | knip — unused files & dependencies (CI + pre-push). Config `knip.json`; `exports` is excluded from the gate (named/default false positives) |
| `npm run audit` / `health` / `db-export` / `db-seed` | Custom `tsx scripts/*.ts` utilities |
| `cd functions && npm test` | Jest (ts-jest). Emulator tests are excluded by the **jest config** (`testPathIgnorePatterns: ["emulator"]`), so a bare `npx jest` works too; run them with `npm run test:emulator` (which overrides that ignore) under `firebase emulators:exec`. CI runs them in a separate step on a repo-private port range (`scripts/ci-emulator-config.mjs`) |
| `cd functions && npm run build` | Compile Functions TS → `functions/lib/` (also copies `src/lib/faqData.ts` into functions tree) |
| `firebase deploy` / `--only functions` / `--only firestore:rules,storage` | Deploy (긴급 수동 경로 — 정식 경로는 master 머지) |

Single test: `npx vitest run path/to/file.test.ts` (frontend) or `cd functions && npx jest path/to/file.test.ts` (backend).

Pre-commit hook (`.husky/pre-commit`) runs three gates: `npm run type-check` → `npm run check:agent-docs` → lint-staged (ESLint --fix + `vitest related --run` on staged JS/TS). Full build is NOT in the hook — `.husky/pre-push` blocks direct pushes to master, then runs check:shared-drift + type-check + build + `npm run audit` + check:circular + check:dead-code, and `.husky/commit-msg` runs commitlint. Deploys go through GitHub Actions: **pushing to master IS a production deploy** (`deploy.yml` fires on the *CI run's* completion, not the push itself, so there are two runs to watch: CI → Deploy; `.github/**`-only and `.md`-only commits are gated out) — watch it yourself and diagnose failures yourself, don't ask the user to relay errors. **How to watch depends on where you run**: locally it's `gh run list` / `gh run watch`; in a **cloud session (Claude Code on the web) there is no `gh` CLI** — use the GitHub MCP tools instead (`pull_request_read` with `get_check_runs` is the cheapest for a PR; `get_job_logs` with `failed_only` replaces `--log-failed`). Recipes and pitfalls: `.agent/rules/deploy-guard.md` §2.1.

## Architecture

### Three roles, one codebase
RBAC is the central design constraint (`.agent/rules/role-based-access.md`):
- `superAdmin` — platform owner; org approval/management
- `admin` — org manager; org's beneficiaries, staff, plans, records, settings
- `employee` (활동지원사) — only their assigned beneficiaries and own records

UI lives in `src/components/{superAdmin,admin,employee,common,auth}/`. Role gating is enforced **twice**: conditionally in React via `useAuth`, AND again in `firestore.rules` + every Cloud Function. Never rely on hidden UI for security.

### Multi-tenant data isolation
Every org-scoped Firestore doc carries an org-isolation field — but the **field name differs by collection**: `orgId` for most, `organizationId` for a few (`users`, `classMatchings`, `notifications`, …). **Check the table in [AGENTS_SHARED.md §4](AGENTS_SHARED.md) before writing a query** — it is the only copy of the mapping. All CRUD helpers in `src/lib/firestore/*.ts` take the org ID as their first parameter (named `orgId`). `firestore.rules` enforces this via Custom Claims(`request.auth.token.orgId/role`) 기반 helpers — `isOrgMember(orgId)` / `isOrgAdmin(orgId)` / `isSuperAdmin()` / `canWriteMenu(orgId, menuKey)`; `orgFieldUnchanged()` keeps the org-isolation field immutable on update (see `.agent/rules/firestore-rules.md`). There is **no** superAdmin wildcard rule — include `isSuperAdmin()` explicitly where intended. When adding a collection: write the rule with these helpers, **never** put subcollection rules at the top level — nest them inside the parent `match` block and use the parent wildcard as the orgId.

### Data flow
- React components consume **custom hooks** in `src/hooks/` (domain folders for complex features: `activityRecord/`, `auth/`, `firestore/`, `monthlyActivityReport/`, `programManager/`, `serviceDashboard/`).
- Hooks call **domain CRUD functions** in `src/lib/firestore/{domain}.ts` (re-exported from `src/lib/firestore/index.ts`). Components should not call Firestore directly except for a one-shot `getDoc`.
- Real-time subscriptions use `onSnapshot`; the `useEffect` must return its `unsubscribe`.
- Denormalize across docs (e.g. names alongside IDs) to avoid client-side joins; keep denormalized fields in sync on update.

### Validation & error resilience (AI_RULES.md — strict)
- **Never** bind Firestore/API data with `as` casts or bare `schema.parse()`. Use `schema.safeParse()` or `.catch()` fallbacks on the Zod schema so render never crashes on malformed data. Schemas live in `src/schemas/`.
- **Never** auto-redirect or `signOut()` on `permission-denied` / 401 / 403. First try `auth.currentUser.getIdToken(true)` to refresh; otherwise surface a toast with an explicit user action. See `.agent/skills/handle-firebase-auth-stability/SKILL.md`.

### State management
- **Zustand v5** for global UI state only (theme, sidebar, toast, modal). Domain data stays in hooks + Firestore.
- Always use individual selectors or `useShallow` — never destructure the entire store (`const { a, b } = useStore()` is banned).
- `persist` middleware requires `version` + `migrate` for offline cache stores.
- Full guide: `.agent/rules/state-management.md`, optimization: `.agent/skills/zustand-store-optimization/SKILL.md`.

### UI conventions
- **Toasts**: In React components, use `useToast()` hook. In `src/lib/` utilities (outside React tree), use `src/lib/notify.ts`: `import { toast } from '../lib/notify'; toast.success('msg');`. Repeating notifications (auto-save) take a `key` so they replace instead of stacking. **`react-hot-toast` must not be reintroduced** — no `<Toaster />` is mounted, so its calls render nothing (see `.agent/rules/do-not-reintroduce.md`).
- **Confirms**: `useConfirm()` hook → `await confirm({ message, title, confirmColor })`. `window.alert/confirm/prompt` are ESLint-banned.
- TailwindCSS **v4** (`@tailwindcss/vite`; CSS-first config — `@import "tailwindcss"` + `@theme` in `src/index.css`, no tailwind.config file). v4 emits `oklch()` palette colors. Print/PDF output is **native browser print** (`window.print()`) via `PrintViewShell.tsx` (A4 `@page` + print-only CSS), not DOM capture — the old html2canvas/html2pdf.js PDF-download path was removed 2026-06 (do not reintroduce; see `.agent/skills/add-print-view/SKILL.md`). Dark mode is system+user toggle (`useTheme`, `useForceLightMode` for landing/auth).
- PWA: two service workers — the app SW is built by `vite-plugin-pwa` (injectManifest, `src/sw.ts`); the FCM SW (`public/firebase-messaging-sw.js`) is generated at prebuild by `scripts/generate-sw-config.ts` (never edit the generated file).
- **Accessibility**: All interactive elements need `aria-label`/`role` attributes. This is a disability service app — accessibility is non-negotiable.

### Cloud Functions (`functions/src/`)
TypeScript with `import`/`export` syntax compiled to **CommonJS** (`functions/tsconfig.json` sets `module: "commonjs"`; there is no `"type": "module"`), `firebase-functions` v7 (2nd gen). Don't switch the build to ESM — `utils/sentry.ts` relies on a lazy `require()`. Layout: `api/` (callable/HTTP), `triggers/` (Firestore triggers), `scheduler/` (scheduled), `utils/` (shared helpers, e.g. `sendNotification.ts`, `notifyNewApplication.ts`), `caching/`, `scripts/` (one-shot ops). `index.ts` only re-exports — keep business logic in dedicated modules.

Standard config: `region: "asia-northeast3"`, `cors: true` for HTTP, `timeZone: "Asia/Seoul"` + `retryCount: 0` for schedules. For triggers that may rewrite their own doc, gate with a `syncSource` flag or before/after field comparison to avoid loops. For race-prone writes, use `db.runTransaction` and re-read inside the transaction. **Memory/timeout figures live in `.agent/rules/cloud-functions.md`** — don't restate them here; two copies means one goes stale.

Alimtalk: Kakao messages go through a Cafe24 PHP proxy → Aligo. Details (env vars, the character-for-character template matching rule) are in `.agent/skills/add-alimtalk-template/SKILL.md`.

### Build entry points
`src/main.tsx` is the standard entry. `src/lightEntry.tsx` and `src/appEntry.tsx` exist for split entries (lighter bundle for landing vs full app) — check `vite.config.js` before changing entry behavior.

## Key references
- `.agent/rules/` — authoritative coding conventions (`coding-conventions.md`), Cloud Functions (`cloud-functions.md`), Firestore rules (`firestore-rules.md`), RBAC (`role-based-access.md`), **do-not-reintroduce (`do-not-reintroduce.md` — removed-for-a-reason list)**, deploy guard (`deploy-guard.md`), **cloud session (`cloud-session.md` — Claude Code on the web 전용 제약: 커밋 금지 생성 파일, 미주입 env, 4 vCPU flake)**, error handling, offline-first, PWA mobile-first, design system, state management, secure coding, pre-commit, monthly-activity-report.
- `.agent/skills/` — task playbooks. **Consult the relevant SKILL.md before non-trivial changes** in its area. Each is also exposed to Claude Code as a generated wrapper in `.claude/skills/` (Claude Code only discovers skills there) — edit the `.agent/skills` original, then run `npm run sync:claude-skills`; `check:agent-docs` fails on drift:

| Task | Skill path |
|------|------------|
| Add React component | `.agent/skills/add-component/SKILL.md` |
| Add custom hook | `.agent/skills/add-hook/SKILL.md` |
| Add Cloud Function | `.agent/skills/add-cloud-function/SKILL.md` |
| Rate limiting (Cloud Function) | `.agent/skills/add-rate-limiting/SKILL.md` |
| Modify Firestore schema | `.agent/skills/modify-firestore-schema/SKILL.md` |
| Add Firestore subcollection | `.agent/skills/handle-firestore-subcollection/SKILL.md` |
| Zod validation & safe parsing | `.agent/skills/advanced-zod-error-handling/SKILL.md` |
| Auth stability (zombie sessions) | `.agent/skills/handle-firebase-auth-stability/SKILL.md` |
| Excel export | `.agent/skills/add-export-feature/SKILL.md` |
| Print view (A4/PDF) | `.agent/skills/add-print-view/SKILL.md` |
| Dark mode audit | `.agent/skills/dark-mode-audit/SKILL.md` |
| Settings UI pattern | `.agent/skills/settings-ui/SKILL.md` |
| Data migration script | `.agent/skills/data-migration-script/SKILL.md` |
| Personal-data retention/purge job | `.agent/skills/add-retention-job/SKILL.md` |
| Firestore query optimization | `.agent/skills/firestore-query-optimization/SKILL.md` |
| Zustand store optimization | `.agent/skills/zustand-store-optimization/SKILL.md` |
| Write tests (Vitest/Playwright) | `.agent/skills/write-test/SKILL.md` |
| Security audit (CSO mode) | `.agent/skills/security-audit/SKILL.md` |
| Kakao alimtalk template | `.agent/skills/add-alimtalk-template/SKILL.md` |
| Sentry & App Check filtering | `.agent/skills/handle-sentry-and-appcheck/SKILL.md` |
| Notifications (in-app + FCM push) | `.agent/skills/add-notification/SKILL.md` |
| Storage file upload | `.agent/skills/add-storage-upload/SKILL.md` |
| Landing/FAQ/release notes content | `.agent/skills/update-service-content/SKILL.md` |
| PWA feature addition | `.agent/skills/add-pwa-feature/SKILL.md` |
| Code cleanup checklist | `.agent/skills/cleanup/SKILL.md` |
| Deployment troubleshooting | `.agent/skills/troubleshoot-deployment/SKILL.md` |

- `AI_RULES.md` — the two non-negotiable safety rules (Zod-safe parsing, safe auth error handling).
- `README.md` — feature list, env var names, Cloud Functions catalogue.
- `OPERATIONS.md`, `ROLLBACK.md` — deploy/incident playbooks.
- `docs/decisions/` — 아키텍처 결정 기록(ADR)과 알려진 부채(코드만으로는 안 보이는 배경·미완 마이그레이션·평행 경로 등).
