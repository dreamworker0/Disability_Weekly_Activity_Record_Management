# ADR-0004: 시비 그룹형태(단가) 설정 + 통계 시비 정산표

- **상태**: Accepted
- **날짜**: 2026-07-02 (PR #65·#66 머지·배포)

## 맥락

시비(시 추가급여)는 그룹 형태(예: '2인', '3인', '집중서비스-1인')에 따라 **시간당 단가가 다르고
매년 상승**한다. 기존 통계 대시보드에는 국비(바우처 결제 기준) 정산표만 있었고, 시비 정산은
앱 밖에서 수기로 계산해야 했다. 한편 기관 설정에는 이미 `effectiveFrom`(YYYY-MM) 기반 이력
패턴이 두 개 존재했다 — 시비 기본시간 이력(`cityHoursSettings`)·인정결제 기준 이력
(`paymentThresholdSettings`).

## 결정

1. **단가표를 이력 서브컬렉션으로 관리** — `organizations/{orgId}/cityGroupTypeSettings/{settingId}`,
   문서당 `effectiveFrom` + `groupTypes[]`(label·unitPrice). 기존 이력 패턴을 그대로 미러한다.
   - 타입/선정 규칙: [src/types/cityGroupTypeSetting.ts](../../src/types/cityGroupTypeSetting.ts)
     (`getApplicableGroupTypeSetting` — `effectiveFrom <= 대상월` 중 최신)
   - CRUD: [src/lib/firestore/cityGroupTypeSettings.ts](../../src/lib/firestore/cityGroupTypeSettings.ts),
     훅: [src/hooks/useCityGroupTypeSettings.ts](../../src/hooks/useCityGroupTypeSettings.ts)
   - 규칙: `firestore.rules` — read `isOrgMember(orgId)`, write `isOrgAdmin(orgId)` (서브컬렉션은
     부모 `organizations/{orgId}` match 블록 안에 중첩)
2. **당사자별 그룹형태 지정** — `beneficiary.cityGroupType`(+월별 이력). 월 기준 유효값은
   [src/lib/beneficiaryUtils.ts](../../src/lib/beneficiaryUtils.ts) `getBeneficiaryHoursForMonth`가 반환한다.
3. **시비시간 = 활동시간의 국비 초과분** — `max(0, 해당 월 활동시간 − 국비 배정시간)`.
   국비 정산표는 바우처 결제에서, **시비 정산표는 활동시간에서** 산정한다.
   초과분이 없거나 그룹형태 미지정이면 표에서 제외. 시비 금액 = 시비시간 × 해당 월 단가.
   - **활동시간의 정의는 기록지와 동일하다** (2026-08 변경) — `computeMonthlyActivityTotals`
     ([monthlyReportCalculations.ts](../../src/hooks/monthlyActivityReport/monthlyReportCalculations.ts))를
     기록지와 통계가 **같이** 쓴다. 예전에는 통계가 `activityRecords` 의 시작~종료를 단순
     합산해서, 활동기록 입력이 비어 있고 계획만 있는 달에 기록지와 크게 갈렸다 — 2026-06
     김보기는 기록지 총 활동시간 **190.0h** 인데 통계는 **19h** 였고, 국비 배정 176h 를 넘지
     못해 시비 정산표에서 통째로 빠졌다(바우처 결제는 176h 발생 = 서비스는 제공됨). 기록지가
     관에 내는 공식 서류이므로 통계가 기록지를 따른다. 규칙 차이의 핵심은 ① 활동기록이 없는
     날은 계획을 기록으로 간주해 가산, ② 결석이 등록된 날은 그 날 전부 0, ③ 프로그램명 없는
     계획틀 밖 기록 조각 제외.
   - 그 때문에 통계는 활동기록만 읽던 조회를 **월 묶음 조회**(`fetchMonthlyOrgData` — plans·
     records·beneficiaries·classMatchings·programs·publicHolidays·organization·templates·
     monthlyActivities)로 바꿨다. 대시보드 프리페치·기록지가 이미 쓰는 블록이라 같은 달을 보는
     동안 캐시를 공유한다. `getBeneficiaries` 별도 호출은 제거했다(묶음에 포함).
4. **집계는 당사자 고유 id로 매칭** — 이름 매칭은 동명이인이 있으면 활동시간이 합산되어
   오정산되므로 `beneficiaryId` 기준으로 집계한다.
   집계 함수: [src/hooks/monthlyActivityReport/monthlyReportCalculations.ts](../../src/hooks/monthlyActivityReport/monthlyReportCalculations.ts)
   `aggregateCitySettlement`, 소비처: [src/hooks/useAnalyticsDashboard.ts](../../src/hooks/useAnalyticsDashboard.ts).

## 현재 상태

적용 완료 — 통계 대시보드에 당사자별 시비 정산표가 표시되고, 월별 활동기록지의 시비/국비 엑셀
내보내기까지 배포됐다.

- PR #65 (`923c2ff`, 2026-07-02): 설정 UI(`CityGroupTypeSection`)·서브컬렉션·정산표·테스트
  ([src/__tests__/hooks/monthlyActivityReport/aggregateCitySettlement.test.ts](../../src/__tests__/hooks/monthlyActivityReport/aggregateCitySettlement.test.ts))
- PR #66 (`46af2df`, 2026-07-02): 월별 활동기록지 엑셀 내보내기(시비/국비) + 인쇄 미리보기 엑셀저장
- 후속 fix (`3f72623`, 2026-07-02): 단가 입력 step-mismatch 검증 오류 수정

## 남은 작업 / 주의

- **단가 미설정 그룹형태는 0원 처리** — `getGroupTypeRate`가 null을 반환하면 정산표는 단가 0으로
  표시한다. 정산표에 0원 행이 보이면 해당 월의 단가표 설정 누락을 의심할 것.
- **시비를 신청하면 그룹형태는 필수** (2026-08) — 그룹형태가 없으면 단가를 정할 수 없어 정산표에서
  통째로 빠진다. 그런데 당사자 등록/수정 폼(`BeneficiaryFormFields`)에는 그룹형태 입력란이 아예
  없어서 '시비 신청'만 켜진 당사자가 구조적으로 생겼다(2026-06 김보기의 `최초 시스템 등록` 이력).
  이제 등록 폼에도 그룹형태 select 를 두고, 두 저장 경로(`handleSave`·`handleSaveAdditional`)에서
  `cityHours && !cityGroupType` 조합을 막는다. 설정에 그룹형태 이력이 없으면 시비 신청 자체를
  막고 "설정 > 시비 그룹형태를 먼저 등록" 으로 안내한다.
- **문서 `history` 필드의 5건 상한 제거** (2026-08) — 전체 이력은 서브컬렉션
  `beneficiaries/{id}/hourHistories/{적용연월}` 에도 쓰지만 **그 서브컬렉션을 읽는 코드가 앱에
  없다**(순수 보관용). 그래서 이력이 6건을 넘기면 가장 오래된 달이 문서에서 밀려나고,
  `getBeneficiaryHoursForMonth` 가 그 달을 "이력 없음"으로 취급해 **문서의 현재 값으로 과거 달을
  계산**했다(배정시간·시비·그룹형태 전부). 항목당 100~150바이트·같은 적용 월은 교체되므로 10년을
  써도 20KB 수준이라 문서에 전체를 담는다. 이미 밀려난 이력은
  [scripts/migrate-beneficiary-history-uncap.ts](../../scripts/migrate-beneficiary-history-uncap.ts)
  로 서브컬렉션에서 복구한다(드라이런 기본).
- **변경 이력 1건 삭제 가능** (2026-08) — 잘못된 적용 연월로 저장된 항목을 정리할 수 있어야 한다.
  `deleteBeneficiaryHistoryEntry` 가 문서 배열과 `hourHistories` 문서를 **같은 배치로** 지운다
  (배열에서만 빼면 서브컬렉션에 원본이 남아, 나중에 서브컬렉션을 읽는 코드가 생기면 되살아난다).
  마지막 1건은 남긴다 — 이력이 비면 월 기준 조회가 문서의 현재 값으로 폴백한다.
- **이력의 `cityGroupType` 은 `undefined`(기록 안 됨)와 `null`(시비 미신청)이 다른 뜻** — 기본
  이용자 폼(`useBeneficiaryManager.handleSave`)은 이력에 이 필드를 넣지 않으면서 **같은 적용 월의
  이력을 덮어썼다**. 그래서 배정시간만 고쳐도 그 달 그룹형태가 이력에서 사라지고, 시비 정산표에서
  당사자가 통째로 빠졌다(기록지는 그룹형태를 보지 않으므로 시비 시간만 정상 표시 → "기록지 시비
  14h vs 통계 시비 표 비어 있음", 2026-06 김보기). 수정 후:
  - 쓰기: `handleSave` 가 유효 그룹형태를 이력에 이어 붙인다(시비 미신청이면 `null`).
  - 읽기: `getBeneficiaryHoursForMonth` 가 `undefined` 이력을 만나면 더 이전 이력 → 문서 필드
    순으로 폴백한다(`resolveCityGroupType`). 명시적 `null` 은 미신청으로 존중해 폴백하지 않는다.
    기존 문서를 마이그레이션 없이 살리기 위한 읽기 폴백이므로 제거하지 말 것.
- **통계 시비 표는 월별 '이번 달 시비 적용' 토글을 보지 않는다** — 기록지의 시비 분리는
  `beneficiaryMonthlyActivities.cityHoursEnabled` 가 켜져 있어야 생기지만(`computeCityReportData`),
  정산표는 그룹형태·국비 초과분만 본다. 토글을 끈 달에도 정산표에는 행이 남을 수 있다(과다 포함
  방향의 불일치). 기준을 통일하려면 `useAnalyticsDashboard` 에서
  `getBeneficiaryMonthlyActivitiesByMonth` 를 함께 읽어 게이트를 추가해야 하며, 토글을 쓰지 않는
  기관의 표가 통째로 비게 되므로 사용자 확인 후 결정한다.
- **국비 정산표는 여전히 이름 기반 매칭** — 바우처 결제 데이터에 `beneficiaryId`가 없어
  `aggregateBeneficiarySettlement`는 공백 제거 이름으로 묶는다. id 매칭은 시비 쪽에만 적용된
  상태이며, 국비 쪽 동명이인 한계는 [ADR-0003](0003-voucherpayments-parallel-paths.md)의
  바우처 도메인 부채와 함께 남아 있다.
