import { z } from 'zod';

// 읽기(fromDoc) 안전 파싱용 — 모든 필드에 .catch 폴백을 두어 렌더 크래시를 방지한다.
// 활동계획·반편성의 기초 데이터이므로 누락/오염 시에도 빈 값으로 폴백한다.
export const ClassMatchingSchema = z.object({
  id: z.string().catch(''),
  organizationId: z.string().catch(''),
  yearMonth: z.string().catch(''),     // 'YYYY-MM'
  group: z.string().catch(''),
  beneficiaryId: z.string().catch(''),
  staffId: z.string().catch(''),       // 하위 호환용 (첫 번째 담당인력)
  staffIds: z.array(z.string()).optional().catch(undefined),   // 복수 담당인력 목록
  staffNameOverride: z.string().optional().catch(undefined),   // 미등록(퇴사 등) 담당자 이름 — 등록 직원이 없을 때 출력 담당자명으로 사용
  reasonForReducedHours: z.string().optional().catch(undefined),
  authorName: z.string().optional().catch(undefined),
  createdAt: z.string().optional().catch(undefined),
});

/** 월별 반 배정 */
export type ClassMatching = z.infer<typeof ClassMatchingSchema>;
