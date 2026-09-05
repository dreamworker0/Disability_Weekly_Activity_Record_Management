/**
 * billingPolicy — 서비스 이용료 정책 (프론트 정본)
 *
 * 2026년 12월 31일까지 전면 무료, 2027년 1월부터 당사자 1인당 월 5,000원.
 * 랜딩·FAQ 문구와 결제 화면이 모두 이 상수를 참조한다.
 *
 * ## 과금 기준 — 매월 1일 재적 인원
 *
 * 청구월 1일에 **재적 중인** 당사자 수 × 단가로 계산한다. 일할 계산은 하지 않는다.
 * 사회복지기관이 이미 쓰는 "현원(現員)" 개념과 같아서 별도 설명이 필요 없고,
 * 청구액이 5,000원 단위로 떨어져 기관 회계·세금계산서가 단순해진다.
 *
 * 경계 판정은 등록일자·종결일자를 **양끝 포함**으로 본다 (`isEnrolledOn`):
 * - 8/10 등록 → 8/1 시점 미재적 → 8월 청구 없음, 9/1 시점 재적 → 9월부터 청구
 * - 9/9 종결 → 9/1 시점 재적(종결일 당일까지 이용) → 9월 청구, 10/1 시점 미재적 → 10월부터 없음
 * 이 "끝 경계 포함" 규칙은 `beneficiaryUtils.isTerminatedBeforeMonth` 의 월 단위 판정과
 * 같은 사고방식이다 — 종결한 달에도 그 달의 기록을 관리하므로 이용한 것으로 본다.
 *
 * ⚠️ Cloud Functions 는 `src/` 를 import 할 수 없어 같은 값·같은 판정을
 *    `functions/src/utils/payment.ts` 에 미러링해 두었다. 한쪽만 바꾸면
 *    화면 안내와 서버 청구액이 어긋나므로 **반드시 함께** 수정한다.
 */

/** 당사자(이용자) 1인당 월 이용료 (원). */
export const UNIT_PRICE_PER_BENEFICIARY = 5000;

/** 무료 이용 기간 종료일 (안내 문구용). */
export const FREE_PERIOD_END_LABEL = '2026년 12월 31일';

/** 유료 전환 시점 (안내 문구용). */
export const BILLING_START_LABEL = '2027년 1월';

/** 과금 기준 (안내 문구용). 화면·FAQ 가 이 문구를 그대로 쓴다. */
export const BILLING_BASIS_LABEL = '매월 1일 재적 인원';

/**
 * 유료 전환 시각 (epoch ms).
 * 2027-01-01 00:00 KST = 2026-12-31 15:00 UTC — 실행 환경 타임존과 무관하게 비교된다.
 */
export const BILLING_START_EPOCH_MS = Date.UTC(2026, 11, 31, 15, 0, 0);

/** 유료 과금이 시작됐는지 여부. false 면 결제를 진행할 수 없다. */
export function isBillingActive(now: number = Date.now()): boolean {
    return now >= BILLING_START_EPOCH_MS;
}

/** 당사자 수에 대한 월 이용료(원)를 계산한다. */
export function monthlyFeeFor(beneficiaryCount: number): number {
    return beneficiaryCount * UNIT_PRICE_PER_BENEFICIARY;
}

// ─── 기준일 계산 ──────────────────────────────────────────────

// ─── 날짜·재적 판정은 공유 정본에서 온다 ─────────────────────────────
// 이 로직은 Cloud Functions 와 **글자 하나까지 같아야** 한다 — 청구 경계를 하루라도
// 다르게 보면 한 달치 요금이 달라지고, 프론트 미리보기와 서버 청구액이 어긋난다.
// 예전에는 30줄이 주석까지 그대로 복제돼 있었다. 지금은 src/lib/billingDate.ts 가
// 정본이고 functions/prebuild 가 그것을 복사한다(src/lib/billingDate.ts 상단 주석 참고).
export {
    epochToKstDateKey,
    toKstYearMonth,
    billingBasisDate,
    toDateKey,
    isEnrolledOn,
    countEnrolledOn,
    type BillingEnrollmentFields,
} from './billingDate';

