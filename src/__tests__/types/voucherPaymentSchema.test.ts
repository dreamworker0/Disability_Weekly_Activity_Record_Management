/**
 * `VoucherPaymentSchema` 가 **실제로 저장된 문서**를 손실 없이 읽는가.
 *
 * ## 왜 이 테스트가 필요한가 (ADR-0003)
 *
 * 이 컬렉션에는 필드명이 어긋난 두 형상이 공존한다. 그런데 스키마의 모든 필드에는
 * `.catch()` 폴백이 있어, **스키마가 실제 데이터를 기술하지 못해도 파싱은 성공한다** —
 * 값만 조용히 빈 문자열·0 이 된다. 읽는 쪽에서는 "데이터가 없는 것" 과 구분되지 않는다.
 *
 * 2026-09-05 확인: 이 컬렉션에 쓰는 코드는 `saveVoucherRows` **하나**뿐이고
 * (`uploadVoucherPayments` 는 호출부가 없어 같은 날 제거했다), 그것은 엑셀 파서 산출물
 * (`VoucherRow`)을 그대로 펼쳐 저장한다. 즉 **저장된 문서의 필드명은 `VoucherRow` 쪽**이다.
 * 스키마에 그 이름들이 없으면 업로드 화면·통계가 빈 값을 보게 된다.
 *
 * 이름 통일은 저장된 문서 마이그레이션이 필요해 아직 하지 않았다. 그때까지 **양쪽 이름을
 * 모두 읽을 수 있어야 한다** — 그것을 여기서 고정한다.
 */
import { describe, expect, it } from 'vitest';
import { VoucherPaymentSchema } from '../../types/voucherPayment';

/** `saveVoucherRows` 가 실제로 저장하는 형상(엑셀 파서 산출물 + 서버 확정 필드). */
const STORED_BY_SAVE_VOUCHER_ROWS = {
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
  retroactiveReason: '',
  uploadedBy: '김관리',
};

describe('VoucherPaymentSchema — 저장된 형상을 손실 없이 읽는다', () => {
  it('saveVoucherRows 형상의 필드가 전부 살아남는다', () => {
    const parsed = VoucherPaymentSchema.parse(STORED_BY_SAVE_VOUCHER_ROWS);

    // 업로드 화면(VoucherListTable·VoucherDashboardWidgets)이 읽는 필드들
    expect(parsed.beneficiaryName).toBe('홍길동');
    expect(parsed.providerName).toBe('김지원');   // ← 스키마에 없으면 undefined 로 사라진다
    expect(parsed.serviceType).toBe('주간활동서비스');
    expect(parsed.paymentType).toBe('정상결제');
    expect(parsed.amount).toBe(45000);
    expect(parsed.usedHours).toBe(4.5);
    expect(parsed.startTime).toBe('10:00');
    expect(parsed.approvedAt).toBe('2026-09-03 10:00:00');
    // 파서 산출물에만 있는 필드들도 유지된다
    expect(parsed.businessType).toBe('주간활동');
    expect(parsed.targetPersonnel).toBe('2인');
  });

  it('정본 이름(staffName·totalMinutes)으로 저장된 문서도 읽는다', () => {
    // 언젠가 이름을 통일하면 그때 저장된 문서가 이 모양이 된다. 둘 다 읽혀야
    // 마이그레이션 중간 상태에서도 화면이 깨지지 않는다.
    const parsed = VoucherPaymentSchema.parse({
      id: 'v2', orgId: 'org-A', beneficiaryName: '김철수',
      staffName: '박지원', totalMinutes: 270, headcount: '1인', retroReason: '소급',
    });
    expect(parsed.staffName).toBe('박지원');
    expect(parsed.totalMinutes).toBe(270);
    expect(parsed.headcount).toBe('1인');
    expect(parsed.retroReason).toBe('소급');
  });

  it('활동기록 모달의 시간 계산이 두 형상 모두에서 성립한다', () => {
    // ActivityRecordModal.tsx: `Math.abs(v.totalMinutes || (v.usedHours ?? 0) * 60)`
    const minutesOf = (v: { totalMinutes?: number; usedHours?: number }) =>
      Math.abs(v.totalMinutes || (v.usedHours ?? 0) * 60);

    expect(minutesOf(VoucherPaymentSchema.parse(STORED_BY_SAVE_VOUCHER_ROWS))).toBe(270);
    expect(minutesOf(VoucherPaymentSchema.parse({ id: 'v3', totalMinutes: 270 }))).toBe(270);
  });

  it('빈 문서도 폴백으로 파싱된다 (렌더가 깨지지 않는다)', () => {
    const parsed = VoucherPaymentSchema.parse({ id: 'v4' });
    expect(parsed.beneficiaryName).toBe('');
    expect(parsed.amount).toBe(0);
  });
});
