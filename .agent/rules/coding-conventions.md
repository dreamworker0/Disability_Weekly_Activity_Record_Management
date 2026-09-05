---
description: 장애인 주간 활동 지원 관리 앱 코딩 컨벤션 및 에이전트 행동 규칙. 코드를 작성하거나 수정할 때 반드시 따른다.
---

# 🤖 코딩 컨벤션 & 에이전트 규칙

이 문서는 에이전트가 **장애인 주간 활동 지원 관리 앱**의 코드를 작성할 때 따라야 할 규칙이다.

---

## 1. 프로젝트 구조

```
src/
├── components/
│   ├── auth/           ← 인증 관련 (LoginPage, InviteCodePage 등)
│   ├── superAdmin/     ← 슈퍼관리자 전용 화면
│   ├── admin/          ← 기관관리자 전용 화면 (복잡한 기능은 하위 폴더: ActivityRecord/, MonthlyActivity/, Beneficiary/, Settings/ 등)
│   ├── employee/       ← 직원(활동지원사) 전용 화면
│   └── common/         ← 역할 공용 컴포넌트
├── hooks/              ← React 커스텀 훅 (개별 파일 + 도메인 폴더)
│   ├── activityRecord/ auth/ monthlyActivityReport/ programManager/ serviceDashboard/ ← 복잡한 기능의 서브훅 폴더
│   └── firestore/      ← useActivityRecords, useBeneficiaries (실시간 구독 전용)
├── lib/                ← 유틸리티 & 서비스
│   ├── firebase.ts     ← Firebase 초기화 (app, auth, db, storage)
│   ├── firestore/      ← Firestore CRUD 함수 (도메인별 분리, index.ts에서 통합 re-export)
│   ├── excel/          ← Excel 가져오기/내보내기 (도메인별 분리)
│   └── constants.ts, dateUtils.ts, sentry.ts 등 개별 유틸 파일
├── store/              ← Zustand 전역 UI 상태 (useThemeStore, useToastStore, useConfirmStore, useFontSizeStore)
├── schemas/, types/    ← Zod 스키마·타입 정의
├── index.css           ← TailwindCSS + 커스텀 스타일
├── App.tsx             ← 역할별 라우팅
└── main.tsx            ← React 엔트리 (분할 엔트리: lightEntry.tsx, appEntry.tsx)
```

### 파일·훅 목록은 문서가 아니라 디스크에서 확인한다

> 📌 **목록은 코드보다 빨리 늙는다.** 도메인 파일/훅의 전체 목록을 이 문서에 박제하지 않는다. 실제 목록은 직접 조회할 것:
> - Firestore 도메인 파일 → `ls src/lib/firestore/`
> - 커스텀 훅 → `ls src/hooks/`
> - Zustand 스토어 → `ls src/store/`

**구조 규칙**만 지키면 된다:
- `lib/firestore/`는 도메인별 파일(`activityRecords.ts`, `beneficiaries.ts` 등)로 분리하고, `lib/firestore/index.ts`에서 통합 re-export한다. 컴포넌트는 `'../../lib/firestore'`에서 import한다.
- 훅이 복잡해지면 도메인 폴더(`hooks/도메인명/`)를 만들어 서브훅으로 분리한다. 현재 도메인 폴더: `activityRecord/`, `auth/`, `firestore/`, `monthlyActivityReport/`, `programManager/`, `serviceDashboard/`.
- 새 기능 추가 시 **기존 훅과 역할이 겹치지 않는지** 먼저 확인한다.

### 파일 위치 결정 기준
- **역할 전용 화면** → `components/{role}/`에 생성
- **2개 이상 역할에서 사용** → `components/common/`
- **데이터 접근 함수** → `lib/firestore/해당도메인.ts`에 추가
- **새 커스텀 훅** → `hooks/`에 생성
- **외부 API 연동** → `lib/`에 별도 파일

---

## 2. 컴포넌트 작성 규칙

### 2.1 함수 컴포넌트 + named export
```jsx
// ✅ 권장
export default function ComponentName() { ... }

// ❌ 비권장
const ComponentName = () => { ... };
export default ComponentName;
```

### 2.2 파일 내 구조 순서
```jsx
// 1. import
import { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { getData } from '../../lib/firestore';

// 2. 상수 (파일 최상단, 컴포넌트 밖)
const CONSTANTS = [...];

// 3. 헬퍼 함수 (컴포넌트 밖)
const helperFunction = (param) => { ... };

// 4. 메인 컴포넌트
export default function MainComponent() {
    // 4a. hooks (useAuth, useNavigate, useState, useEffect 순)
    // 4b. 파생 상태 (useMemo, computed values)
    // 4c. 이벤트 핸들러 (handle~, on~)
    // 4d. 로딩 상태 early return
    // 4e. JSX return
}

// 5. 보조 컴포넌트 (같은 파일 내)
function SubComponent({ props }) { ... }
```

### 2.3 상태 관리
- **전역 상태**: `useAuth` 컨텍스트 (인증 + 사용자 정보)
- **로컬 상태**: `useState` (컴포넌트별 UI 상태)
- **서버 데이터**: `useEffect` + `useState`로 직접 fetch
- **실시간 구독**: `onSnapshot` 사용 시 반드시 cleanup 반환
```jsx
useEffect(() => {
    const unsubscribe = onSnapshot(query, (snap) => { ... });
    return () => unsubscribe();
}, [dependencies]);
```

---

## 3. Firestore 사용 패턴

### 3.1 CRUD 함수는 `lib/firestore/` 도메인별 파일에 집중
```ts
// ✅ 도메인 파일에서 export (e.g. firestore/activityRecords.ts)
export async function getActivityRecordsByMonth(orgId: string, yearMonth: string) { ... }
export async function addActivityRecord(...) { ... }

// ✅ index.ts에서 re-export
export { getActivityRecordsByMonth, addActivityRecord } from './activityRecords';

// ✅ 컴포넌트에서 import
import { getActivityRecordsByMonth, addActivityRecord } from '../../lib/firestore';

// ❌ 컴포넌트에서 직접 Firestore 호출 (지양)
// (단, 간단한 getDoc 1회 호출은 컴포넌트에서 허용)
```

### 3.2 데이터 비정규화
- `activityRecords`에는 `beneficiaryName` 저장 (수급자 문서와의 클라이언트 JOIN 방지 — `src/schemas/activityRecord.ts`)
- `voucherPayments`에는 `beneficiaryName`, `staffName` 저장 (`src/types/voucherPayment.ts`)
- 비정규화된 필드는 원본 변경 시 함께 업데이트

### 3.3 조직 격리
- **모든 쿼리**에 조직 격리 필드 조건을 포함한다.
- 함수 첫 파라미터로 `orgId`(조직 ID 값)를 전달한다.

> ⚠️ **필드명은 컬렉션마다 다르다.** 쿼리를 짜기 전 아래 대조표로 실제 필드명을 확인할 것 (값 자체는 동일한 조직 ID). 새 컬렉션은 가급적 `orgId`로 통일한다.

| 격리 필드 = `orgId` | 격리 필드 = `organizationId` |
|---|---|
| `activityRecords`, `activityPlans`, `beneficiaries`, `programs`, `groups`, `voucherPayments`, `beneficiaryMonthlyActivities` | `organizations`, `users`, `classMatchings` |

```ts
// ✅ activityRecords — 'orgId'
where('orgId', '==', orgId)
// ✅ users — 'organizationId'
where('organizationId', '==', orgId)
```

### 3.4 에러 처리
```jsx
import { useToast } from '../../hooks/useToast';
const { showToast } = useToast();

try {
    await someFirestoreOp();
} catch (err) {
    console.error('한글 설명:', err);
    showToast('사용자 친화적 에러 메시지', 'error');
}
```
> ⚠️ 브라우저 기본 `alert()` 대신 반드시 `useToast` 훅을 사용한다.

---

## 4. 네이밍 컨벤션

| 대상 | 규칙 | 예시 |
|------|------|------|
| 컴포넌트 파일 | PascalCase | `TodayDashboard.tsx` |
| 유틸 파일 | camelCase | `firestore.ts`, `holidayApi.ts` |
| 컴포넌트 함수 | PascalCase | `function TodayDashboard()` |
| 이벤트 핸들러 | `handle` + 동사 | `handleSaveRecord`, `handleSubmit` |
| 상태 변수 | camelCase | `loading`, `activityRecords` |
| 상태 setter | `set` + 변수명 | `setLoading`, `setActivityRecords` |
| 상수 | UPPER_SNAKE_CASE | `TIME_SLOTS`, `PROGRAM_MAIN_CATEGORIES` |
| Firestore 함수 | 동사 + 명사 | `getBeneficiaries`, `createActivityRecord` |
| CSS 클래스 (커스텀) | kebab-case | `glass-card`, `btn-primary`, `safe-bottom` |
| 한글 주석 | 용도 설명 | `// 활동 기록 저장 (수급자 기준)` |

---

## 5. 공통 패턴

### 5.1 페이지 구조
```jsx
return (
    <div className="max-w-4xl mx-auto animate-fade-in"> {/* 또는 max-w-lg */}
        {/* 헤더 영역 */}
        <div className="flex items-center justify-between mb-6">
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100">페이지 제목</h1>
            <button className="btn-primary btn-sm">액션 버튼</button>
        </div>

        {/* 콘텐츠 */}
        <div className="glass-card p-5">
            ...
        </div>
    </div>
);
```

### 5.2 로딩 상태
```jsx
if (loading) {
    return (
        <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 spinner" />
        </div>
    );
}
```

### 5.3 빈 상태
```jsx
<div className="glass-card p-8 text-center">
    <div className="text-4xl mb-3">📋</div>
    <p className="text-surface-500 dark:text-surface-400 mb-2">데이터가 없습니다</p>
    <button className="btn-sm btn-primary">생성하기</button>
</div>
```

### 5.4 확인 다이얼로그 (useConfirm 훅)
```tsx
import { useConfirm } from '../../hooks/useConfirm';

const { confirm } = useConfirm();

// 확인/취소
const ok = await confirm({
    message: '정말 삭제하시겠습니까?',
    title: '삭제 확인',              // 선택
    confirmText: '삭제',             // 선택 (기본: '확인')
    confirmColor: 'danger',          // 'primary' | 'danger' | 'warning'
});
if (!ok) return;

// ... 삭제 로직 실행
```
> ⛔ **`window.confirm()`, `window.alert()`, `window.prompt()` 절대 사용 금지**
> - ESLint `no-restricted-globals` 규칙으로 자동 감지됨
> - 확인/취소 → `useConfirm().confirm()` 훅 사용
> - 알림 → `useToast().showToast()` 사용
> - 텍스트 입력 → 별도 모달 또는 폼 UI 구성

### 5.5 알림/토스트

토스트를 실제로 렌더하는 것은 **`useToastStore` + `ToastProviderWrapper` 한 쌍뿐**이다. 진입점이 두 개 있고 **둘 다 같은 스토어로 들어간다** (CLAUDE.md·AGENTS_SHARED §5와 동일한 규칙):

- **React 컴포넌트/훅**: `useToast()` 를 쓴다 (신규 코드 권장).
- **React 트리 밖·모듈 스코프**(훅 호출 불가): `lib/notify.ts` 의 `toast`.

> 기존 컴포넌트·훅 다수가 `lib/notify` 를 쓰고 있다(2026-07-29 일괄 이관 시 호출부를 건드리지 않기
> 위해 import 경로만 교체했다). **동작은 동일하므로 스타일만을 이유로 바꾸지 말 것** — 회귀 위험만
> 생긴다. 단 **한 파일이 `useToast()` 와 `lib/notify` 를 동시에 쓰는 것은 정리 대상**이다
> (이미 `showToast` 를 들고 있으면 그것을 쓴다).

```tsx
// ✅ 컴포넌트/훅에서
import { useToast } from '../../hooks/useToast';
const { showToast } = useToast();
showToast('저장되었습니다', 'success');   // 'info' | 'success' | 'warning' | 'error'

// ✅ lib/ 유틸리티에서 (예: lib/sentry.ts)
import { toast } from '../lib/notify';
toast.error('저장에 실패했습니다.');

// 자동 저장처럼 반복 발생하는 알림은 key 를 주어 쌓이지 않게 교체한다
showToast('저장되었습니다.', 'success', { key: 'auto-save' });
```

> ⛔ **`react-hot-toast`는 재도입 금지**다. 이 앱은 `<Toaster />`를 마운트하지 않으므로 그 라이브러리의
> `toast.*` 호출은 **아무것도 렌더하지 않는 무음 no-op**이 된다. 2026-07-29에 32곳이 이 상태였고
> (반별 매칭 저장 알림이 전혀 안 뜨는 것으로 발견) 전부 `lib/notify`로 옮긴 뒤 의존성을 제거했다.
> 자세한 배경은 [do-not-reintroduce.md](do-not-reintroduce.md) 참조.
> ⛔ 브라우저 기본 `alert()` 대신 반드시 토스트를 사용한다.

---

## 5.6 대시보드 데이터 로딩 패턴

관리자 대시보드(`AdminDashboard`)는 **실시간 리스너(onSnapshot)가 아닌 1회성 쿼리** 방식을 사용한다.

```ts
// ✅ 현재 패턴 — 페이지 로드 + 모달 닫힘 시 수동 갱신
const loadData = async () => {
    const [members, pending, today] = await Promise.all([
        getOrganizationMembers(orgId),
        getPendingReviewRecords(orgId),
        getTodayActivities(orgId),
    ]);
    // 데이터 상태 반영 ...
};

useEffect(() => { loadData(); }, [orgId]);

const handleCloseModal = () => {
    setSelectedRecordId(null);
    loadData(); // 모달 닫힐 때 갱신
};
```

**이 패턴의 의미:**
- 직원이 일지를 등록해도 관리자 화면은 **자동으로 갱신되지 않는다.**
- 관리자가 **페이지를 새로고침**하거나 **모달을 열었다 닫아야** 수치가 최신화된다.
- 실시간성이 필요한 경우 `subscribeActivityRecordsByMonth` 등 `onSnapshot` 기반 함수를 사용하고, 반드시 `useEffect` cleanup에서 구독 해제한다.

---

## 6. 공통 상수

프로젝트 전체에서 반복되는 상수들은 `lib/constants.ts`에 통합되어 있다. 새 컴포넌트에서는 반드시 여기서 import한다.

```ts
import { TIME_SLOTS, PROGRAM_MAIN_CATEGORIES } from '../../lib/constants';
```

> ✅ 새 상수를 추가할 때도 컴포넌트 내부에 인라인으로 정의하지 말고 `lib/constants.ts`에 추가 후 import한다.

---

## 7. 기술 스택 제약사항

- **React**: 함수 컴포넌트 + Hooks만 사용 (클래스 컴포넌트 금지)
- **TypeScript**: `any` 타입 사용을 엄격히 금지한다. 타입을 구체적으로 정의하거나 `unknown`을 사용 후 타입 단언/타입 가드를 이용해 처리한다 (`@typescript-eslint/no-explicit-any` 경고 제로화 유지).
- **TailwindCSS v4** (`@tailwindcss/vite`): 설정은 CSS-first — `src/index.css`의 `@import "tailwindcss"` + `@theme` 블록(별도 tailwind.config 파일 없음). `@apply`는 계속 사용 가능. **주의**: v4 팔레트 색은 `oklch()`로 출력된다. 인쇄·PDF 출력은 DOM 캡처가 아니라 **네이티브 브라우저 인쇄**(`window.print()`, `PrintViewShell.tsx`)로 처리하므로 별도 색 변환이 필요 없다 (과거 html2canvas/html2pdf.js PDF 다운로드는 2026-06 제거·재도입 금지 — [add-print-view](../skills/add-print-view/SKILL.md) 참고).
- **라우팅**: React Router v7 (`Routes`, `Route`, `NavLink`, `useNavigate`, `useLocation` 등)
- **Firebase**: v9+ Modular SDK (`import { ... } from 'firebase/firestore'`)
- **빌드**: Vite (HMR, ESM)
- **Node.js**: v22 (Firebase Functions 호환성)

---

## 8. 코드 품질 규칙

1. **불필요한 의존성 금지**: 이미 사용 중인 라이브러리로 해결 가능하면 새 라이브러리를 추가하지 않는다
2. **한글 커밋 메시지**: 의미 있는 한글로 작성
3. **console.error**: 에러 로깅 시 한글 설명 포함 (`console.error('로드 실패:', err)`)
4. **JSX 중복 최소화**: 반복되는 UI 패턴은 함수 또는 서브 컴포넌트로 추출
5. **하드코딩 금지**: 역할명(`'admin'`, `'employee'`), 이메일(`'ehsheh@gmail.com'`) 등은 상수로 관리
6. **외부 API (Rate Limit & 캐싱)**: 공휴일 API(`lib/holidayApi.ts`) 등 외부 API를 호출할 때는 `429 Too Many Requests` 에러를 방지하고 비용을 절감하기 위해 불필요한 호출을 최소화해야 한다. `localStorage`, 인메모리 캐싱 또는 큐(Queue) 패턴을 적용하여 안정성을 확보한다.

---

## 12. 프론트 ↔ Cloud Functions 공유 코드

Firebase 배포는 `functions/` 디렉터리만 업로드한다. 그래서 **Cloud Functions 는 `src/` 를
import 할 수 없고**, 양쪽이 같아야 하는 코드는 빌드 시 복사로 옮긴다.

### 새 공유 파일을 추가할 때

목록은 [`scripts/shared-files.mjs`](../../scripts/shared-files.mjs) **한 곳**이다.
거기에 `{ source, target, why }` 한 줄을 넣으면 복사(`functions/prebuild`)와
드리프트 검사(`npm run check:shared-drift`)가 둘 다 따라온다.

`why` 를 반드시 채운다 — "왜 같아야 하는가" 가 없으면 나중에 누군가 목록에서 지워도
근거를 알 수 없다.

### 이 방식의 고장 방식 — **조용하다**

사본은 git 에 추적되므로 다음 두 가지가 아무 에러 없이 일어난다:

| 실수 | 결과 |
|---|---|
| 사본을 직접 고친다 | 다음 빌드가 원본으로 덮어써 **변경이 사라진다** |
| 원본만 고치고 functions 를 재빌드하지 않는다 | 어긋난 채 커밋되고 **서버가 낡은 코드로 돈다** |

FAQ 라면 `askAI` 가 옛 답을 내고, 청구 경계라면 프론트 미리보기와 서버 청구액이 달라진다.
둘 다 화면상 정상이라 사람이 알아채지 못한다.

**세 겹으로 막는다**: 사본 상단의 생성물 배너 · `.claude` PreToolUse 훅(에이전트 세션) ·
`check:shared-drift`(CI · pre-push — 모두에게 적용).

> ⚠️ **드리프트 검사는 functions 빌드보다 먼저 돌려야 한다.** `functions/prebuild` 가 사본을
> 다시 복사하므로, 뒤에 두면 드리프트가 치유된 뒤라 항상 통과한다. 같은 이유로 검사기는
> 복사 스크립트를 import 하지 않는다(import 만으로 복사가 실행된다 — 도입 시 실제로
> 그래서 검사가 무력했다). 그 계약은 `src/__tests__/config/sharedFileDrift.test.ts` 가 고정한다.

### 고치는 법

**정본을 고친 뒤** `cd functions && npm run build` 로 사본을 갱신해 **함께 커밋**한다.
