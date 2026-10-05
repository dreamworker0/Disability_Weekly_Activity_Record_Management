/**
 * Firestore — 접속기록(accessLogs) 조회 + 점검 이력(auditReviews) 기록.
 * 경로: organizations/{orgId}/accessLogs · organizations/{orgId}/auditReviews
 *
 * **기록은 여기서 만들지 않는다.** 접속기록 쓰기는 서버 트리거·callable(`recordAuditSession`)과
 * 클라이언트 계측(`src/lib/auditLog.ts`)이 담당하고, 이 파일은 **점검(읽기)** 만 맡는다.
 * 보안 규칙상 기관 admin·superAdmin 만 읽을 수 있다 — 로그도 개인정보다.
 */
import { addDoc, collection, deleteDoc, doc, getCountFromServer, getDocs, query, serverTimestamp, where } from 'firebase/firestore';
import { db } from '../firebase';
import { logger } from '../logger';
import {
    AccessLogSchema, AuditKnownPatternSchema, AuditReviewSchema,
    type AccessLog, type AuditKnownPattern, type AuditReview,
} from '../../schemas/accessLog';
import { fromFirestore } from '../../schemas/common';

/** 월 접속기록 조회 결과 */
export interface MonthlyAccessLogs {
    logs: AccessLog[];
    /** 그 달 접속기록 총 건수 (제외분 포함) */
    totalCount: number;
    /** 목록에서 뺀 「테마 설정 자동 저장」 기록 수 — 0 이면 제외 없이 전수 */
    excludedThemeCount: number;
}

/** 테마만 바뀐 users 쓰기 로그의 changedFields — 배열 전체가 정확히 이 값이어야 한다 */
const THEME_ONLY_FIELDS = ['theme'];
/** 테마 기록이 이보다 적으면 거르지 않고 전부 읽는다 (쿼리 3번보다 그냥 읽는 게 낫다) */
const THEME_EXCLUDE_MIN = 1000;
/**
 * 건수를 센 **뒤** 읽기까지의 사이에 새로 쓰인 것으로 볼 수 있는 초과분의 상한.
 * 진행 중인 달은 이 화면을 여는 동안에도 기록이 쌓인다(세션·열람 기록) — 2026-10-05 실측 +3.
 * 넉넉히 잡되, 누락을 가릴 수 있는 창이므로 크게 잡지 않는다(아래 판정 주석 참고).
 */
const CONCURRENT_WRITE_SLACK = 100;

const byNewest = (a: AccessLog, b: AccessLog) => (b.at || '').localeCompare(a.at || '');

async function readAll(orgId: string, yearMonth: string): Promise<AccessLog[]> {
    const snap = await getDocs(query(
        collection(db, 'organizations', orgId, 'accessLogs'),
        where('yearMonth', '==', yearMonth),
    ));
    return snap.docs.map(d => fromFirestore(d, AccessLogSchema));
}

/**
 * 한 달치 접속기록을 최신순으로 가져온다.
 *
 * 월 단위로 통째로 읽는다 — 점검은 **전수 확인**이 목적이라 페이지네이션하면
 * 이상징후 집계가 표본 통계가 돼 버린다. 복합 색인을 피하려고 정렬은 클라이언트에서 한다
 * (programChangeLogs 와 같은 관례).
 *
 * **예외 하나 — 테마 설정 자동 저장.** 2026-09 테마 동기화 버그로 한 계정이 `users.theme` 만 바꾼
 * 기록을 8만 건 넘게 남겼다(현재 트리거는 이 변경을 기록하지 않는다). 법정 보관 대상이라 지울 수 없고,
 * 그대로 읽으면 그 달 화면이 열리지 않는다. 그래서 이런 기록이 많은 달만 서버에서 걸러 읽는다:
 *  - A: changedFields != ['theme']  — 트리거·세션 기록 (항상 changedFields 를 쓴다)
 *  - B: source == 'client'          — 클라이언트 계측 기록 (changedFields 를 쓰지 않아 A 에서 빠진다)
 * 그리고 **A∪B + 제외 건수 == 총 건수** 일 때만 이 결과를 믿는다. 어떤 기록이 두 쿼리 모두에서
 * 빠지는 모양으로 새로 생기면 숫자가 어긋나고, 그때는 조용히 누락하지 않고 전부 읽는다.
 *
 * 단 **읽은 쪽이 더 많은 것은 누락이 아니다.** 건수 집계와 읽기는 원자적이지 않아, 진행 중인 달은
 * 그 사이 새 기록이 A·B 에 섞여 들어온다(2026-10-05 Sentry 13: `1543+11703≠13243`, 다시 세면
 * 정확히 일치). 이걸 불일치로 보면 매번 그 달 전체(1만 건 이상)를 다시 읽는다. 그래서
 * 「총 건수 ≤ A∪B + 제외 ≤ 총 건수 + 여유」면 믿는다. 누락은 언제나 **모자라는** 쪽으로 나타나고,
 * 동시 쓰기가 그 부족분을 우연히 메워 가릴 수 있는 폭은 여유(CONCURRENT_WRITE_SLACK)로 묶인다 —
 * 새 모양의 기록은 계속 쌓이므로 곧 그 폭을 넘어 드러난다. 끝난 달은 숫자가 움직이지 않는다.
 */
export async function getAccessLogsByMonth(orgId: string, yearMonth: string): Promise<MonthlyAccessLogs> {
    const col = collection(db, 'organizations', orgId, 'accessLogs');
    const monthQ = where('yearMonth', '==', yearMonth);

    let totalCount = 0;
    let themeCount = 0;
    try {
        const [total, theme] = await Promise.all([
            getCountFromServer(query(col, monthQ)),
            getCountFromServer(query(col, monthQ, where('changedFields', '==', THEME_ONLY_FIELDS))),
        ]);
        totalCount = total.data().count;
        themeCount = theme.data().count;
    } catch (err) {
        logger.warn('[accessLogs] 건수 집계 실패 — 전부 읽는다', err);
    }

    if (themeCount >= THEME_EXCLUDE_MIN) {
        try {
            const [a, b] = await Promise.all([
                getDocs(query(col, monthQ, where('changedFields', '!=', THEME_ONLY_FIELDS))),
                getDocs(query(col, monthQ, where('source', '==', 'client'))),
            ]);
            const merged = new Map<string, AccessLog>();
            for (const d of [...a.docs, ...b.docs]) merged.set(d.id, fromFirestore(d, AccessLogSchema));
            const readCount = merged.size + themeCount;
            if (readCount >= totalCount && readCount - totalCount <= CONCURRENT_WRITE_SLACK) {
                return {
                    logs: [...merged.values()].sort(byNewest),
                    // 집계 뒤에 들어온 기록까지 목록에 있으므로 화면 숫자도 읽은 쪽에 맞춘다.
                    totalCount: readCount,
                    excludedThemeCount: themeCount,
                };
            }
            logger.warn(`[accessLogs] 건수 불일치(${merged.size}+${themeCount}≠${totalCount}) — 전부 읽는다`);
        } catch (err) {
            // 색인 생성 전 등 — 느려도 전부 읽는 쪽이 맞다
            logger.warn('[accessLogs] 걸러 읽기 실패 — 전부 읽는다', err);
        }
    }

    const logs = (await readAll(orgId, yearMonth)).sort(byNewest);
    return { logs, totalCount: logs.length, excludedThemeCount: 0 };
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

export interface AuditKnownPatternInput {
    kind: string;
    actorUid: string;
    note: string;
    createdBy: string;
    createdByName: string;
}

/** 점검의 정상 패턴 전체 — 기관당 몇 건이라 통째로 읽는다 */
export async function getKnownPatterns(orgId: string): Promise<AuditKnownPattern[]> {
    const snap = await getDocs(collection(db, 'organizations', orgId, 'auditKnownPatterns'));
    return snap.docs.map(d => fromFirestore(d, AuditKnownPatternSchema));
}

/** 정상 패턴 등록. 규칙상 기관 admin 만, 등록자는 본인으로 고정된다 */
export async function addKnownPattern(orgId: string, input: AuditKnownPatternInput): Promise<void> {
    await addDoc(collection(db, 'organizations', orgId, 'auditKnownPatterns'), {
        ...input,
        createdAt: serverTimestamp(),
    });
}

/** 정상 패턴 해제 — 그다음부터 그 사람의 징후는 다시 "새로 확인할 것"이 된다 */
export async function deleteKnownPattern(orgId: string, patternId: string): Promise<void> {
    await deleteDoc(doc(db, 'organizations', orgId, 'auditKnownPatterns', patternId));
}
