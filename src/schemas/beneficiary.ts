import { z } from 'zod';
import { withCatchLog, dateStringOrTimestamp } from './common';

export const BeneficiaryHistorySchema = z.object({
  appliedYearMonth: z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM 형식이어야 합니다.").catch(withCatchLog('')),
  allottedHours: z.coerce.number().catch(withCatchLog<132>(132)),
  cityHours: z.coerce.number().optional().nullable().catch(withCatchLog(undefined)),
  /** 시비 그룹형태 이름 (설정의 그룹형태 label과 이름으로 연결). 시비 미신청 시 null/undefined. */
  cityGroupType: z.string().optional().nullable().catch(withCatchLog(undefined)),
  isActive: z.boolean().catch(withCatchLog(true)),
  updatedAt: z.string().catch(withCatchLog('')),
  reason: z.string().catch(withCatchLog(''))
});

export type BeneficiaryHistory = z.infer<typeof BeneficiaryHistorySchema>;

export const BeneficiarySchema = z.object({
  id: z.string().catch(withCatchLog('')),
  orgId: z.string().catch(withCatchLog('')),
  name: z.string().min(1, "이름은 필수입니다.").catch(withCatchLog('이름 없음')),
  birthDate: dateStringOrTimestamp.catch(withCatchLog('')),
  gender: z.string().catch(withCatchLog<'남'>('남')),
  allottedHours: z.coerce.number().catch(withCatchLog<132>(132)),
  cityHours: z.coerce.number().optional().nullable().catch(withCatchLog(undefined)),
  /** 최신 시비 그룹형태 이름 캐시 (이력 우선, 상세/통계 표시용) */
  cityGroupType: z.string().optional().nullable().catch(withCatchLog(undefined)),
  disabilityType: z.string().catch(withCatchLog('')),
  group: z.string().optional().catch(withCatchLog(undefined)),
  emoji: z.string().optional().catch(withCatchLog(undefined)),
  note: z.string().optional().catch(withCatchLog(undefined)),
  registrationDate: dateStringOrTimestamp.optional().or(z.literal('')).catch(withCatchLog('')),
  isActive: z.boolean().catch(withCatchLog(true)),
  assignedStaffUids: z.array(z.string()).optional().catch(withCatchLog<string[]>([])),
  history: z.array(BeneficiaryHistorySchema).optional().catch(withCatchLog<BeneficiaryHistory[]>([])),
  createdAt: dateStringOrTimestamp.catch(withCatchLog('')),
  updatedAt: dateStringOrTimestamp.catch(withCatchLog(''))
});

/** 이용자(수급자) 타입 */
export type Beneficiary = z.infer<typeof BeneficiarySchema>;

export const BeneficiaryFormDataSchema = BeneficiarySchema.omit({
  id: true,
  orgId: true,
  createdAt: true,
  updatedAt: true
});

export type BeneficiaryFormData = z.infer<typeof BeneficiaryFormDataSchema>;

export const BeneficiaryBasicFormDataSchema = BeneficiarySchema.pick({
  name: true,
  birthDate: true,
  gender: true,
  disabilityType: true,
  emoji: true,
  note: true
});

export type BeneficiaryBasicFormData = z.infer<typeof BeneficiaryBasicFormDataSchema>;

export const BeneficiaryAdditionalFormDataSchema = BeneficiarySchema.pick({
  allottedHours: true,
  cityHours: true,
  cityGroupType: true,
  isActive: true,
  registrationDate: true
}).extend({
  appliedYearMonth: z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM 형식이어야 합니다."),
  changeReason: z.string().min(1, "변경 사유를 입력해주세요.")
});

export type BeneficiaryAdditionalFormData = z.infer<typeof BeneficiaryAdditionalFormDataSchema>;

