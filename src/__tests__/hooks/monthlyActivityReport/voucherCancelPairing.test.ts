/**
 * 바우처 취소 짝짓기 — 월 합계가 활동기록 대조(하루치)와 같은 규칙을 쓰는지 고정한다 (ADR-0021).
 *
 * 승인취소·매입취소 1건은 같은 이용자·같은 서비스일의 같은 분(分) 정상/소급결제 1건과 짝지어
 * 둘 다 빠진다. 짝이 없으면 취소 행만 빠진다. 과거 월 합계(computeVoucherHours 단순 합)는
 * 취소 행만 빼서 '정상 → 승인취소 → 재결제' 에서 취소된 원결제가 남았다(120h → 126h).
 */
import { describe, it, expect } from 'vitest';
import {
  aggregateBeneficiarySettlement,
  computeVoucherComparisonHours,
  selectCountedVouchers,
} from '../../../hooks/monthlyActivityReport/monthlyReportCalculations';
import { VoucherPaymentSchema, type VoucherPayment } from '../../../types/voucherPayment';

const HOURLY = 13_820; // 시간당 단가(예시)

/** 하루 결제 1행. day 는 2026-06 의 일자. 스키마를 거쳐 실제 조회 경로와 같은 형태로 만든다. */
function row(
  day: number,
  paymentType: string,
  minutes: number,
  over: Partial<Record<keyof VoucherPayment, unknown>> = {},
): VoucherPayment {
  const date = `2026-06-${String(day).padStart(2, '0')}`;
  const sign = minutes < 0 ? -1 : 1;
  return VoucherPaymentSchema.parse({
    beneficiaryName: '홍길동',
    serviceType: '주간활동',
    paymentType,
    totalMinutes: minutes,
    amount: sign * Math.round((Math.abs(minutes) / 60) * HOURLY),
    startTime: `${date} 09:00`,
    approvedAt: `${date} 17:00:00`,
    ...over,
  });
}

/** 평일 20일 × 하루 360분 정상결제 */
const twentyDays = () => Array.from({ length: 20 }, (_, i) => row(i + 1, '정상결제', 360));

describe('selectCountedVouchers — 월 합계 대상 행 고르기', () => {
  it('취소가 없으면 입력 배열을 그대로 돌려준다', () => {
    const vouchers = twentyDays();
    expect(selectCountedVouchers(vouchers)).toBe(vouchers);
  });

  it('정상 → 승인취소(−360) → 재결제: 원결제와 취소가 빠지고 재결제만 남는다', () => {
    const original = row(3, '정상결제', 360, { seq: 1 });
    const cancel = row(3, '승인취소', -360, { seq: 2 });
    const repay = row(3, '정상결제', 360, { seq: 3 });
    expect(selectCountedVouchers([original, cancel, repay])).toEqual([repay]);
  });

  it('입력 순서를 보존한다', () => {
    const a = row(1, '정상결제', 360, { seq: 1 });
    const b = row(2, '정상결제', 360, { seq: 2 });
    const c = row(2, '승인취소', -360, { seq: 3 });
    const d = row(3, '정상결제', 360, { seq: 4 });
    expect(selectCountedVouchers([a, b, c, d]).map(v => v.seq)).toEqual([1, 4]);
  });

  it('짝짓기는 서비스일 단위 — 다른 날의 같은 분 정상결제를 지우지 않는다', () => {
    const day1 = row(1, '정상결제', 360);
    const cancelDay2 = row(2, '승인취소', -360);
    expect(selectCountedVouchers([day1, cancelDay2])).toEqual([day1]);
  });

  it('짝짓기는 이용자 단위 — 다른 이용자의 같은 날 같은 분 결제를 지우지 않는다', () => {
    const other = row(1, '정상결제', 360, { beneficiaryName: '김철수' });
    const cancel = row(1, '승인취소', -360);
    expect(selectCountedVouchers([other, cancel])).toEqual([other]);
  });

  it('이름의 공백 차이는 같은 이용자로 본다', () => {
    const original = row(1, '정상결제', 360, { beneficiaryName: '홍 길동' });
    const cancel = row(1, '승인취소', -360);
    expect(selectCountedVouchers([original, cancel])).toEqual([]);
  });

  it('같은 분 후보가 여럿이면 금액까지 같은 행을 짝으로 고른다', () => {
    const solo = row(1, '정상결제', 360, { amount: 82_920, seq: 1 });
    const group = row(1, '정상결제', 360, { amount: 60_000, seq: 2 });
    const cancel = row(1, '승인취소', -360, { amount: -60_000, seq: 3 });
    expect(selectCountedVouchers([solo, group, cancel]).map(v => v.seq)).toEqual([1]);
  });

  it('서비스일을 못 구한 행도 합계에서 빠지지 않고, 그들끼리 짝지어진다', () => {
    const noDate = { startTime: '', approvedAt: '' };
    const keep = row(1, '정상결제', 390, noDate);
    const original = row(1, '정상결제', 360, noDate);
    const cancel = row(1, '승인취소', -360, noDate);
    expect(selectCountedVouchers([keep, original, cancel])).toEqual([keep]);
  });

  it('인정결제 행은 짝으로 소비되지 않는다', () => {
    const recognized = row(1, '정상결제', 360, { serviceType: '인정결제' });
    const cancel = row(1, '승인취소', -360);
    expect(selectCountedVouchers([recognized, cancel])).toEqual([recognized]);
  });
});

describe('aggregateBeneficiarySettlement — 활동기록 대조와 같은 취소 규칙', () => {
  it('20일 중 하루 정상 → 승인취소 → 재결제: 126h 가 아니라 120h', () => {
    const vouchers = [
      ...twentyDays(),
      row(3, '승인취소', -360),
      row(3, '정상결제', 360), // 재결제
    ];
    const [s] = aggregateBeneficiarySettlement(vouchers);
    expect(s.convertedHours).toBe(120);
    expect(s.totalAmount).toBe(20 * 6 * HOURLY);
  });

  it('원결제 자리에 결제구분만 바뀐 취소(양수, 짝 없음)는 그 행만 빠진다 — 2026-06 김종호 형태', () => {
    // 38건 정상 + 06-29 4시간 승인취소(원결제 행 자체). 사회보장정보원 합계 176h.
    const vouchers = [
      ...Array.from({ length: 22 }, (_, i) => row(i + 1, '정상결제', 480)),
      row(29, '승인취소', 240),
    ];
    const [s] = aggregateBeneficiarySettlement(vouchers);
    expect(s.convertedHours).toBe(176);
    expect(s.totalAmount).toBe(22 * 8 * HOURLY);
  });

  it('금액(분)이 다른 취소(송영 30분)는 주간활동 결제를 깎지 않는다', () => {
    const [s] = aggregateBeneficiarySettlement([row(2, '정상결제', 390), row(2, '승인취소', -30)]);
    expect(s.convertedHours).toBe(6.5);
    expect(s.totalAmount).toBe(Math.round(6.5 * HOURLY));
  });

  it('재결제 없는 전액취소는 그날 결제가 0 이 된다', () => {
    const [s] = aggregateBeneficiarySettlement([row(1, '정상결제', 360), row(2, '정상결제', 150), row(2, '승인취소', -150)]);
    expect(s.convertedHours).toBe(6);
    expect(s.totalAmount).toBe(6 * HOURLY);
  });

  it('매입취소도 승인취소와 같게 짝지어진다', () => {
    const [s] = aggregateBeneficiarySettlement([row(1, '소급결제', 360), row(1, '매입취소', -360), row(1, '소급결제', 360)]);
    expect(s.convertedHours).toBe(6);
  });

  it('월 합계는 하루치 대조 시간의 합과 같다', () => {
    const vouchers = [
      ...twentyDays(),
      row(3, '승인취소', -360), row(3, '정상결제', 360),   // 취소 후 재결제
      row(5, '정상결제', 30), row(5, '승인취소', -30),     // 송영 결제·취소
      row(7, '승인취소', -15),                             // 짝 없는 취소
      row(9, '승인취소', -360),                            // 재결제 없는 전액취소
    ];
    const byDay = new Map<string, VoucherPayment[]>();
    vouchers.forEach(v => {
      const day = v.startTime.slice(0, 10);
      byDay.set(day, [...(byDay.get(day) ?? []), v]);
    });
    const dailySum = [...byDay.values()].reduce((s, d) => s + computeVoucherComparisonHours(d), 0);
    const [s] = aggregateBeneficiarySettlement(vouchers);
    expect(dailySum).toBeCloseTo(114, 5);
    expect(s.convertedHours).toBeCloseTo(dailySum, 5);
  });
});

describe('computeVoucherComparisonHours — 월 합계와 같은 짝짓기', () => {
  it('정상 → 승인취소 → 재결제 하루치는 6h', () => {
    expect(computeVoucherComparisonHours([row(3, '정상결제', 360), row(3, '승인취소', -360), row(3, '정상결제', 360)])).toBe(6);
  });
});
