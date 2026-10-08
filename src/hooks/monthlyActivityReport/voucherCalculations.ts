import type { VoucherPayment } from '../../types/voucherPayment';
import { resolveVoucherServiceDate } from '../../utils/voucherParserUtils';

/**
 * 취소된 결제 행인지 판정한다. (승인취소 · 매입취소)
 *
 * 취소 행 자체는 **어느 합계에도 더하지도 빼지도 않는다.** 부호를 뒤집어 더하면(2026-08 이전
 * 동작) 취소분이 두 번 차감된다. 취소가 무효로 만든 **원결제 행**을 함께 걷어내는 일은
 * `selectCountedVouchers` 가 한다 — 행 단위 계산(computeVoucherHours 등)만으로는 짝을 볼 수 없다.
 */
export function isCancelledVoucher(v: { paymentType?: string | null }): boolean {
  return v.paymentType === '승인취소' || v.paymentType === '매입취소';
}

/** 바우처 결제 1건의 시간(시간 단위)을 결제구분 부호와 함께 계산한다. (테스트를 위해 export) */
export function computeVoucherHours(v: VoucherPayment): number {
  if (isCancelledVoucher(v)) return 0; // 취소 행은 합계에서 제외 (차감 아님 — 원결제는 짝짓기가 걷어낸다)
  const baseMins = Math.abs(v.totalMinutes);
  const baseHours = baseMins / 60;
  let hours = 0;
  if (v.paymentType === '정상결제' || v.paymentType === '소급결제') hours += baseHours;
  if (v.serviceType === '인정결제') hours -= baseHours;
  return hours;
}

/** 짝짓기 비교용 정수 분. 소수가 섞인 totalMinutes 가 들어와도 === 비교가 어긋나지 않게 반올림한다. */
const pairingMinutes = (v: VoucherPayment) => Math.round(Math.abs(v.totalMinutes));

/**
 * 한 묶음(같은 이용자·같은 서비스일) 안에서 취소 행과, 그 취소가 무효로 만든 원결제 행을
 * 걷어내고 **합계에 넣을 행만** 입력 순서대로 돌려준다.
 *
 * 규칙 — 승인취소·매입취소 1건을 **같은 분(分)의 정상/소급결제 1건과 1:1로 짝지어 둘 다 제거**한다.
 * - 같은 분 후보가 여럿이면 금액(절대값)까지 같은 행을 먼저 고른다 — 시간은 어느 쪽을 골라도
 *   같지만 금액은 단가(인원 구분 등)에 따라 다를 수 있다.
 * - 짝이 없는 취소는 그냥 제외한다. 금액(분)이 다른 취소는 그 정상결제를 줄이는 게 아니라
 *   다른 라인아이템(예: 송영 결제)을 취소한 것이다 — 무관한 주간활동 결제를 깎으면 안 된다.
 * - 인정결제(serviceType)는 짝짓기에 참여하지 않고 행 단위 부호 규칙(차감)을 그대로 따른다.
 *
 * 전자바우처는 한 결제의 부분취소가 아니라 항목 단위 '전액취소 후 재결제' 구조다.
 * 취소된 원결제가 정상결제 행으로 남고 승인취소 행이 따로 붙어 내려오면(예: 정상 360 →
 * 승인취소 −360 → 재결제 정상 360) 취소 행만 제외해서는 원결제가 합계에 남아 12h 가 된다.
 * 원결제 자리에 결제구분만 '승인취소'로 바뀌어 남는 형태(2026-06 김종호 06-29)는 짝이 없어
 * 취소 행만 빠진다 — 두 형태 모두 같은 규칙으로 맞는다. 배경·한계는 ADR-0021.
 */
function pairOffCancellations<T extends VoucherPayment>(group: T[]): T[] {
  const dropped = new Set<T>();
  for (const c of group) {
    if (!isCancelledVoucher(c)) continue;
    dropped.add(c);
    if (c.serviceType === '인정결제') continue;
    const mins = pairingMinutes(c);
    const candidates = group.filter(p =>
      !dropped.has(p) && p.serviceType !== '인정결제'
      && (p.paymentType === '정상결제' || p.paymentType === '소급결제')
      && pairingMinutes(p) === mins);
    const partner = candidates.find(p => Math.abs(p.amount || 0) === Math.abs(c.amount || 0)) ?? candidates[0];
    if (partner) dropped.add(partner);
  }
  return group.filter(v => !dropped.has(v));
}

/**
 * 월·기간 합계에 넣을 바우처 행만 고른다 — 취소 행과, 그 취소가 무효로 만든 원결제 행을 뺀다.
 *
 * 짝짓기는 활동기록 대조(computeVoucherComparisonHours)와 같은 규칙이며, 같은 단위로 묶는다:
 * 대상자명(공백 제거) × 서비스일자(P열 시작시간 — resolveVoucherServiceDate). 서비스일자를
 * 못 구한 행은 그 이용자의 '날짜 없음' 묶음끼리 짝짓는다(합계에서 빠뜨리지 않는다).
 * 입력 순서는 보존한다.
 */
export function selectCountedVouchers<T extends VoucherPayment>(vouchers: T[]): T[] {
  if (!vouchers.some(isCancelledVoucher)) return vouchers;
  const groups = new Map<string, T[]>();
  vouchers.forEach(v => {
    const key = `${String(v.beneficiaryName || '').replace(/\s/g, '')}|${resolveVoucherServiceDate(v.startTime, v.approvedAt)}`;
    const arr = groups.get(key);
    if (arr) arr.push(v); else groups.set(key, [v]);
  });
  const counted = new Set<T>();
  groups.forEach(g => pairOffCancellations(g).forEach(v => counted.add(v)));
  return vouchers.filter(v => counted.has(v));
}

/**
 * 활동기록 대조용 '하루치 바우처 결제 시간(시간 단위)'을 계산한다. (테스트를 위해 export)
 *
 * 취소 짝짓기 규칙은 pairOffCancellations 참고 — 월 합계(selectCountedVouchers)와 같은 규칙이라
 * 하루치 대조와 월 정산 합계가 어긋나지 않는다.
 *
 * 예) 6/2 정상결제 6.5h(390분) + 승인취소 0.5h(30분, 송영) → 30분과 같은 정상결제가 없어
 *     취소를 무시 → 6.5h (활동기록 6.5h와 일치). 단순 합산이면 6.0h 가 되어 거짓 불일치.
 * 예) 정상결제 150분 + 승인취소 150분(전액취소) → 짝 성립으로 둘 다 제거 → 0h (결제누락).
 */
export function computeVoucherComparisonHours(dayVouchers: VoucherPayment[]): number {
  return pairOffCancellations(dayVouchers).reduce((s, v) => s + computeVoucherHours(v), 0);
}

/**
 * 바우처 결제 1건의 금액(원)을 결제구분 부호와 함께 계산한다.
 * computeVoucherHours 와 동일한 규칙(정상/소급 +, 취소 제외, 인정결제 −)을 적용해
 * 취소건은 합계에서 빠지고 인정결제는 차감되도록 한다. (raw 단순합이 아닌 결제 net)
 * 취소된 원결제 행은 이 함수가 아니라 selectCountedVouchers 가 미리 걷어낸다.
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
 * 취소 행과 그 취소가 무효로 만든 원결제 행은 활동기록 대조와 같은 짝짓기 규칙으로
 * 뺀다(selectCountedVouchers) — 하루치 대조 합계와 월 정산 합계가 같은 결제를 센다.
 * 정렬은 누적 총금액 내림차순.
 */
export function aggregateBeneficiarySettlement(vouchers: VoucherPayment[]): BeneficiarySettlement[] {
  const byKey = new Map<string, BeneficiarySettlement>();
  selectCountedVouchers(vouchers).forEach(v => {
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
