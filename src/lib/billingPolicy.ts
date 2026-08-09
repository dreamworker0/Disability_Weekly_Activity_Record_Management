/**
 * billingPolicy — 서비스 이용료 정책 (프론트 정본)
 *
 * 2026년 12월 31일까지 전면 무료, 2027년 1월부터 당사자 1인당 월 5,000원.
 * 랜딩·FAQ 문구와 결제 화면이 모두 이 상수를 참조한다.
 *
 * ⚠️ Cloud Functions 는 `src/` 를 import 할 수 없어 같은 값을
 *    `functions/src/utils/payment.ts` 에 미러링해 두었다. 한쪽만 바꾸면
 *    화면 안내와 서버 게이트가 어긋나므로 **반드시 함께** 수정한다.
 */

/** 당사자(이용자) 1인당 월 이용료 (원). */
export const UNIT_PRICE_PER_BENEFICIARY = 5000;

/** 무료 이용 기간 종료일 (안내 문구용). */
export const FREE_PERIOD_END_LABEL = '2026년 12월 31일';

/** 유료 전환 시점 (안내 문구용). */
export const BILLING_START_LABEL = '2027년 1월';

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
