---
name: write-test
description: 프론트엔드 단위 테스트(Vitest)·Cloud Functions 테스트(Jest)·E2E 테스트(Playwright) 작성 컨벤션과 Mocking 가이드
---

# 테스트 작성 가이드

## 테스트 구조

> ⚠️ **프론트엔드는 Vitest(`vi.*`), Cloud Functions는 Jest(`jest.*`)** — 테스트 러너가 다르다. functions 쪽에 `vi.mock`을 쓰면 실행조차 되지 않는다.

```
src/__tests__/            ← 프론트엔드 단위 테스트 (Vitest + jsdom)
├── setup.ts              ← @testing-library/jest-dom import
├── testing-env.d.ts      ← jest-dom·jest-axe 매처 타입 (런타임 영향 없음)
├── jest-axe.d.ts         ← jest-axe `axe()` 선언 (패키지가 타입을 싣지 않는다)
├── hooks/                ← 커스텀 훅 테스트
├── lib/                  ← 유틸/라이브러리 테스트
├── schemas/              ← Zod 스키마/폴백 테스트
└── components/           ← 컴포넌트 렌더링 테스트

functions/src/__tests__/  ← Cloud Functions 테스트 (Jest + ts-jest — functions/package.json의 "jest" 설정)
├── emulator.setup.ts     ← Firebase Emulator 초기화
├── *.test.ts             ← 순수 단위 테스트
└── *.emulator.test.ts    ← Emulator 연동 테스트

e2e/                      ← E2E 테스트 (Playwright)
├── *.spec.ts             ← mock 인증/비로그인 시나리오
└── emulator/*.spec.ts    ← Firebase 에뮬레이터 실인증 시나리오
```

현재 파일 개수·목록은 문서를 믿지 말고 직접 조회한다: `ls src/__tests__/hooks src/__tests__/lib e2e e2e/emulator functions/src/__tests__`

> **테스트도 `npm run type-check` 대상이다** (2026-10 편입 — 그 전엔 `tsconfig.json` 이 `src/__tests__` 를 빼고 있어
> 184건의 타입 에러가 쌓여 있었다). 픽스처는 실제 타입(`ClassMatching`·`Beneficiary` 등)의 필수 필드를 채우고,
> mock 은 호출 인자를 검사할 거면 `vi.fn((..._args: unknown[]) => …)` 처럼 인자를 받도록 선언한다
> (`vi.fn(async () => …)` 는 `mock.calls[0][1]` 이 타입상 존재하지 않는다).

## 1. 단위 테스트 (Vitest)

### 파일 위치 규칙

| 대상 | 위치 | 파일명 |
|------|------|--------|
| 커스텀 훅 | `src/__tests__/hooks/` | `useXxx.test.ts` |
| lib 유틸 | `src/__tests__/lib/` | `모듈명.test.ts` |
| 컴포넌트 | `src/__tests__/components/` | `ComponentName.test.tsx` |
| Cloud Function | `functions/src/__tests__/` | `함수명.test.ts` |

> ⚠️ 소스 파일 옆에 `.test.ts`를 두지 않는다. `__tests__/` 디렉터리에 통합 관리.

### Hook 테스트 패턴

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// External dependency mock — import보다 위에 선언
const mockShowToast = vi.fn();
vi.mock('../../hooks/useToast', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));

// Hook import는 vi.mock 뒤에
import useMyHook from '../../hooks/useMyHook';

describe('useMyHook', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('정상 케이스를 설명한다', async () => {
        const { result } = renderHook(() => useMyHook());

        await act(async () => {
            await result.current.doSomething();
        });

        expect(result.current.state).toBe('expected');
    });
});
```

### Firestore Mock 패턴

Firebase 모듈은 항상 mock 처리한다:

```ts
vi.mock('../../lib/firebase', () => ({
    db: {},
    auth: { currentUser: { uid: 'test-uid' } },
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn(),
    doc: vi.fn(),
    getDocs: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    Timestamp: {
        now: () => ({ toDate: () => new Date() }),
        fromDate: (d: Date) => ({ toDate: () => d }),
    },
}));
```

### 예외 데이터(Malformed Data) 모킹 패턴

Firestore에서 `unstringifiable` 객체나 손상된 데이터가 반환되었을 때, Zod Fallback 및 에러 핸들링이 올바르게 동작하는지 검증하기 위한 모킹 패턴입니다.

```ts
import { getDocs } from 'firebase/firestore';

it('손상된 데이터를 받으면 fallback 처리를 한다', async () => {
    // 순환 참조나 파싱 불가능한 데이터를 강제로 모킹
    const malformedData = {
        id: 'bad-id',
        name: 'test',
        invalidField: BigInt(9007199254740991) // JSON.stringify에서 에러를 유발하는 값 (unstringifiable)
    };

    (getDocs as vi.Mock).mockResolvedValueOnce({
        docs: [
            { id: '1', data: () => ({ name: '정상 데이터' }) },
            { id: '2', data: () => malformedData }
        ]
    });

    const { result } = renderHook(() => useMyDataHook());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // 크래시 나지 않고 렌더링을 유지하며, 에러 데이터는 fallback 처리되었는지 검증
    expect(result.current.data).toHaveLength(2);
    expect(result.current.data[1].status).toBe('INACTIVE'); // Fallback 로직 검증
});
```

### ⚠️ Mock 안티패턴 (반드시 회피)

#### 함정 1: 참조 불안정 → 무한 렌더 루프

Hook의 `useEffect` 의존성에 Mock 반환값이 포함되면, **매 렌더마다 새 객체가 생성**되어 무한 루프가 발생한다.

```ts
// ❌ BAD — 호출할 때마다 새 객체 생성 → 무한 렌더
vi.mock('../../hooks/useToast', () => ({
    useToast: () => ({ showToast: vi.fn() }),  // 매번 새 vi.fn()
}));

// ✅ GOOD — 외부에서 한 번만 생성 → 안정적 참조
const mockShowToast = vi.fn();
vi.mock('../../hooks/useToast', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
```

> **증상**: 테스트가 5000ms 타임아웃으로 실패. `act()` 경고가 대량 출력.

#### 함정 2: 미mock 비동기 함수 → 타임아웃

Hook 내부의 `useEffect`가 호출하는 비동기 함수가 mock되지 않으면, Promise가 영원히 미결(pending) 상태로 남는다.

```ts
// ❌ BAD — getVehicleEndKmBefore가 mock에 없음 → Promise 미결 → 타임아웃
vi.mock('../../lib/firestore', () => ({
    getVehicles: vi.fn(),
    getLastVehicleEndKm: vi.fn(),
    // getVehicleEndKmBefore 누락!
}));

// ✅ GOOD — useEffect가 호출할 수 있는 모든 함수를 mock
vi.mock('../../lib/firestore', () => ({
    getVehicles: vi.fn(),
    getLastVehicleEndKm: vi.fn(),
    getVehicleEndKmBefore: vi.fn().mockResolvedValue(null),
}));
```

> **증상**: 특정 테스트만 타임아웃. 로직이 단순해 보이는데 왜 느린지 이해가 안 됨.

#### 함정 3: exhaustive-deps + Mock 충돌

`useAuth()`의 `user` 객체처럼 **넓은 객체**를 의존성 배열에 넣으면, 메타데이터 변경(`displayName` 등)만으로도 effect가 재실행된다.

```ts
// ❌ BAD — user 전체를 의존성에 → 불필요한 재실행
useEffect(() => {
    fetchData(user.orgId);
}, [user]);  // user.displayName 변경에도 트리거

// ✅ GOOD — 필요한 값만 추출
useEffect(() => {
    fetchData(user.orgId);
}, [user.orgId]);  // orgId가 바뀔 때만 트리거
```

> 부득이하게 넓은 객체를 써야 하면 `// eslint-disable-next-line react-hooks/exhaustive-deps` 주석을 추가하되, **stale closure 위험이 없는지 반드시 검증** 후 사용한다.

---

### 테스트 이름 작성 규칙

- 한글로 작성 (`it('성공 시 결과를 반환한다')`)
- "~한다" 형식으로 동작을 서술
- 에러 케이스: `'XXX 에러 시 토스트를 표시한다'`

## 2. Cloud Functions 테스트 (Jest — Vitest 아님)

functions는 **Jest + ts-jest**로 돌아간다 (`functions/package.json`의 `test` 스크립트와 `jest` 설정 블록). `vi.mock`/`vi.fn`이 아니라 **`jest.mock`/`jest.fn`** 을 쓴다. Jest는 전역 주입이라 `describe`/`it`/`jest`를 import하지 않는다.

### 순수 단위 테스트 (`*.test.ts`)

Firebase Admin을 mock하여 네트워크 없이 실행. 실제 예시는 `functions/src/__tests__/rateLimit.test.ts`:

```ts
// mock 함수는 밖에서 만들어 두고 (테스트에서 mockGet.mockResolvedValue(...)로 제어)
const mockGet = jest.fn();

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: () => ({
            where: () => ({ limit: () => ({ get: mockGet }) }),
        }),
    }),
    FieldValue: {
        increment: (n: number) => ({ _increment: n }),
        serverTimestamp: () => ({ _serverTimestamp: true }),
    },
}));

describe('rateLimit', () => {
    beforeEach(() => { jest.clearAllMocks(); });
    afterEach(() => { jest.restoreAllMocks(); });
    // ...
});
```

`global.fetch`를 갈아끼우는 외부 API 테스트 패턴은 `functions/src/__tests__/fetchWithRetry.test.ts` 참고 (원본 fetch를 `afterEach`에서 복원).

### Emulator 연동 테스트 (`*.emulator.test.ts`)

실제 Emulator에 데이터를 넣고 검증 (`functions/src/__tests__/emulator.setup.ts` 사용). 일반 `npm test`에서는 제외되고 `npm run test:emulator`(--runInBand)로 따로 돈다.

> 🚨 **에뮬레이터 테스트는 `npm test`·pre-commit 에서 돌지 않는다.**
> `functions/package.json` 의 `testPathIgnorePatterns: ["/node_modules/", "emulator"]` 가 제외한다.
> CI 는 2026-11 부터 별도 단계(`Functions emulator tests`)에서 돌린다 — 이 PC 셀프호스티드
> 러너와 로컬 에뮬레이터의 포트 충돌을 피하려고 전용 포트 대역(`scripts/ci-emulator-config.mjs`)을
> 쓴다. 로컬: `npx firebase-tools emulators:exec --only firestore,auth --project
> demo-functions-emulator "npm --prefix functions run test:emulator"`.
>
> 그 전에는 CI 에서 **한 번도** 돌지 않았고, 그 고장은 조용했다 — 파일은 있고 이름은 그럴듯해
> "테스트가 있다" 고 믿게 되는데 관문은 없었다. 실제로 `reactivateUser`(접근 권한을 **되살리는**
> 함수)가 유일한 검증이 에뮬레이터 테스트인 상태였고, CI 에 연결하자 `assertCallerActive` 추가
> 이후 깨져 있던 `disableUser`·`reactivateUser` 테스트가 드러났다. `joinOrganization.emulator.test.ts` 는 한술 더 떠 실제 핸들러가
> 아니라 **로직을 복제한 미러**라, 통과해도 배포되는 코드가 맞다는 근거가 못 된다(R14).
>
> **그래서 경계 판정(권한·기관 격리·금액·파기)은 반드시 CI 에서 도는 테스트에 둔다.**
> `firebase-functions-test` 로 실제 핸들러를 감싸고 Firestore·Auth 를 목킹하면 된다 —
> 예: `disableUserPrivilegeGuard.test.ts` · `reactivateUserGuard.test.ts` ·
> `joinOrganizationRoleElection.test.ts` · `joinOrganizationInviteCode.test.ts` ·
> `createOrderBillingGate.test.ts`.
>
> 이 원칙은 산문이 아니라 **테스트가 강제**한다:
> [`ciSkippedTestCoverage.test.ts`](../../../functions/src/__tests__/ciSkippedTestCoverage.test.ts)
> 가 모든 `*.emulator.test.ts` 를 훑어 **CI 에서 도는 대응 테스트가 표에 적혀 있는지**
> 확인한다. 새 에뮬레이터 테스트를 추가하면 그 표를 함께 채워야 통과한다.
>
> ⚠️ 그 게이트 파일 이름에 `emulator` 를 넣지 말 것 — 제외 패턴이 경로 전체에 걸려
> 게이트 자신이 CI 에서 빠진다(만들면서 실제로 겪었다).

에뮬레이터 테스트는 실제 Auth/Firestore 왕복까지 보는 **더 깊은** 검증이므로 지우지 않는다.
로컬에서 `npm run test:emulator` 로 계속 돌린다.

### 실행

```bash
cd functions && npm test                 # 순수 단위 테스트 (emulator 제외)
cd functions && npm run test:emulator    # Emulator 연동 테스트
cd functions && npx jest rateLimit.test.ts   # 단일 파일 (경로 패턴 매칭)
```

## 3. E2E 테스트 (Playwright)

### 파일 위치

`e2e/` 디렉터리에 `기능명.spec.ts`로 생성.

### 작성 원칙

1. **Happy Path 우선**: 핵심 사용자 흐름을 먼저 확보
2. **인증이 필요한 플로우**: `e2e/emulator/`에 작성 (Firebase Auth/Firestore 에뮬레이터 + 시드 계정, `signInAs(page, 'admin'|'employee')` 헬퍼). 실행은 `npm run test:e2e:emulator`. 상세는 `e2e/emulator/README.md`
3. **비로그인 화면·UI 검증**: 기존 `e2e/*.spec.ts` (mock 인증, `npm run test:e2e`)
4. **DOM 안정성**: `page.waitForSelector` 대신 `expect(locator).toBeVisible()` 사용
5. **불안정 테스트**: 네트워크 의존 테스트는 `test.fixme()`로 마킹

```ts
import { test, expect } from '@playwright/test';

test('랜딩 페이지가 정상 로드된다', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page).toHaveTitle(/장애인활동지원/);
});
```

### E2E 실패를 진단하는 순서 — 아티팩트를 **먼저** 읽는다

인증 E2E(`test:e2e:emulator`)는 **master push 에서만** 돈다(`ci.yml`). 즉 PR 로 재현할 수
없고, 실패는 머지 뒤에야 보인다. 그래서 진단은 추측이 아니라 **업로드된 아티팩트**에서 시작한다.

1. `gh run view <run-id> --log-failed` 로 실패 스텝을 본다
   (클라우드 세션은 GitHub MCP `get_job_logs` + `failed_only`).
2. **`playwright-failure-<run-id>` 아티팩트를 받아 스크린샷과 error-context.md 를 먼저 본다.**
   `ci.yml` 이 실패 시에만 업로드한다. 2026-08-01 달력 팝오버 실패 때 이게 없어서
   화면 대신 추측으로 진단하느라 시간을 버렸고, 그래서 업로드 스텝이 생겼다.
3. 그 다음에야 코드를 본다.

**플레이크와 진짜 실패를 가르는 기준**:

| 신호 | 판정 |
|---|---|
| 같은 커밋 재실행에서 통과 | 플레이크 의심 — 단, **원인을 찾기 전에는 재실행으로 덮지 않는다** |
| 타임아웃만 나고 스크린샷에 화면이 정상 | 대기 조건 문제 → `expect(locator).toBeVisible()` 로 교체 |
| 스크린샷에 빈 화면·에러 바운더리 | 진짜 실패 |
| 에뮬레이터 시드 데이터 의존 | **공유 시드 격리 문제** — 다른 spec 이 같은 문서를 건드리는지 확인 |
| CI 에서만 실패하고 로컬은 통과 | 러너가 4 vCPU 라 느리다. 고정 `waitForTimeout` 이 있으면 그것부터 제거 |

> 재실행으로 초록을 만들고 넘어가면 **그 플레이크는 다음에 더 나쁜 시점에 돌아온다**.
> 원인을 못 찾겠으면 `test.fixme()` 로 명시적으로 꺼 두고 이유를 주석에 남긴다 —
> 조용히 불안정한 테스트보다 낫다.

## 4. 언제 테스트를 작성하는가

> [agents.md §5.3 판단 가이드](../../agents.md) 참고

| 상황 | 테스트 여부 |
|------|-----------|
| 비즈니스 로직이 있는 Hook | ✅ 필수 |
| 유틸/헬퍼 함수 | ✅ 필수 |
| Cloud Function (onCall, trigger) | ✅ 필수 |
| 순수 UI 컴포넌트 (표시만) | ❌ 불필요 |
| 라우팅/레이아웃 변경 | ❌ 불필요 |

## 5. 실행 명령어

```bash
npm run test                     # 프론트엔드 단위 테스트 (Vitest)
npx vitest run path/to/x.test.ts # 프론트엔드 단일 파일
npm run test:e2e                 # E2E (mock 인증)
npm run test:e2e:emulator        # E2E (Firebase 에뮬레이터 실인증)
cd functions && npm test         # Cloud Functions (Jest)
```

> 전체 테스트 스위트 실행은 `/test` 워크플로우를 사용한다.
