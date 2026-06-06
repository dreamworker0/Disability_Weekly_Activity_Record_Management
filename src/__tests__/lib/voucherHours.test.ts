import { describe, it, expect } from 'vitest';
import { computeVoucherHours } from '../../lib/voucherHours';
import type { VoucherPayment } from '../../types/voucherPayment';

type Input = Pick<VoucherPayment, 'totalMinutes' | 'usedHours' | 'paymentType' | 'serviceType'>;
const v = (o: Partial<Input>): Input => ({ totalMinutes: 0, usedHours: 0, paymentType: '', serviceType: '', ...o });

describe('computeVoucherHours', () => {
  it('정상결제·소급결제는 시간을 더한다', () => {
    expect(computeVoucherHours(v({ paymentType: '정상결제', totalMinutes: 600 }))).toBe(10);
    expect(computeVoucherHours(v({ paymentType: '소급결제', totalMinutes: 120 }))).toBe(2);
  });

  it('승인취소·매입취소는 시간을 뺀다', () => {
    expect(computeVoucherHours(v({ paymentType: '승인취소', totalMinutes: 600 }))).toBe(-10);
    expect(computeVoucherHours(v({ paymentType: '매입취소', totalMinutes: 90 }))).toBe(-1.5);
  });

  it('알 수 없는 결제구분은 0 이다', () => {
    expect(computeVoucherHours(v({ paymentType: '기타', totalMinutes: 600 }))).toBe(0);
    expect(computeVoucherHours(v({ paymentType: '', totalMinutes: 600 }))).toBe(0);
  });

  it("사업유형 '인정결제'는 결제구분과 무관하게 추가로 뺀다", () => {
    // 정상결제(+10) + 인정결제(-10) = 0 (상쇄)
    expect(computeVoucherHours(v({ paymentType: '정상결제', serviceType: '인정결제', totalMinutes: 600 }))).toBe(0);
    // 결제구분 없음 + 인정결제(-10) = -10
    expect(computeVoucherHours(v({ paymentType: '', serviceType: '인정결제', totalMinutes: 600 }))).toBe(-10);
  });

  it('totalMinutes 가 0이면 usedHours(시간) 로 폴백한다', () => {
    expect(computeVoucherHours(v({ paymentType: '정상결제', totalMinutes: 0, usedHours: 5 }))).toBe(5);
  });

  it('음수 시간 값은 절대값으로 정규화한 뒤 부호를 적용한다', () => {
    expect(computeVoucherHours(v({ paymentType: '정상결제', totalMinutes: -600 }))).toBe(10);
  });

  it('시간 정보가 전혀 없으면 0 이다', () => {
    expect(computeVoucherHours(v({ paymentType: '정상결제' }))).toBe(0);
  });
});
