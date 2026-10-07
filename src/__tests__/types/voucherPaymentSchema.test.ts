/**
 * `VoucherPaymentSchema` 가 **실제로 저장된 문서**를 정본 필드명으로 손실 없이 읽는가.
 *
 * ## 왜 이 테스트가 필요한가 (ADR-0003)
 *
 * 이 컬렉션에는 필드명이 다른 두 형상이 공존한다.
 *  - **레거시** (2026-10 이전 업로드): 파서 산출물 이름 — `providerName`·`targetPersonnel`·
 *    `retroactiveReason`, 시간은 `usedHours`(시간 단위)뿐.
 *  - **정본** (이후 업로드): `staffName`·`headcount`·`retroReason`, 시간은 `totalMinutes`(분).
 *
 * 스키마의 모든 필드에는 `.catch()` 폴백이 있어, **스키마가 레거시 이름을 흡수하지 못해도
 * 파싱은 성공한다** — 값만 조용히 빈 문자열·0 이 된다. 읽는 쪽에서는 "데이터가 없는 것" 과
 * 구분되지 않는다. 수년치 레거시 문서를 마이그레이션하지 않고 읽기에서 흡수하므로,
 * 그 흡수가 깨지지 않는지를 여기서 고정한다.
 */
import { describe, expect, it } from 'vitest';
import { VoucherPaymentSchema } from '../../types/voucherPayment';

/** 2026-10 이전 `saveVoucherRows` 가 저장한 형상(레거시 파서 산출물 + 서버 확정 필드). */
const LEGACY_STORED = {
  id: 'v1',
  orgId: 'org-A',
  yearMonth: '2026-09',
  seq: 3,
  approvedAt: '2026-09-03 10:00:00',
  paymentType: '정상결제',
  businessType: '주간활동',
  serviceType: '주간활동서비스',
  beneficiaryName: '홍길동',
  targetPersonnel: '2인',
  providerName: '김지원',
  amount: 45000,
  usedHours: 4.5,
  startTime: '10:00',
  endTime: '14:30',
  paymentMethod: '전용단말기',
  retroactiveReason: '착오',
  uploadedBy: '김관리',
};

describe('VoucherPaymentSchema — 저장된 형상을 정본 이름으로 읽는다', () => {
  it('레거시 이름을 정본 이름으로 흡수한다', () => {
    const parsed = VoucherPaymentSchema.parse(LEGACY_STORED);

    expect(parsed.staffName).toBe('김지원');
    expect(parsed.headcount).toBe('2인');
    expect(parsed.retroReason).toBe('착오');
    expect(parsed.businessType).toBe('주간활동');
    expect(parsed.serviceType).toBe('주간활동서비스');
    expect(parsed.beneficiaryName).toBe('홍길동');
    expect(parsed.amount).toBe(45000);
    expect(parsed.startTime).toBe('10:00');
  });

  it('레거시 이름은 결과에 남지 않는다 (소비처가 옛 이름을 다시 읽지 못하게)', () => {
    const parsed: Record<string, unknown> = VoucherPaymentSchema.parse(LEGACY_STORED);
    expect(parsed).not.toHaveProperty('providerName');
    expect(parsed).not.toHaveProperty('targetPersonnel');
    expect(parsed).not.toHaveProperty('retroactiveReason');
  });

  it('레거시 usedHours(시간)를 totalMinutes(분)로 환산한다', () => {
    expect(VoucherPaymentSchema.parse(LEGACY_STORED).totalMinutes).toBe(270);
  });

  it('usedHours 환산은 정수 분으로 반올림한다 (10/60h → 10분, 9.999… 아님)', () => {
    expect(VoucherPaymentSchema.parse({ id: 'v', usedHours: 10 / 60 }).totalMinutes).toBe(10);
  });

  it('취소 행의 음수 usedHours 는 음수 분으로 환산한다 (부호 보존)', () => {
    expect(VoucherPaymentSchema.parse({ id: 'v', usedHours: -4.5 }).totalMinutes).toBe(-270);
  });

  it('정본 이름으로 저장된 문서는 그대로 읽는다', () => {
    const parsed = VoucherPaymentSchema.parse({
      id: 'v2', orgId: 'org-A', beneficiaryName: '김철수',
      staffName: '박지원', totalMinutes: 270, usedHours: 4.5, headcount: '1인', retroReason: '소급',
    });
    expect(parsed.staffName).toBe('박지원');
    expect(parsed.totalMinutes).toBe(270);
    expect(parsed.headcount).toBe('1인');
    expect(parsed.retroReason).toBe('소급');
  });

  it('정본과 레거시 이름이 함께 있으면 정본이 이긴다', () => {
    const parsed = VoucherPaymentSchema.parse({ id: 'v', staffName: '정본', providerName: '레거시', totalMinutes: 60, usedHours: 9 });
    expect(parsed.staffName).toBe('정본');
    expect(parsed.totalMinutes).toBe(60);
  });

  it('업로드 시각은 createdAt 으로 읽는다', () => {
    expect(VoucherPaymentSchema.parse({ id: 'v', createdAt: '2026-10-07T00:00:00.000Z' }).createdAt)
      .toBe('2026-10-07T00:00:00.000Z');
  });

  it('빈 문서·객체가 아닌 값도 폴백으로 파싱된다 (렌더가 깨지지 않는다)', () => {
    const parsed = VoucherPaymentSchema.parse({ id: 'v4' });
    expect(parsed.beneficiaryName).toBe('');
    expect(parsed.amount).toBe(0);
    expect(parsed.totalMinutes).toBe(0);
    expect(VoucherPaymentSchema.safeParse(null).success).toBe(false);
  });
});
