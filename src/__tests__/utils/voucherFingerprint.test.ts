/**
 * voucherFingerprint — 같은 결제 행 판정 (업로드 중복 차단 · 정리 스크립트 공용)
 */
import { describe, it, expect } from 'vitest';
import { voucherFingerprint } from '../../utils/voucherFingerprint';
import { VoucherPaymentSchema } from '../../types/voucherPayment';

const base = {
  orgId: 'org-1', yearMonth: '2026-07', seq: 3, approvedAt: '2026-07-03', paymentType: '정상결제',
  serviceType: '주간활동서비스', beneficiaryName: '박이용', amount: 103_620, totalMinutes: 360,
  startTime: '07-03 09:30', endTime: '07-03 15:30',
};
const fp = (doc: Record<string, unknown>) => voucherFingerprint(VoucherPaymentSchema.parse(doc));

describe('voucherFingerprint', () => {
  it('업로드 메타(id·createdAt·uploadedBy)가 달라도 같은 결제다', () => {
    expect(fp({ ...base, id: 'a', uploadedBy: '갑', createdAt: '2026-08-15T04:43:00Z' }))
      .toBe(fp({ ...base, id: 'b', uploadedBy: '을', createdAt: '2026-08-15T23:56:00Z' }));
  });

  it('레거시 이름·usedHours 로 저장된 문서도 정본 문서와 같은 결제다', () => {
    const { totalMinutes: _m, ...legacy } = base;
    expect(fp({ ...legacy, usedHours: 6, providerName: '김지원' })).toBe(fp({ ...base, staffName: '김지원' }));
  });

  it('결제 내용이 하나라도 다르면 다른 결제다', () => {
    expect(fp({ ...base, seq: 4 })).not.toBe(fp(base));
    expect(fp({ ...base, paymentType: '승인취소' })).not.toBe(fp(base));
    expect(fp({ ...base, totalMinutes: 330 })).not.toBe(fp(base));
  });

  it('값 없음(undefined·null·빈 문자열)은 같게 본다', () => {
    expect(fp({ ...base, retroReason: null })).toBe(fp({ ...base, retroReason: undefined }));
  });
});
