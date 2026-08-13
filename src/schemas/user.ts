import { z } from 'zod';
import { Timestamp } from 'firebase/firestore';

import { timestampSchema } from './common';

export const userRoleSchema = z.enum(['employee', 'admin', 'superAdmin']);

export const userSchema = z.object({
    id: z.string().catch(''),
    uid: z.string().optional().catch(''),
    name: z.string().catch('-'),
    email: z.string().catch(''),
    role: userRoleSchema.catch('employee'),
    organizationId: z.string().nullable().catch(null),
    organizationStatus: z.string().optional().catch(''),
    theme: z.enum(['light', 'dark']).optional().catch(undefined),
    status: z.enum(['active', 'disabled', 'on_leave', 'resigned']).optional().catch('active'),
    photoURL: z.string().optional().catch(''),
    phone: z.string().optional().catch(''),
    position: z.string().optional().catch(''),
    department: z.string().optional().catch(''),
    providerId: z.string().optional().catch(''),
    leaveReason: z.string().optional().catch(''),
    welcomeDismissed: z.boolean().optional().catch(undefined),
    /** 마지막으로 확인한 업데이트 소식의 날짜(YYYY-MM-DD). 기기가 아니라 계정에 붙는다. */
    lastSeenReleaseDate: z.string().optional().catch(undefined),
    createdAt: timestampSchema.optional().catch(undefined),
    disabledAt: timestampSchema.optional().catch(undefined),
    onLeaveAt: timestampSchema.optional().catch(undefined),
    resignedAt: timestampSchema.optional().catch(undefined),
    promotedAt: timestampSchema.optional().catch(undefined),
    fcmToken: z.string().optional().catch(''),
});

export type UserSchemaType = z.infer<typeof userSchema>;

/**
 * listOrgMembers callable 응답의 멤버 1건.
 *
 * users 문서 전체가 아니라 **연락처를 뺀 로스터**다 — 규칙상 users 를 읽지 못하는
 * 직원(위임받아 관리자 화면을 쓰는 경우)에게 담당자 이름을 주기 위한 경로다.
 * 서버 응답도 외부 데이터이므로 여기서 safeParse 로 받는다(AI_RULES).
 */
export const orgMemberSummarySchema = z.object({
    id: z.string().catch(''),
    uid: z.string().optional().catch(''),
    name: z.string().catch('-'),
    role: userRoleSchema.catch('employee'),
    status: z.enum(['active', 'disabled', 'on_leave', 'resigned']).optional().catch('active'),
    disabledAtMs: z.number().nullable().optional().catch(null),
});

export type OrgMemberSummary = z.infer<typeof orgMemberSummarySchema>;
