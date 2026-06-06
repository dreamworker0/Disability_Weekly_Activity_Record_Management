import type { VoucherPayment } from '../types/voucherPayment';

/**
 * 바우처 결제 한 건이 검수 대조에 기여하는 "부호 있는 시간(시간 단위)"을 계산한다.
 *
 * 엑셀 정산 수식과 동일: (정상결제 + 소급결제) − 승인취소 − 매입취소 − 인정결제(serviceType).
 * - 기준 시간: totalMinutes(분) 우선, 없으면 usedHours(시간)×60. 음수 값은 절대값으로 정규화.
 * - 결제구분이 정상/소급이면 +, 승인취소/매입취소면 −, 그 외는 0.
 * - 사업유형이 '인정결제'면 결제구분과 무관하게 추가로 − 한다(상쇄용).
 *
 * VoucherVerificationTab 의 인라인 계산을 분리한 것으로 동작은 동일하다.
 */
export function computeVoucherHours(
  v: Pick<VoucherPayment, 'totalMinutes' | 'usedHours' | 'paymentType' | 'serviceType'>,
): number {
  const baseMins = Math.abs(v.totalMinutes || (v.usedHours ? v.usedHours * 60 : 0));
  const baseHours = baseMins / 60;
  let hours = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') {
    hours += baseHours;
  } else if (v.paymentType === '승인취소' || v.paymentType === '매입취소') {
    hours -= baseHours;
  }
  if (v.serviceType === '인정결제') {
    hours -= baseHours;
  }
  return hours;
}
