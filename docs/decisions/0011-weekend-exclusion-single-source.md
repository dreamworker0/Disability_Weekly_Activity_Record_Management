# ADR-0011: 주말·공휴일 제외 설정의 단일 진실 — scheduleSettings 이력

- **상태**: Accepted
- **날짜**: 2026-08-12 (사용자 제보 사후 대응)

## 맥락

"설정에서 주간(주말) 포함으로 바꿨는데 활동 기록지에는 토·일이 안 나온다"는 제보.

같은 값을 두 곳에 두고 **쓰는 곳과 읽는 곳이 어긋나 있었다**:

| | 저장 위치 | 쓰는 주체 | 읽는 주체 |
|---|---|---|---|
| 이력 | `organizations/{orgId}/scheduleSettings/{id}` (`effectiveFrom` 기반) | 설정 화면 — `ScheduleExclusionSection` | 없음(설정 화면이 자기 이력을 되읽는 것뿐) |
| 평면 필드 | `organizations/{orgId}.excludeWeekends` / `.excludeHolidays` | 없음 — 토글 UI 가 제거된 뒤 남은 레거시 | 활동기록 달력, 활동계획 달력 |

`useSettings.handleSave` 가 평면 필드를 계속 쓰기는 했지만 **읽어온 값을 그대로 되쓰는** 것이라
사용자가 바꿀 방법이 없었다. 결과적으로 달력은 항상 `?? true`(주말 제외) 로 떨어졌다.

`src/lib/utils/workingDayUtils.ts` 의 이력 인식 유틸(`isWorkingDay`·`getWorkingDaysInMonth`)은
프로덕션에서 아무도 호출하지 않고 자기 유닛테스트만 참조하는 상태였다 — 이력 경로가
"만들어졌지만 연결되지 않은" 채였다는 뜻이다.

## 결정

**이력(`scheduleSettings`)을 단일 진실로 삼고, 평면 필드는 이력이 없는 기관용 폴백으로만 남긴다.**

1. `resolveExclusionSettings(settings, yearMonth, fallback)` — 우선순위를
   *해당 월 유효 이력 → 기관 문서 평면 필드 → 기본값(둘 다 제외)* 으로 확정한다.
2. `fetchMonthlyOrgData` 에 `scheduleSettings` 블록을 추가해 달력 화면이 이력을 함께 받는다.
3. `useActivityCalendarView` 는 `excludeWeekends: boolean` 이 아니라 **해석기**
   `(yearMonth) => { excludeWeekends, excludeHolidays }` 를 받는다.
   제외 여부가 표시 월에 따라 달라지는데 그 월은 이 훅이 들고 있어서, 호출 측에서 boolean 을
   미리 계산하면 순환이 생긴다. 훅이 자기 `currentMonth` 로 확정하고 결과를 함께 돌려준다.
4. `useActivityRecordManager`·`useActivityPlanManager` 는 이력 + 폴백을 상태로 두고
   `orgSettings` 를 파생값으로 만든다(소비처가 보는 모양은 그대로).
5. 활동기록 일괄 업로드 모달의 주말·공휴일 체크박스 **기본값**도 기관 설정에서 가져온다
   (사용자가 직접 바꾼 뒤에는 덮지 않는다).

## 현재 상태

적용 완료. 달력이 월을 넘길 때 이력 적용 시작 월 경계에서 5칸↔7칸이 함께 바뀐다.
회귀 테스트: `src/__tests__/hooks/useActivityCalendarView.test.ts`,
`src/__tests__/lib/workingDayUtils.test.ts`(`resolveExclusionSettings`).

## 남은 작업 / 주의

- **평면 필드는 아직 삭제하지 않았다.** 이력이 없는 기존 기관이 여기에 의존하므로, 마이그레이션
  스크립트로 각 기관의 평면 필드를 `effectiveFrom` 최소값 이력 1건으로 옮긴 뒤에야 제거할 수 있다.
  그때까지 `useSettings.handleSave` 는 평면 필드를 계속 되쓴다(값을 바꾸지는 않는다).
- 새로 "주말 제외" 판단이 필요한 화면을 만들 때 **기관 문서 평면 필드를 직접 읽지 말고**
  `resolveExclusionSettings` 를 쓸 것. 직접 읽으면 이 버그가 그대로 재현된다.
- 달 경계: 월 뷰의 `displayDays` 는 인접 월 날짜를 포함하지만 제외 판단은 표시 월 하나로
  통일한다(요일 헤더와 어긋나지 않게 하기 위한 의도적 선택).
