/**
 * Firestore — 접속기록(accessLogs) 조회 + 점검 이력(auditReviews) 기록.
 * 경로: organizations/{orgId}/accessLogs · organizations/{orgId}/auditReviews
 *
 * **기록은 여기서 만들지 않는다.** 접속기록 쓰기는 서버 트리거·callable(`recordAuditSession`)과
 * 클라이언트 계측(`src/lib/auditLog.ts`)이 담당하고, 이 파일은 **점검(읽기)** 만 맡는다.
 * 보안 규칙상 기관 admin·superAdmin 만 읽을 수 있다 — 로그도 개인정보다.
 */
import { addDoc, collection, getDocs, query, serverTimestamp, where } from 'firebase/firestore';
import { db } from '../firebase';
import { AccessLogSchema, AuditReviewSchema, type AccessLog, type AuditReview } from '../../schemas/accessLog';
import { fromFirestore } from '../../schemas/common';

/**
 * 한 달치 접속기록을 최신순으로 가져온다.
 *
 * 월 단위로 통째로 읽는다 — 점검은 **전수 확인**이 목적이라 페이지네이션하면
 * 이상징후 집계가 표본 통계가 돼 버린다. 복합 색인을 피하려고 정렬은 클라이언트에서 한다
 * (programChangeLogs 와 같은 관례).
 */
export async function getAccessLogsByMonth(orgId: string, yearMonth: string): Promise<AccessLog[]> {
    const q = query(
        collection(db, 'organizations', orgId, 'accessLogs'),
        where('yearMonth', '==', yearMonth),
    );
    const snap = await getDocs(q);
    return snap.docs
        .map(d => fromFirestore(d, AccessLogSchema))
        .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

export interface AuditReviewInput {
    targetYearMonth: string;
    reviewedBy: string;
    reviewedByName: string;
    logCount: number;
    anomalyCount: number;
    note: string;
    actionTaken: string;
}

/**
 * 점검 이력 1건 기록. 규칙상 **수정·삭제할 수 없다** — 점검 기록을 나중에 손보면
 * 점검 자체의 증거력이 사라진다. 시각은 서버가 찍는다(규칙이 request.time 과 대조).
 */
export async function addAuditReview(orgId: string, input: AuditReviewInput): Promise<void> {
    await addDoc(collection(db, 'organizations', orgId, 'auditReviews'), {
        ...input,
        reviewedAt: serverTimestamp(),
    });
}

/** 점검 이력 전체 (최신순) — 건수가 적어(월 1회) 전체를 읽어도 부담이 없다 */
export async function getAuditReviews(orgId: string): Promise<AuditReview[]> {
    const snap = await getDocs(collection(db, 'organizations', orgId, 'auditReviews'));
    return snap.docs
        .map(d => fromFirestore(d, AuditReviewSchema))
        .sort((a, b) => (b.reviewedAt || '').localeCompare(a.reviewedAt || ''));
}
