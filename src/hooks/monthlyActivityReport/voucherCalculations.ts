import type { VoucherPayment } from '../../types/voucherPayment';

/**
 * 취소된 결제 행인지 판정한다. (승인취소 · 매입취소)
 *
 * 전자바우처 결제(승인/취소) 내역은 취소된 결제를 **원결제 행과 별도의 차감 행으로 내려주지
 * 않는다.** 그 결제 항목 한 행의 결제구분이 '승인취소'로 바뀌어 (화면에서는 취소선으로)
 * 그대로 남는다. 사회보장정보원 화면 합계도 그래서 "합계에는 취소건이 포함되지 않습니다"라며
 * 그 행을 **제외**한다.
 *
 * 따라서 취소 행은 **빼는 게 아니라 제외**해야 한다. 부호를 뒤집어 더하면(과거 동작)
 * 취소 금액·시간이 두 번 차감된다. (예: 4시간 승인취소 → 실제 176h 인데 172h 로 표시)
 */
export function isCancelledVoucher(v: { paymentType?: string | null }): boolean {
  return v.paymentType === '승인취소' || v.paymentType === '매입취소';
}

/** 바우처 결제 1건의 시간(시간 단위)을 결제구분 부호와 함께 계산한다. (테스트를 위해 export) */
export function computeVoucherHours(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소건은 합계에서 제외 (차감 아님)
  const baseMins = Math.abs(v.totalMinutes || ((v.usedHours ?? 0) * 60));
  const baseHours = baseMins / 60;
  let hours = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') hours += baseHours;
  if (v.serviceType === '인정결제') hours -= baseHours;
  return hours;
}

/**
 * 활동기록 대조용 '하루치 바우처 결제 시간(시간 단위)'을 계산한다. (테스트를 위해 export)
 *
 * computeVoucherHours 의 단순 부호 합산과 달리, 승인취소·매입취소를 **같은 금액(분)의
 * 정상/소급결제와 1:1로 짝지어 상쇄**한다. 짝이 없는 취소는 무시한다.
 *
 * 전자바우처는 한 결제의 '부분취소'가 아니라 항목 단위 '전액취소 후 재결제' 구조다. 따라서
 * 금액(분)이 다른 취소는 그 정상결제를 줄이는 게 아니라 **다른 라인아이템(예: 송영 결제)을
 * 취소**한 것이다. 그 라인아이템(송영 등)은 활동기록 시간에 포함되지 않으므로, 무관한
 * 주간활동 정상결제 시간에서 빼면 안 된다(단순 부호 합산의 거짓 '시간다름' 원인).
 *
 * 예) 6/2 정상결제 6.5h(390분) + 승인취소 0.5h(30분, 송영) → 30분과 같은 정상결제가 없어
 *     취소를 무시 → 6.5h (활동기록 6.5h와 일치). 단순 합산이면 6.0h 가 되어 거짓 불일치.
 * 예) 정상결제 150분 + 승인취소 150분(전액취소) → 짝 성립으로 둘 다 제거 → 0h (결제누락).
 *
 * 인정결제(serviceType)는 기존 부호 규칙(차감)을 그대로 따른다.
 */
export function computeVoucherComparisonHours(dayVouchers: VoucherPayment[]): number {
  const positiveMins: number[] = []; // 정상·소급(인정결제 제외) 결제 분
  const cancelMins: number[] = [];   // 승인·매입취소 분
  let acknowledgedAdj = 0;           // 인정결제 차감(기존 computeVoucherHours 동작 보존)
  for (const v of dayVouchers) {
    // 바우처 시간은 분 단위 정수 — usedHours*60 의 부동소수점 오차(예: 10분→9.999…)로
    // 짝짓기(=== 비교)가 어긋나지 않도록 정수 분으로 반올림한다.
    const mins = Math.round(Math.abs(v.totalMinutes || ((v.usedHours ?? 0) * 60)));
    if (v.serviceType === '인정결제') { acknowledgedAdj += computeVoucherHours(v); continue; }
    if (v.paymentType === '정상결제' || v.paymentType === '소급결제') positiveMins.push(mins);
    else if (v.paymentType === '승인취소' || v.paymentType === '매입취소') cancelMins.push(mins);
  }
  // 취소를 같은 분(分)의 정상/소급결제와 1:1로 짝지어 제거(짝 없으면 무시 — 다른 항목의 취소)
  for (const c of cancelMins) {
    const idx = positiveMins.findIndex(m => m === c);
    if (idx >= 0) positiveMins.splice(idx, 1);
  }
  return positiveMins.reduce((s, m) => s + m, 0) / 60 + acknowledgedAdj;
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
