import { z } from 'zod';
import { dateStringOrTimestamp } from '../schemas/common';

export const VoucherPaymentSchema = z.object({
  id: z.string().catch(''),
  orgId: z.string().catch(''),
  seq: z.coerce.number().catch(0),              // 순번
  approvedAt: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),  // 승인일시 'YYYY-MM-DD HH:mm:ss' (엑셀 시리얼 숫자 또는 문자열)
  paymentType: z.string().catch(''),      // 결제구분: '정상결제' | '소급결제' | '승인취소' 등
  serviceType: z.string().catch(''),      // 사업유형
  beneficiaryName: z.string().catch(''),  // 대상자명
  headcount: z.string().catch(''),        // 대상자 인원 (예: '2인')
  staffName: z.string().catch(''),        // 제공인력명
  amount: z.coerce.number().catch(0),           // 총금액 (원)
  totalMinutes: z.coerce.number().catch(0),     // 총시간 (분)
  usedHours: z.coerce.number().catch(0).optional(), // 구버전 호환용 (시간 단위)
  startTime: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),  // 시작시간 (엑셀 시리얼 숫자 또는 문자열)
  endTime: z.union([z.string(), z.number()]).transform(v => String(v)).catch(''),    // 종료시간
  paymentMethod: z.string().catch(''),    // 결제방식 (예: '전용단말기')
  retroReason: z.string().nullish(), // 소급사유
  remarks: z.string().nullish(),     // (정상결제+소급결제)-승인취소-매입취소-인정결제 비고

  // ── 엑셀 업로드가 실제로 저장하는 필드명 (ADR-0003) ──────────────────────
  // 이 컬렉션에 쓰는 코드는 `saveVoucherRows` **하나**뿐이고, 그것은 파서 산출물
  // (`VoucherRow`)을 그대로 펼쳐 저장한다. 그래서 저장된 문서의 필드명은 위쪽 정본이
  // 아니라 아래 이름들이다. 스키마가 실제 데이터를 기술하지 않으면 `.catch` 폴백이
  // 조용히 빈 값을 내주고, 읽는 쪽은 데이터가 없는 것으로 오해한다.
  //
  // ⚠️ 이름 통일은 저장된 문서 마이그레이션이 필요해 아직 하지 않았다(ADR-0003 참고).
  //    지금은 **양쪽 다 선언**해 어느 쪽으로 저장된 문서든 손실 없이 읽는다.
  providerName: z.string().optional().catch(undefined),        // = staffName
  businessType: z.string().optional().catch(undefined),        // 사업구분(정본에 대응 필드 없음)
  targetPersonnel: z.string().optional().catch(undefined),     // = headcount
  retroactiveReason: z.string().optional().catch(undefined),   // = retroReason
  uploadedBy: z.string().catch(''),       // uid
  uploadedAt: dateStringOrTimestamp.catch(''),       // 업로드일시 (Timestamp/문자열 모두 허용)
  yearMonth: z.string().optional().catch(undefined), // 'YYYY-MM' (업로드 시 행별로 계산되어 저장됨)
});

/** 바우처 결제승인 타입 (엑셀 업로드 원본 컬럼과 동일) */
export type VoucherPayment = z.infer<typeof VoucherPaymentSchema>;

export const VoucherPaymentRowSchema = VoucherPaymentSchema.omit({
  id: true,
  orgId: true,
  uploadedBy: true,
  uploadedAt: true,
});

export type VoucherPaymentRow = z.infer<typeof VoucherPaymentRowSchema>;
