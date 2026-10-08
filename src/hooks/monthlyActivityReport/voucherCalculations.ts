import type { VoucherPayment } from '../../types/voucherPayment';

/**
 * 취소된 결제 행인지 판정한다. (승인취소 · 매입취소)
 *
 * 전자바우처 결제(승인/취소) 내역은 취소된 결제를 **원결제 행과 별도의 차감 행으로 내려주지
 * 않는다.** 그 결제 항목 한 행의 결제구분이 '승인취소'로 바뀌어 (화면에서는 취소선으로)
 * 그대로 남는다 — 승인일시·순번·시간·금액(양수)이 원결제 그대로다. 재결제는 그 뒤에
 * 별도의 정상/소급결제 행으로 온다. 사회보장정보원 화면 합계도 그래서 "합계에는 취소건이
 * 포함되지 않습니다"라며 그 행을 **제외**한다. (2026-10 프로덕션 취소 행 8건 전수 확인 — ADR-0021)
 *
 * 따라서 취소 행은 **빼는 게 아니라 제외**해야 한다. 부호를 뒤집어 더하면(과거 동작)
 * 취소 금액·시간이 두 번 차감된다. (예: 4시간 승인취소 → 실제 176h 인데 172h 로 표시)
 * 취소 행을 같은 분의 정상/소급결제와 짝지어 함께 지우면(2026-06~10 대조 동작) 같은 분으로
 * 다시 결제한 재결제가 지워진다. (예: 승인취소 5.5h + 소급결제 5.5h → 실제 5.5h 인데 0h)
 */
export function isCancelledVoucher(v: { paymentType?: string | null }): boolean {
  return v.paymentType === '승인취소' || v.paymentType === '매입취소';
}

/** 바우처 결제 1건의 시간(시간 단위)을 결제구분 부호와 함께 계산한다. (테스트를 위해 export) */
export function computeVoucherHours(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소건은 합계에서 제외 (차감 아님)
  const baseMins = Math.abs(v.totalMinutes);
  const baseHours = baseMins / 60;
  let hours = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') hours += baseHours;
  if (v.serviceType === '인정결제') hours -= baseHours;
  return hours;
}

/**
 * 활동기록 대조용 '하루치 바우처 결제 시간(시간 단위)'을 계산한다. (테스트를 위해 export)
 *
 * 월 합계(aggregateBeneficiarySettlement)와 **같은 규칙** — computeVoucherHours 의 합이다.
 * 취소 행은 원결제 행 자체이므로 제외만 하고, 다른 행은 건드리지 않는다(isCancelledVoucher 참고).
 *
 * 예) 6/2 정상결제 6.5h + 승인취소 0.5h(송영) → 6.5h (취소 행 제외).
 * 예) 7/21 승인취소 5.5h + 소급결제 5.5h(재결제) → 5.5h. 예전 짝짓기는 둘 다 지워 0h(거짓 결제누락).
 *
 * 인정결제(serviceType)는 기존 부호 규칙(차감)을 그대로 따른다.
 */
export function computeVoucherComparisonHours(dayVouchers: VoucherPayment[]): number {
  return dayVouchers.reduce((s, v) => s + computeVoucherHours(v), 0);
}

/**
 * 바우처 결제 1건의 금액(원)을 결제구분 부호와 함께 계산한다.
 * computeVoucherHours 와 동일한 규칙(정상/소급 +, 취소 제외, 인정결제 −)을 적용해
 * 취소건은 합계에서 빠지고 인정결제는 차감되도록 한다. (raw 단순합이 아닌 결제 net)
 */
export function computeVoucherAmount(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소건은 합계에서 제외 (차감 아님)
  const base = Math.abs(v.amount || 0);
  let amt = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') amt += base;
  if (v.serviceType === '인정결제') amt -= base;
  return amt;
}

/** 당사자별 누적 결제 현황 (통계 화면 표시용) */
export interface BeneficiarySettlement {
  beneficiaryName: string;
  /** 누적 환산시간 (net, 소수 1자리) */
  convertedHours: number;
  /** 누적 총금액 (net, 원) */
  totalAmount: number;
  /** 해당 월의 기준시간(총 수급시간). 이름으로 당사자를 못 찾으면 null. (인정결제 기준 달성 판정용) */
  allottedHours?: number | null;
}

/**
 * 바우처 결제 배열을 당사자(대상자명)별로 묶어 누적 환산시간·총금액을 집계한다.
 * 바우처엔 beneficiaryId 가 없어 이름 기준으로 그룹핑하며, computeDiscrepancies 와
 * 동일하게 공백을 제거한 키로 묶는다(표기 차이 흡수). 표시는 첫 등장 원본 이름을 쓴다.
 * 정렬은 누적 총금액 내림차순.
 */
export function aggregateBeneficiarySettlement(vouchers: VoucherPayment[]): BeneficiarySettlement[] {
  const byKey = new Map<string, BeneficiarySettlement>();
  vouchers.forEach(v => {
    const name = String(v.beneficiaryName || '').trim();
    if (!name) return;
    const key = name.replace(/\s/g, '');
    const cur = byKey.get(key) ?? { beneficiaryName: name, convertedHours: 0, totalAmount: 0 };
    cur.convertedHours += computeVoucherHours(v);
    cur.totalAmount += computeVoucherAmount(v);
    byKey.set(key, cur);
  });
  return [...byKey.values()]
    .map(r => ({ ...r, convertedHours: Math.round(r.convertedHours * 10) / 10 }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
}
