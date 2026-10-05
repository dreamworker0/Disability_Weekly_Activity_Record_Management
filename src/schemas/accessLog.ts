import { z } from 'zod';
import { dateStringOrTimestamp } from './common';

/**
 * 접속기록(accessLogs) — 법정 보관 대상. 경로: organizations/{orgId}/accessLogs/{logId}
 *
 * 서버 트리거·callable·클라이언트 계측이 각각 다른 필드 조합으로 쓰기 때문에
 * **모든 필드에 폴백을 둔다.** 점검 화면은 무슨 일이 있어도 렌더돼야 한다 —
 * 로그 한 건이 깨졌다고 화면이 죽으면 점검 자체가 막힌다(고시 제8조 2항).
 *
 * 로그 본문에는 개인정보 '값'이 없다. 식별자(actorUid·subjectIds)까지만 담긴다.
 */
export const AccessLogSchema = z.object({
    id: z.string().catch(''),
    actorUid: z.string().catch(''),
    actorRole: z.string().catch(''),
    sessionId: z.string().nullish().catch(null),
    at: dateStringOrTimestamp.catch(''),
    yearMonth: z.string().catch(''),
    /** 'login' | 'logout' | 'loginDenied' | 'read' | 'export' | 'print' | 'create' | 'update' | 'delete' */
    action: z.string().catch(''),
    resource: z.string().catch(''),
    subjectIds: z.array(z.string()).catch([]),
    subjectCount: z.number().catch(0),
    screen: z.string().catch(''),
    queryCond: z.string().catch(''),
    changedFields: z.array(z.string()).catch([]),
    source: z.string().catch(''),
    /** 세션 로그(login·logout·loginDenied)에만 있다 */
    ip: z.string().catch(''),
    userAgent: z.string().catch(''),
    /** 접근권한 부여·변경·말소 기록 — 3년 보관 트랙(고시 제5조) */
    isPermissionChange: z.boolean().catch(false),
    denyReason: z.string().catch(''),
    /** 일괄 생성·삭제 요약 기록 — subjectCount 가 '사람 수'가 아니라 '문서 건수'다 */
    isBulk: z.boolean().catch(false),
});

export type AccessLog = z.infer<typeof AccessLogSchema>;

/**
 * 접속기록 점검의 **정상 패턴** — 관리자가 한 번 확인한 반복 징후(현재는 심야 접속만, 사람 단위).
 * 경로: organizations/{orgId}/auditKnownPatterns/{patternId}
 * 다음 달부터 그 사람의 심야 접속은 "새로 확인할 것"이 아니라 "이전에 확인한 패턴"으로 표시된다.
 * 등록자·시각이 남고, 관리자가 해제(삭제)할 수 있다. 내용 수정은 불가 — 바꾸려면 해제 후 다시 등록.
 */
export const AuditKnownPatternSchema = z.object({
    id: z.string().catch(''),
    kind: z.string().catch(''),
    actorUid: z.string().catch(''),
    note: z.string().catch(''),
    createdBy: z.string().catch(''),
    createdByName: z.string().catch(''),
    createdAt: dateStringOrTimestamp.catch(''),
});

export type AuditKnownPattern = z.infer<typeof AuditKnownPatternSchema>;

/**
 * 접속기록 점검 이력. 경로: organizations/{orgId}/auditReviews/{reviewId}
 *
 * **감사에서 실제로 요구받는 것은 로그가 아니라 "점검했다는 기록"이다.**
 * 누가·언제·어느 기간을 보고 무엇을 조치했는지 남긴다(고시 제8조 2항, 내부관리계획 7.4).
 */
export const AuditReviewSchema = z.object({
    id: z.string().catch(''),
    /** 점검 대상 월 'YYYY-MM' */
    targetYearMonth: z.string().catch(''),
    reviewedBy: z.string().catch(''),
    reviewedByName: z.string().catch(''),
    reviewedAt: dateStringOrTimestamp.catch(''),
    /** 점검 시점의 기록 건수·이상징후 건수 (사후에 로그가 파기돼도 점검 규모가 남는다) */
    logCount: z.number().catch(0),
    anomalyCount: z.number().catch(0),
    /** 점검 소견 */
    note: z.string().catch(''),
    /** 조치 내용 (없으면 '해당 없음') */
    actionTaken: z.string().catch(''),
});

export type AuditReview = z.infer<typeof AuditReviewSchema>;
