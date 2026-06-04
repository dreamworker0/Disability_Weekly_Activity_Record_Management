---
description: 월별 활동 보고서(MonthlyActivity) 관련 컴포넌트·훅·계산 로직 작성 가이드. 월별 보고서, 시비/자부담 계산, 인쇄 뷰를 수정할 때 반드시 참고한다.
---

# 📋 월별 활동 보고서 컨벤션

## 1. 도메인 구조

```
components/admin/MonthlyActivity/
├── MonthlyActivityReport.tsx       ← 진입 컴포넌트 (월 선택, 수급자 목록)
├── MonthlyActivityPrintView.tsx    ← 인쇄 전용 뷰 (PDF 출력 대상)

hooks/monthlyActivityReport/
├── useMonthlyActivityReport.ts     ← 진입점 훅 (facade)
├── useMonthlyDataFetch.ts          ← Firestore 데이터 페치
├── useMonthlyCalculations.ts       ← 시비/자부담 시간 계산 핵심 로직
├── useMonthlyDownloads.ts          ← PDF·Excel 다운로드
└── utils.ts                        ← 순수 계산 유틸

lib/firestore/
├── beneficiaryMonthlyActivities.ts ← 수급자 월별 활동 집계 CRUD
├── cityHoursSettings.ts            ← 시비 시간 설정 (서브컬렉션)
└── activityRecords.ts              ← 주간 활동 기록 (원본 데이터)
```

---

## 2. 월 선택 및 기본값 규칙

```typescript
// ✅ 기본 월은 이전 달 (보고서는 지난 달 기준)
const getDefaultMonth = () => {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
};
// monthKey 형식: 'YYYY-MM' (예: '2026-05')
```

---

## 3. 시비(시비보조) 계산 규칙

| 용어 | 설명 |
|------|------|
| 시비(시비보조) | 지자체(시)가 지원하는 추가 활동 시간 |
| 자부담 | 수급자가 직접 부담하는 시간 |
| 총 활동 시간 | 시비 시간 + 자부담 시간 |

```typescript
// cityHoursSettings는 organizations의 서브컬렉션
// 경로: organizations/{orgId}/cityHoursSettings/{YYYY-MM}
const cityHours = await getCityHoursSettings(orgId, selectedMonth);
const cityHoursValue = cityHours?.hours ?? 0;

// 수급자별 시비 적용 여부 — 하위 호환성 필수
const hasCitySupport = beneficiary.monthlyCitySupport?.[monthKey] ?? false;
```

> ⚠️ 시비 계산 로직은 **반드시 `useMonthlyCalculations.ts`에 집중**한다. 컴포넌트에서 직접 계산하지 않는다.

---

## 4. 인쇄 뷰 규칙

```tsx
// 인쇄 뷰는 화면에 숨기고 인쇄 시만 표시
<div className="hidden print:block">
    {/* 인쇄 전용 콘텐츠 */}
</div>
```

- 용지: A4 세로 (`@page { size: A4 portrait; }`)
- 폰트: `'Noto Sans KR'` (한글 인쇄 최적화)
- 테이블 헤더: `thead { display: table-header-group; }` (페이지마다 반복)
- 요일 표시: `['일','월','화','수','목','금','토']` (한글)
- 인쇄 뷰는 화면 표시용 컴포넌트와 **반드시 분리**한다.

---

## 5. Firestore 쿼리 패턴

```typescript
// 선택 달의 첫날~마지막날 범위 (문자열 'YYYY-MM-DD' 기반)
const startDate = `${monthKey}-01`;   // '2026-05-01'
const endDate   = `${monthKey}-31`;   // '2026-05-31' (31일로 고정 — 없는 날짜는 무시됨)

const q = query(
    collection(db, 'activityRecords'),
    where('orgId', '==', orgId),           // ⚠️ 필드명: orgId (organizationId 아님)
    where('date', '>=', startDate),
    where('date', '<=', endDate),
    orderBy('date', 'asc')
);
```

> `orgId` + `date` 복합 인덱스가 `firestore.indexes.json`에 반드시 있어야 한다.
> Timestamp 기반 쿼리(`Timestamp.fromDate(...)`)는 이 프로젝트에서 **사용하지 않는다.**


---

## 6. 에이전트 지침

1. `cityHoursSettings`는 서브컬렉션이므로 쓰기 권한은 `isOrgAdmin(orgId)` 이상만 허용한다.
2. 시비 적용 여부(`hasCitySupport`) 필드는 `Beneficiary` 타입에 선택적(`?`)으로 정의한다.
3. PDF 내보내기는 `window.print()` 활용, Excel은 `lib/excelExport.ts`의 함수를 사용한다.
4. 월별 데이터 로드 시 `organizationId` + `date` 복합 인덱스 존재 여부를 확인한다.
