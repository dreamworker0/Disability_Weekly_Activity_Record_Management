# 에이전트 공유 규칙 (Antigravity + Claude Code)

> 이 문서는 **Antigravity**와 **Claude Code** 양쪽 에이전트가 모두 참조하는 공유 규칙이다.
> 각 에이전트의 전용 설정은 별도로 관리된다:
> - **Antigravity**: `.agent/agents.md` → `.agent/rules/` → `.agent/skills/` → `.agent/workflows/`
> - **Claude Code**: `CLAUDE.md` → `.claude/skills/` (+ 세션 간 자동 메모리는 사용자 홈 `~/.claude/projects/<이 프로젝트>/memory/`)
>
> 문서↔디스크 정합성은 `npm run check:agent-docs`가 CI·프리커밋에서 강제한다.

---

## 1. 절대 금지 (Don'ts) — 핵심 8개

아래 규칙은 에이전트 종류에 관계없이 **반드시 준수**한다.
전체 금지 목록과 충돌 시 우선순위는 [agents.md §1](.agent/agents.md)의 D 목록이다 — S 는 그중 양쪽 에이전트에
공통으로 걸리는 핵심을 추린 것이고, 같은 규칙이면 `D 대응` 칸이 그 번호를 가리킨다(규칙을 고칠 때 양쪽을 함께 본다).

| # | 금지 항목 | 대안 | D 대응 | 상세 |
|---|----------|------|------|------|
| S1 | 컴포넌트 내부에서 Firestore 직접 호출 | `src/lib/firestore/{domain}.ts`에 함수 작성 후 import | D9 | [coding-conventions §3.1](.agent/rules/coding-conventions.md) |
| S2 | 조직 격리 필드 없는 Firestore 쿼리 | `orgId` 또는 `organizationId` (컬렉션별 상이 — §4) 필수 포함 | D10 | §4 대조표 |
| S3 | 프론트엔드 UI 가림만으로 권한 제어 | 백엔드(Rules/Functions)에서 반드시 재검증 | D11 | [role-based-access](.agent/rules/role-based-access.md) |
| S4 | Firestore 데이터 `as` 단언만으로 바인딩 | Zod `safeParse()` 또는 `.catch()` 폴백 필수 | — | [AI_RULES.md](AI_RULES.md) Rule 1 |
| S5 | 403/permission-denied에서 강제 로그아웃 | 토큰 갱신 시도 → 사용자에게 UI 피드백 | — | [AI_RULES.md](AI_RULES.md) Rule 2 |
| S6 | `window.alert/confirm/prompt` 사용 | `useConfirm()` / `useToast()` / `lib/notify` | D1~D3 | ESLint `no-restricted-globals` |
| S7 | 시크릿(API키 등) 코드 하드코딩 | `.env` 또는 환경변수로 관리 | — | [secure-coding-guidelines](.agent/rules/secure-coding-guidelines.md) |
| S8 | 과거 사고로 제거된 항목 재도입 (html2pdf, `includeAssets`, OCR `minInstances`, 원본 `xlsx` 등) | 재도입 금지 목록 대조 후 대안 사용 | D20 | [do-not-reintroduce](.agent/rules/do-not-reintroduce.md) |

---

## 2. 기술 스택

| 영역 | 기술 | 버전 | 비고 |
|------|------|------|------|
| Frontend | React + TypeScript | 19 | 함수 컴포넌트 + Hooks만 |
| Styling | TailwindCSS | v4 | CSS-first, `@theme` in `index.css` |
| State | Zustand | v5 | 전역 UI 상태만, 도메인 데이터는 훅 |
| Routing | React Router | v7 | — |
| Backend | Firebase JS SDK | v13 (Modular) | Auth, Firestore, Functions, Storage |
| Functions | Cloud Functions | v7 (2nd gen 만 — Gen1 금지, R21) | Node 24, 리전 `asia-northeast3`, **CommonJS 빌드** |
| Build | Vite | — | HMR, ESM, 분할 엔트리 (`build`가 `npx cap copy` 포함) |
| Native | Capacitor | v9 | Android/iOS 래퍼 (`capacitor.config.ts`). **미배포** — npm 패키지만 v9 이고 `android/`·`ios/` 프로젝트는 v8 기준이라, 네이티브를 빌드하려면 먼저 `npx cap migrate` 가 필요하다 |
| Test | Vitest + Playwright | — | jsdom, E2E emulator 지원 |

---

## 3. 데이터 접근 패턴

```
React 컴포넌트
  └─ 커스텀 훅 (src/hooks/{domain}/)
       └─ CRUD 함수 (src/lib/firestore/{domain}.ts)
            └─ Firebase Firestore SDK
```

- **CRUD 함수**: 도메인별 파일에 집중 → `index.ts`에서 re-export
- **실시간 구독**: `onSnapshot` 사용 시 반드시 `useEffect` cleanup에서 `unsubscribe()`
- **비정규화**: JOIN 방지를 위해 이름 등을 문서에 함께 저장

---

## 4. 조직 격리 필드 대조표

> **이 표가 유일한 사본이다.** CLAUDE.md·[coding-conventions §3.3](.agent/rules/coding-conventions.md)·스킬은 여기를 링크한다.
> 기준은 `firestore.rules` 가 실제로 검사하는 필드다 — 컬렉션을 추가하거나 rules 를 바꾸면 이 표도 고친다.

| 필드명 = `orgId` | 필드명 = `organizationId` |
|---|---|
| `activityRecords`, `activityPlans`, `beneficiaries`(+ 서브컬렉션 `hourHistories`), `beneficiaryMonthlyActivities`, `programs`, `voucherPayments`, `substituteStaff`, `billingSnapshots`, `groups`(클라이언트 모듈 제거 — R12) | `organizations`, `users`, `classMatchings`, `notifications` |

> 새 컬렉션은 가급적 `orgId`로 통일한다. `organizations/{orgId}/accessLogs` 처럼 경로로 격리되는 서브컬렉션은 필드가 아니라 부모 와일드카드로 판정한다.

---

## 5. UI 공통 규칙

- **색상**: 커스텀 토큰만 사용 (`primary-*`, `accent-*`, `surface-*`)
- **다크 모드**: 인라인 색상 시 반드시 `dark:` 변형 페어링
- **접근성**: 모든 인터랙티브 요소에 `aria-label` / `role` 속성 확보 (장애인 서비스 앱)
- **터치 타겟**: 최소 48px
- **토스트**: 컴포넌트·훅 내 `useToast()`, React 트리 밖 유틸은 `lib/notify`의 `toast` (⛔ `react-hot-toast` 재도입 금지 — `<Toaster/>` 미마운트로 무음)
- **확인 다이얼로그**: `useConfirm()` 훅

---

## 6. 작업별 참조 스킬

스킬은 `.agent/skills/{name}/SKILL.md`에 있다. 비일상적 작업을 수행하기 전에 해당 스킬을 먼저 읽는다.
각 스킬의 용도는 SKILL.md 프론트매터 `description` 에 있고, 전체 목록 표는 [CLAUDE.md](CLAUDE.md) "Key references" 한 곳에만 둔다
(`check:agent-docs` 가 그 표와 디스크를 양방향으로 맞춘다 — 예전에는 여기에도 부분 사본이 있어 일부 스킬이 빠져 있었다).

---

## 7. 검증 파이프라인

코드 변경 후 lint → type-check → build → test 순서로 검증한다. 변경 범위별로 어느 단계를 돌리는지,
재시도 규칙(2회 후 보고), 문서만 바꿨을 때 `npm run check:agent-docs` 를 돌리는 예외는
[agents.md §2](.agent/agents.md)의 표가 정본이다 — 두 곳에 두면 한쪽이 낡는다.
