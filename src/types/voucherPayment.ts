import { z } from 'zod';
import { dateStringOrTimestamp } from '../schemas/common';

// 정본 필드 정의 (ADR-0003: voucherPayments 의 단일 진실).
// 모든 필드에 .catch 폴백 — createDocParser(safeParse) 전제 (AI_RULES.md Rule 1).
const VoucherPaymentFields = z.object({
  id: z.string().catch(''),
  orgId: z.string().catch(''),
  seq: z.coerce.number().catch(0),              // 순번
  approvedAt: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),  // 승인일시 'YYYY-MM-DD HH:mm:ss' (엑셀 시리얼 숫자 또는 문자열)
  paymentType: z.string().catch(''),      // 결제구분: '정상결제' | '소급결제' | '승인취소' 등
  businessType: z.string().catch(''),     // 사업유형
  serviceType: z.string().catch(''),      // 서비스유형: '주간활동' | '인정결제' 등
  beneficiaryName: z.string().catch(''),  // 대상자명
  headcount: z.string().catch(''),        // 대상자 인원 (예: '2인')
  staffName: z.string().catch(''),        // 제공인력명
  amount: z.coerce.number().catch(0),           // 총금액 (원)
  totalMinutes: z.coerce.number().catch(0),     // 총시간 (분, 취소 행은 음수 가능) — 시간 계산은 이 필드만 읽는다
  usedHours: z.coerce.number().catch(0).optional(), // 총시간 (시간 단위) — 레거시 문서 + 롤백 안전용으로 병행 저장
  startTime: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),  // 시작시간 (엑셀 시리얼 숫자 또는 문자열)
  endTime: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),    // 종료시간
  paymentMethod: z.string().catch(''),    // 결제방식 (예: '전용단말기')
  retroReason: z.string().nullish(), // 소급사유
  remarks: z.string().nullish(),     // (정상결제+소급결제)-승인취소-매입취소-인정결제 비고
  uploadedBy: z.string().catch(''),       // 업로더 표시명 (uid 아님)
  createdAt: dateStringOrTimestamp.catch(''),        // 업로드일시 (Timestamp/문자열 모두 허용)
  yearMonth: z.string().optional().catch(undefined), // 'YYYY-MM' (업로드 시 행별로 계산되어 저장됨)
});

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

function normalizeLegacyFields(raw: unknown): unknown {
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

export const VoucherPaymentSchema = z.preprocess(normalizeLegacyFields, VoucherPaymentFields);

/** 바우처 결제승인 타입 (엑셀 업로드 원본 컬럼과 동일) */
export type VoucherPayment = z.infer<typeof VoucherPaymentFields>;
