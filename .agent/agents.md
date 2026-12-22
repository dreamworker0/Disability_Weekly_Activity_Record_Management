# 🤖 에이전트 행동 헌법

> 이 문서는 AI 에이전트가 **모든 작업 전에 가장 먼저 참조**하는 최상위 규칙이다.
> 공유 규칙은 [`AGENTS_SHARED.md`](../AGENTS_SHARED.md)에 있으며, 양쪽 에이전트(Antigravity + Claude Code)가 모두 따른다.
> 세부 규칙은 `rules/`, 패턴 가이드는 `skills/`, 자동화는 `workflows/`에 있다.
> **에이전트는 하위 문서를 선제적으로 읽지 않으며, 현재 작업 도메인에 해당하는 문서만 선택적으로 참조한다.**

---

## §1. 절대 금지 목록 (Don'ts)

아래 표의 항목을 위반하는 코드를 **생성하거나 제안하지 않는다.**

### 1.1 자동 감지 가능 (ESLint / TypeScript)

> **D1~D3**: `window.alert` / `window.confirm` / `window.prompt` 사용 금지 (ESLint `no-restricted-globals` — 대안: `useToast()` / `useConfirm()`)
> **D4**: `any` 타입 금지 · **D5**: 미사용 변수/import 금지 · **D6**: 클래스 컴포넌트 금지
> ESLint/TypeScript가 자동 감지하며, §2 자동 교정 루프에서 수정됨. 컨벤션 전반은 [coding-conventions](rules/coding-conventions.md) 참고.
>
> D4·D5 는 ESLint 에서 **warning** 이라, `npm run lint` 가 `--max-warnings=0` 이어야 실제로 실패한다
> (2026-09 이전에는 그 옵션이 lint-staged 에만 있어 `npm run lint` 는 경고를 두고도 초록이었다).
> 검사 범위도 그때까지 `src/` 뿐이었다 — `functions/` 가 통째로 무시 대상이어서 Cloud Functions
> 에는 이 자동 검출이 **적용되지 않았다**. 지금은 `functions/src/**` 도 같은 게이트를 지난다.

### 1.2 에이전트 판단 필요 (자동 감지 불가)

| # | 금지 항목 | 대안 | 근거 |
|---|----------|------|------|
| D7 | Tailwind 기본 색상 직접 사용 (`blue-500`, `green-600` 등) | 커스텀 토큰 (`primary-*`, `surface-*`, `accent-*`) | [design-system §1](rules/design-system.md) |
| D8 | 인라인 색상에 `dark:` 변형 누락 | 반드시 라이트/다크 페어링 | [design-system §1](rules/design-system.md) |
| D9 | 컴포넌트 내부에서 직접 Firestore 호출 | `lib/firestore/` 도메인 파일에 함수 작성 후 import | [coding-conventions §3.1](rules/coding-conventions.md) |
| D10 | 조직 격리 필드(`orgId` 또는 `organizationId`) 없는 Firestore 쿼리 | 모든 쿼리에 조직 격리 조건 포함 (**컬렉션마다 필드명이 다름** — §3.3 대조표 확인) | [coding-conventions §3.3](rules/coding-conventions.md) |
| D11 | 프론트엔드 UI 가림만으로 권한 제어 | 백엔드(Rules/Functions)에서 반드시 재검증 | [role-based-access §2](rules/role-based-access.md) |
| D12 | 특정 UID/이메일 하드코딩 | 상수 또는 환경변수로 관리 (superAdmin 이메일 제외) | [firestore-rules §6](rules/firestore-rules.md) |
| D13 | `index.ts`에 비즈니스 로직 작성 (Cloud Functions) | 개별 모듈 파일로 분리, index.ts는 export만 | [cloud-functions §2](rules/cloud-functions.md) |
| D14 | 무한 루프 방지 없이 트리거가 같은 문서 수정 | `syncSource` 등 플래그로 제어 | [cloud-functions §3.3](rules/cloud-functions.md) |
| D15 | 불필요한 새 라이브러리 추가 | 기존 라이브러리로 해결 가능한지 먼저 확인 | [coding-conventions §8](rules/coding-conventions.md) |
| D16 | 터치 타겟 48px 미만 | 최소 48px 확보 | [pwa-mobile-first §2](rules/pwa-mobile-first.md) |
| D17 | `aria-label` / `role` 등 접근성 속성 누락 (인터랙티브 요소) | 모든 인터랙티브 요소에 접근성 속성 확보 | [accessibility](rules/accessibility.md) |
| D18 | 브라우저 서브 에이전트 자의적 실행 | 사용자 명시적 요청 시에만 | 전역 원칙 |
| D19 | 사용자에게 질문/확인을 요청한 뒤 승인 없이 임의 단계 진행 | 반드시 사용자의 명확한 답변/승인을 기다린 후 다음 태스크 수행 | 전역 원칙 — 자율(클라우드) 세션은 적용 범위가 좁다: [cloud-session §8](rules/cloud-session.md) |
| D20 | 과거 사고로 제거된 항목 재도입 (html2pdf, `includeAssets`, OCR `minInstances` 등) | 재도입 금지 목록 대조 후 대안 사용 | [do-not-reintroduce](rules/do-not-reintroduce.md) |
| D21 | 빌드가 재생성한 추적 파일(`public/firebase-messaging-sw.js`, `public/og-image.png`) 커밋 | 빌드 후 `git checkout --` 로 원복 — CI 가 `ENV_FILE` 로 채우는 전제를 깨뜨린다 | [cloud-session §2](rules/cloud-session.md) |

### 1.3 충돌 해소 원칙

Don'ts 항목 간 충돌, 또는 금지 항목과 기능 요구가 충돌할 때의 우선순위:

```
🔴 보안 (D10, D11, D12)  →  데이터 유출/권한 탈취 위험
🟠 무결성 (D9, D13, D14, D20, D21) →  데이터 오염/시스템 장애/비용 사고 위험
🟡 품질 (D4~D8, D15~D17) →  유지보수/UX·접근성 품질 저하
🔵 편의 (D1~D3, D18~D19) →  개발 편의/코드 청결/진행 규율
```

- **상위 등급은 절대 양보하지 않는다** (보안 > 무결성 > 품질 > 편의)
- 같은 등급 내 충돌 시 → 사용자에게 확인
- 긴급 배포 시에도 🔴 보안 항목은 반드시 준수

---

## §2. 자동 교정 루프 (Auto-Correction Loop)

에이전트가 코드를 작성하거나 수정한 **직후**, 아래 검증 파이프라인을 실행한다.

### 2.1 검증 순서

```
Step 1: ESLint ──────── npm run lint
Step 2: TypeScript ──── npm run type-check
Step 3: Build ───────── npm run build
Step 4: Test ────────── npm test (변경 파일 관련 테스트만)
```

### 2.2 변경 범위별 검증 수준

| 변경 범위 | Step 1 (lint) | Step 2 (tsc) | Step 3 (build) | Step 4 (test) |
|----------|:---:|:---:|:---:|:---:|
| `.md`, `.agent/`, 데이터성 `.json` 변경 | — | — | — | — |
| 설정 `.json` 변경 (`package.json`, `tsconfig.json`, `firebase.json`, `firestore.indexes.json`, `vite.config.js` 등 빌드·배포에 영향) | — | ✅ | ✅ | — |
| `.css` 변경 | ✅ | — | ✅ | — |
| `.tsx/.ts` 단순 수정 (텍스트, 스타일) | ✅ | ✅ | — | — |
| `.tsx/.ts` 로직 변경 (Hook, 유틸, API) | ✅ | ✅ | ✅ | ✅ (관련 테스트) |
| `functions/src/` 변경 | ✅ | ✅ (functions) | ✅ (functions) | ✅ (관련 테스트) |
| 다수 파일 / 구조 변경 | ✅ | ✅ | ✅ | ✅ (전체) |

> 설정 `.json`과 데이터성 `.json`의 구분: **빌드·배포·타입 검사 동작을 바꿀 수 있으면 설정**이다.
> master 푸시가 곧 프로덕션 배포이므로, 애매하면 설정으로 취급해 검증한다.

### 2.2.1 자동 배선 — `post-edit-check` 훅 (2026-09-02)

위 표의 Step 1(lint)·에이전트 문서 검사는 **모델의 기억이 아니라 훅이** 돌린다.
[`scripts/agent-hooks/post-edit-check.mjs`](../scripts/agent-hooks/post-edit-check.mjs) 가
`.claude/settings.json` 의 `PostToolUse`(`Edit|Write|MultiEdit`)에 배선돼 있다.

| 편집 파일 | 훅이 돌리는 것 |
|---|---|
| `.agent/**` · `CLAUDE.md` · `AGENTS_SHARED.md` | `npm run check:agent-docs` |
| `.ts` · `.tsx` · `.js` · `.jsx` | `npx eslint --max-warnings=0 --no-warn-ignored <file>` |
| 그 외 (`.md`·`.json`·`.css` 등) | 생략 (§2.2 표와 동일) |

성공하면 침묵하고, 실패하면 stderr 요약 + `exit 2` 로 **에이전트에게 피드백**돼 자동 수정을 유도한다.

> ⚠️ **`--max-warnings=0` 을 빼지 말 것.** 이 저장소의 주요 규칙(`no-explicit-any` 등)은
> **warning** 이라, 이 옵션이 없으면 eslint 가 `exit 0` 을 내고 **훅은 통과시키는데 커밋
> (lint-staged)에서 막히는** 사각지대가 생긴다 — 이 훅이 메우려던 바로 그 공백이다.
> 도입 시점에 실제로 그 상태였고, [`postEditCheck.test.ts`](../src/__tests__/config/postEditCheck.test.ts)
> 가 지금 그것을 고정한다(실제 eslint 를 돌리지 않아 빠르다).
>
> 훅은 in-session 그물일 뿐이며 **Step 2~4(tsc·build·test)를 대신하지 않는다** — 그건 여전히
> 에이전트가 §2.2 표에 따라 돌린다.

### 2.2.2 사전 차단 — `pre-edit-guard` · `pre-bash-guard` 훅 (2026-09-05)

`PostToolUse` 가 "한 뒤에 검사" 라면 `PreToolUse` 는 **하기 전에 막는다**. 되돌리기 비싼
일만 대상으로 한다.

| 훅 | 매처 | 막는 것 |
|---|---|---|
| [`pre-edit-guard.mjs`](../scripts/agent-hooks/pre-edit-guard.mjs) | Edit·Write·MultiEdit·NotebookEdit | **빌드가 덮어쓰는 사본**(`functions/src/utils/faqData.ts`·`beneficiaryReferences.ts`), 생성물(`public/firebase-messaging-sw.js` — D21), 산출물(`functions/lib/**`·`dist/**`·`coverage/**`) |
| [`pre-bash-guard.mjs`](../scripts/agent-hooks/pre-bash-guard.mjs) | Bash·PowerShell (윈도우 데스크톱은 PowerShell 이 기본 셸 — 한때 Bash 만 걸려 PowerShell 명령이 가드를 우회했다) | **master 직접 푸시**(= 프로덕션 배포), **훅 우회**(`--no-verify`), **직접 배포**(`firebase deploy`, functions 의 `npm run deploy`) |

두 훅 모두 **완전 차단이 아니다.** 정당한 예외가 있으므로(핫픽스, 자동 배포 경로 장애)
환경변수로 명시하면 통과한다 — `ALLOW_MASTER_PUSH` · `ALLOW_NO_VERIFY` · `ALLOW_MANUAL_DEPLOY`.
우회 자체를 의도적인 행위로 만드는 것이 목적이다.

차단 메시지는 **왜 막는지와 대신 무엇을 할지**를 함께 준다. 막기만 하고 대안이 없으면
에이전트가 같은 시도를 반복하거나 더 나쁜 우회를 찾는다.

> 이 게이트들의 고장 방식도 "조용한 통과" 다(정규식 하나가 어긋나면 계속 exit 0 을 낸다).
> [`preToolGuards.test.ts`](../src/__tests__/config/preToolGuards.test.ts) 가 판정을 고정한다.
> 특히 두 가지 오탐을 막는다 — 브랜치 이름 안의 `master`(`chore/master-cleanup-docs`)와,
> **히어독·문자열 안의 위험 명령 텍스트**(문서에 "`firebase deploy`" 라고 쓰는 것).
> 후자는 이 훅을 만들면서 실제로 겪었다: 정규식을 명령 전체에 걸었더니 문서 작성이 막혔고,
> 조각의 맨 앞만 보도록 고쳤다.

### 2.3 재시도 규칙

| 규칙 | 내용 |
|------|------|
| **최대 재시도** | 각 Step 실패 시 **2회까지** 자동 수정 후 재검증 |
| **포기 조건** | 2회 재시도 후에도 실패하면 사용자에게 보고하고 중단 |

### 2.4 실패 시 자동 수정 흐름

```
실패 발생
   │
   ├─ lint 실패 → ESLint 에러 메시지 분석 → 해당 코드 수정 → 재실행
   │
   ├─ tsc 실패 → 타입 에러 메시지 분석 → 타입 수정/추가 → 재실행
   │
   ├─ build 실패 → 빌드 에러 분석 → import/export 수정 → 재실행
   │
   └─ test 실패 → 테스트 실패 원인 분석
        ├─ 코드 버그 → 코드 수정 (테스트가 맞다고 가정)
        └─ 테스트 업데이트 필요
             ├─ import 경로, 모듈명 등 사소한 변경 → 자동 수정
             └─ 기존 assertion 변경 (기대값, 검증 로직) → ⚠️ 사용자 확인 필수
                  "기존 테스트의 assertion을 변경해야 합니다.
                   변경 사유: {원인 요약}. 진행할까요?"
```

### 2.5 예외 상황

- **문서만 수정** (`.md`, 주석 변경): 검증 생략
- **에이전트 설정만 수정** (`.agent/` 내부): 빌드·테스트는 생략하되 **`npm run check:agent-docs` 는 실행한다**.
  이 검사가 문서↔디스크 정합성(죽은 링크·규칙 번호 드리프트·스킬 표 누락)을 잡는다 — 생략하면 프리커밋에서 막힌다.
- **사용자가 "검증 생략"을 명시적으로 요청**: 생략 가능

---

## §3. 프리커밋 훅 (Pre-commit Hook)

Git 커밋 시 `Husky`가 **type-check → check:agent-docs(에이전트 문서 동기화 검사) → lint-staged(ESLint --fix + `vitest related`)**를 자동 실행한다.
푸시 시에는 `pre-push` 훅이 **master 직접 푸시 차단 → `check:shared-drift` → type-check + build + `npm run audit` + `check:circular` + `check:dead-code`**,
커밋 메시지는 `commit-msg` 훅(commitlint)이 검증한다.
상세 설정은 [pre-commit](rules/pre-commit.md) 참고, 설치/재설치는 `/pre-commit` 워크플로우 참고.

---

## §4. 작업별 체크리스트

### 새 기능 추가 시

- [ ] 기존 훅/컴포넌트와 역할 겹침 확인 → [coding-conventions §1](rules/coding-conventions.md)
- [ ] 적합한 스킬(SKILL.md) 먼저 읽기
- [ ] 파일 위치 결정 (역할별 → `components/{role}/`, 공용 → `common/`)
- [ ] 다크 모드 `dark:` 변형 페어링 → D8
- [ ] 모바일 뷰 우선 확인 → [pwa-mobile-first](rules/pwa-mobile-first.md)
- [ ] Firestore 쿼리에 조직 격리 필드(`orgId`/`organizationId`, 컬렉션별) 포함 → D10
- [ ] 타입 정의 (types/ 디렉토리)
- [ ] 자동 교정 루프 실행 → §2

### UI 수정 시

- [ ] 커스텀 색상 토큰 사용 → D7
- [ ] 공통 CSS 클래스 우선 사용 (`glass-card`, `btn-*`, `badge-*`)
- [ ] 다크 모드 확인 → D8, [dark-mode-audit 스킬](skills/dark-mode-audit/SKILL.md)
- [ ] 터치 타겟 최소 48px → D16
- [ ] 자동 교정 루프 실행 → §2

### Cloud Functions 추가/수정 시

- [ ] [add-cloud-function 스킬](skills/add-cloud-function/SKILL.md) 읽기
- [ ] 리전: `asia-northeast3` (서울)
- [ ] 타임존: `Asia/Seoul`
- [ ] `index.ts`에 등록만 (로직 금지) → D13
- [ ] 동시성 중요 로직은 트랜잭션 필수 → [cloud-functions §3.4](rules/cloud-functions.md)
- [ ] 트리거 무한 루프 방지 → D14
- [ ] 자동 교정 루프 실행 → §2

### 배포 시

- [ ] 이번 배포에 포함된 업데이트 소식(`src/lib/releaseNotes.ts`)·FAQ(`src/lib/faqData.ts`) 변경사항 반영
- [ ] `장애인활동지원앱_구현계획서.md` 체크리스트·히스토리 최신 상태로 갱신
- [ ] Git 스테이징 → 커밋 → 푸시 (원격 백업)
- [ ] Node.js 24 확인: `fnm use 24 && node --version`
- [ ] 자동 교정 루프 전체 통과 → §2
- [ ] PR → master 머지 → GitHub Actions 감시 (CI → Deploy 두 런). **master 푸시가 곧 프로덕션 배포**다 → [deploy-guard §2](rules/deploy-guard.md)

---

## §5. 판단 가이드

에이전트가 애매한 상황에서 참고하는 의사결정 기준.

### 5.1 새 라이브러리를 추가해야 할까?

```
기존 라이브러리로 가능한가?
   ├─ 예 → 기존 것 사용 (D15)
   └─ 아니오 → 번들 크기 영향은?
        ├─ 작음 (< 10KB gzip) → 추가 가능
        └─ 큼 (> 10KB gzip) → 사용자에게 확인 요청
```

### 5.2 파일을 어디에 만들어야 할까?

```
어떤 역할이 사용하는가?
   ├─ 1개 역할만 → components/{role}/
   ├─ 2개 이상 역할 → components/common/
   └─ 데이터 접근 → lib/firestore/{domain}.ts
       비즈니스 로직 → hooks/use{Feature}.ts
       외부 API → lib/{service}.ts
```

### 5.3 테스트를 작성해야 할까?

```
변경 유형은?
   ├─ 새 훅/유틸 함수 → 반드시 단위 테스트 작성
   ├─ 기존 로직 수정 → 기존 테스트 업데이트 + 엣지 케이스 추가
   ├─ UI 컴포넌트 추가 → 선택적 (복잡한 상호작용이 있으면 작성)
   └─ 설정/문서 변경 → 테스트 불필요
```

### 5.4 에이전트가 스스로 결정 vs 사용자에게 물어야 할 때

| 스스로 결정 가능 | 사용자에게 확인 필요 |
|-----------------|---------------------|
| 파일 위치 (§5.2 기준) | 새 라이브러리 추가 (큰 사이즈) |
| 변수/함수 이름 (네이밍 컨벤션 기준) | DB 스키마 변경 (필드 추가/삭제) |
| 다크 모드 색상 페어링 | 보안 규칙 변경 |
| 에러 메시지 문구 | 기존 API 인터페이스 변경 |
| 테스트 코드 작성 | 사용자 권한 체계 변경 |
| 새 테스트 추가 | 기존 테스트 assertion 변경 (§2.4) |

### 5.5 판단 근거 기록

에이전트가 **예외적인 판단**을 내린 경우, 작업 완료 보고 시 근거를 1줄로 남긴다.

| 상황 | 기록 여부 | 예시 |
|------|:---------:|------|
| §1.3 충돌 해소 적용 | ✅ 필수 | `[충돌 해소: D10 > D15, 보안 우선]` |
| §5.4 경계선 판단 | ✅ 필수 | `[판단: 번들 8KB이므로 자동 추가]` |
| §5.4 "스스로 결정 가능" 범위 내 | ❌ 불필요 | — |
| 가이드에 명시된 대로 행동 | ❌ 불필요 | — |
