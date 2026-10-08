import type { VoucherPayment } from '../types/voucherPayment';

/**
 * 결제 내용 필드 — 이 값들이 전부 같으면 같은 결제 행이다.
 * 업로드 메타(`id`·`createdAt`·`uploadedBy`·감사 배치 마커)는 비교하지 않는다.
 */
const FINGERPRINT_FIELDS = [
  'orgId', 'yearMonth', 'seq', 'approvedAt', 'paymentType', 'businessType', 'serviceType',
  'beneficiaryName', 'headcount', 'staffName', 'amount', 'totalMinutes', 'startTime', 'endTime',
  'paymentMethod', 'retroReason',
] as const satisfies readonly (keyof VoucherPayment)[];

/**
 * 바우처 결제 1행의 내용 지문. 같은 엑셀을 두 번 올렸는지 가리는 데 쓴다.
 *
 * 레거시 필드명·`usedHours` 환산이 **정본으로 접힌 값**을 받는다 — 스키마(`VoucherPaymentSchema`)를
 * 거친 값이나 `normalizeLegacyFields` 를 거친 원본 문서. 그래야 예전 업로드와 새 업로드를 같은
 * 기준으로 비교한다(ADR-0003). 값은 모두 문자열로 바꿔 비교하므로 숫자·숫자 문자열 차이(`3`·`'3'`)와
 * 값 없음(`undefined`·`null`·`''`)은 같게 본다.
 *
 * 업로드 중복 차단(`saveVoucherRows`)과 정리 스크립트(`scripts/dedupe-voucher-payments.ts`)가
 * 이 함수 하나를 같이 쓴다.
 */
export function voucherFingerprint(v: object): string {
  return JSON.stringify(FINGERPRINT_FIELDS.map(f => {
    const raw: unknown = Reflect.get(v, f);
    return raw === undefined || raw === null ? '' : String(raw);
  }));
}
