// ⚠️ 이 파일은 생성된 사본입니다 — 직접 고치지 마세요. 다음 빌드가 덮어씁니다.
// 정본: src/lib/firestore/beneficiaryReferences.ts
// 복사: functions/prebuild → scripts/copy-shared-to-functions.mjs
/**
 * 이용자를 `beneficiaryId` 로 참조하는 컬렉션 목록 — **단일 진실**.
 *
 * 삭제 가드(`beneficiaryDeletionGuard`)와 운영 스크립트(진단·정리)가 같은 목록을 봐야 한다.
 * 목록이 갈라지면 가드는 막았는데 정리 스크립트는 못 찾는(혹은 그 반대) 상황이 생긴다.
 *
 * ## 여기에 아무것도 import 하지 않는다
 * 이 파일은 세 곳에서 읽는다 — 프런트(firebase 웹 SDK), 운영 스크립트(firebase-admin),
 * 그리고 Cloud Functions. SDK 를 import 하는 순간 다른 쪽에서 원치 않는 초기화가 딸려
 * 들어오므로 **순수 데이터만** 둔다.
 *
 * ## Functions 트리로 복사된다
 * `functions/` 는 별도 TS 트리라 이 경로를 직접 import 할 수 없다. 그래서 functions 의
 * `prebuild` 가 이 파일을 `functions/src/utils/beneficiaryReferences.ts` 로 복사한다
 * (faqData.ts 와 같은 방식). **저쪽 파일은 생성물이니 직접 고치지 말 것** — 여기를 고치고
 * `cd functions && npm run build` 하면 갱신된다.
 *
 * ## 새 컬렉션을 추가할 때
 * `beneficiaryId` 를 저장하는 컬렉션을 만들면 여기에 한 줄 추가한다. 빠뜨리면 그 컬렉션은
 * 이용자 삭제를 막지 못하고 조용히 고아가 된다.
 */

export interface BeneficiaryRefSpec {
  /** 컬렉션 이름 */
  col: string;
  /**
   * 기관 격리 필드 이름.
   *
   * 컬렉션마다 다르다(coding-conventions.md §3.3) — `classMatchings` 만 `organizationId` 이고
   * 나머지는 `orgId` 다. 여기서 틀리면 rules 가 쿼리를 막거나 빈 결과가 나온다.
   */
  orgField: 'orgId' | 'organizationId';
  /** 사용자·운영자에게 보여줄 이름 */
  label: string;
  /** (표시 전용) 날짜 범위를 보여줄 필드 */
  dateField?: string;
  /** (표시 전용) 문서에 비정규화되어 저장된 이용자 이름 필드 */
  nameField?: string;
  /** (표시 전용) 상태별 분포를 보여줄 필드 */
  statusField?: string;
}

/**
 * `voucherPayments` 는 의도적으로 제외했다. 바우처 결제 원본은 엑셀 업로드 그대로라
 * `beneficiaryId` 가 없고 대상자명 문자열만 있다. 이름으로 판정하면 동명이인·오탈자를
 * 삭제된 이용자로 오인하므로 참조 무결성 대상이 아니다(ADR-0003·ADR-0013).
 */
export const BENEFICIARY_REFERENCES: readonly BeneficiaryRefSpec[] = [
  { col: 'activityRecords', orgField: 'orgId', label: '활동기록', dateField: 'date', nameField: 'beneficiaryName', statusField: 'status' },
  { col: 'activityPlans', orgField: 'orgId', label: '활동계획', dateField: 'date' },
  { col: 'beneficiaryMonthlyActivities', orgField: 'orgId', label: '월별 활동', dateField: 'yearMonth' },
  { col: 'classMatchings', orgField: 'organizationId', label: '반 매칭', dateField: 'yearMonth' },
];
