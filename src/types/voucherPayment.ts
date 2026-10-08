import { z } from 'zod';
import { dateStringOrTimestamp } from '../schemas/common';
import { normalizeLegacyFields } from './voucherPaymentLegacy';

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

// 레거시 필드명·usedHours 흡수는 voucherPaymentLegacy.ts — 의존성 없는 모듈이라 Node 스크립트도 같이 쓴다.
export const VoucherPaymentSchema = z.preprocess(normalizeLegacyFields, VoucherPaymentFields);

/** 바우처 결제승인 타입 (엑셀 업로드 원본 컬럼과 동일) */
export type VoucherPayment = z.infer<typeof VoucherPaymentFields>;
