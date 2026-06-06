/**
 * 바우처 검수 상태 판정 (순수 함수).
 *
 * 한 (날짜+대상자) 행에서 바우처 결제 시간 합계와 활동기록 시간 합계를 비교해
 * 검수 상태를 결정한다. VoucherVerificationTab 의 인라인 판정을 분리한 것으로 동작은 동일하다.
 */
export type VerificationStatus = 'MATCH' | 'MISMATCH' | 'MISSING_RECORD' | 'MISSING_VOUCHER';

/** 허용 오차(시간). 분 단위 반올림에서 생기는 미세 차이를 MATCH 로 흡수한다. */
export const VERIFICATION_TOLERANCE_HOURS = 0.1;

/**
 * @param voucherHours 바우처 결제 시간 합계 (computeVoucherHours 누적)
 * @param activityHours 활동기록 시간 합계
 */
export function classifyVerificationStatus(voucherHours: number, activityHours: number): VerificationStatus {
  if (voucherHours > 0 && activityHours === 0) return 'MISSING_RECORD';   // 결제만 있고 기록 없음
  if (voucherHours === 0 && activityHours > 0) return 'MISSING_VOUCHER';  // 기록만 있고 결제 없음
  if (Math.abs(voucherHours - activityHours) < VERIFICATION_TOLERANCE_HOURS) return 'MATCH';
  return 'MISMATCH';
}
