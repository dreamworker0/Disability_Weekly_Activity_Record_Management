// voucherPayments 레거시 문서 흡수 (ADR-0003).
// 외부 의존성이 없어야 한다 — 스키마(voucherPayment.ts)와 Node 스크립트
// (scripts/dedupe-voucher-payments.ts)가 같이 import 한다. 스키마 쪽은 Vite 전용 모듈
// (sentry 등)을 끌고 와 Node 에서 실행되지 않는다.

/**
 * 레거시 문서 필드명 → 정본 필드명 (정본: 레거시).
 *
 * 2026-10 이전 업로드(`saveVoucherRows` 가 파서 산출물을 그대로 펼쳐 저장)는 아래 레거시
 * 이름으로 남아 있다. 수년치라 마이그레이션 대신 **읽기에서 흡수**한다 — 새 업로드는 정본
 * 이름으로 저장되므로, 이 표는 레거시 문서가 남아 있는 한 지우지 않는다 (ADR-0003).
 */
const LEGACY_FIELD_ALIASES: Readonly<Record<string, string>> = {
  staffName: 'providerName',
  headcount: 'targetPersonnel',
  retroReason: 'retroactiveReason',
};

export function normalizeLegacyFields(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw;
  const doc: Record<string, unknown> = { ...raw };
  for (const [canonical, legacy] of Object.entries(LEGACY_FIELD_ALIASES)) {
    if (doc[canonical] === undefined && doc[legacy] !== undefined) doc[canonical] = doc[legacy];
  }
  // 레거시 문서에는 분 단위가 없고 시간 단위(usedHours)만 있다. 소비처가 totalMinutes 하나만
  // 읽도록 여기서 환산한다. usedHours 는 h+m/60 계산값이라 ×60 에 부동소수점 오차
  // (10분→9.999…)가 생기므로 정수 분으로 반올림한다.
  if (!Number(doc.totalMinutes) && Number(doc.usedHours)) {
    doc.totalMinutes = Math.round(Number(doc.usedHours) * 60);
  }
  return doc;
}
