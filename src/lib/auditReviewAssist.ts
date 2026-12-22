/**
 * auditReviewAssist — 접속기록 월 점검을 "1분 작업"으로 만드는 보조 로직 (순수 함수).
 *
 * 점검 의무(고시 제8조 2항)는 그대로 두고 **반복 노동만 줄인다**:
 *  1. 정상 패턴 — 관리자가 한 번 확인한 심야 접속(사람 단위)은 다음 달부터 "새로 확인할 것"에서 빼고
 *     "이전에 확인한 패턴"으로 따로 보여 준다. 숨기지 않는다 — 건수는 그대로 집계·기록된다.
 *  2. 점검 초안 — 그달 숫자와 이상징후 내역으로 점검 소견 문장을 미리 만든다. 새로 확인할 것이
 *     있으면 그 자리에 채워 넣을 자리표시(CONFIRM_PLACEHOLDER)를 남겨, 확인 없이 저장되지 않게 한다.
 *
 * 정상 패턴은 **심야 접속만** 허용한다. 권한 변경·대량 반출·반복 거부는 건마다 확인해야 하는 성격이다.
 */
import type { AccessLog, AuditKnownPattern } from '../schemas/accessLog';
import { ANOMALY_LABEL, type AnomalyKind } from './accessLogReview';

/** 정상 패턴으로 등록할 수 있는 징후 */
export const PATTERN_KINDS: readonly AnomalyKind[] = ['nightAccess'];

/** 초안에서 관리자가 직접 채워야 하는 자리 — 이 문구가 남아 있으면 저장을 막는다 */
export const CONFIRM_PLACEHOLDER = '(확인 결과를 적어 주세요)';

const fmt = (n: number) => n.toLocaleString('ko-KR');

/** 이 로그의 징후가 전부 정상 패턴으로 설명되는가 */
export function isKnownAnomaly(log: AccessLog, kinds: AnomalyKind[] | undefined, patterns: AuditKnownPattern[]): boolean {
    if (!kinds || kinds.length === 0) return false;
    return kinds.every(kind =>
        PATTERN_KINDS.includes(kind) && patterns.some(p => p.kind === kind && p.actorUid === log.actorUid));
}

/** 징후 로그를 「새로 확인할 것」과 「이전에 확인한 패턴」으로 나눈다 */
export function splitAnomalies(
    logs: AccessLog[],
    anomalies: Map<string, AnomalyKind[]>,
    patterns: AuditKnownPattern[],
): { newIds: Set<string>; knownIds: Set<string> } {
    const newIds = new Set<string>();
    const knownIds = new Set<string>();
    for (const log of logs) {
        const kinds = anomalies.get(log.id);
        if (!kinds) continue;
        (isKnownAnomaly(log, kinds, patterns) ? knownIds : newIds).add(log.id);
    }
    return { newIds, knownIds };
}

/** 징후 하나를 사람별로 센다 (많은 순) */
export function countAnomalyByActor(
    logs: AccessLog[],
    anomalies: Map<string, AnomalyKind[]>,
    kind: AnomalyKind,
): { actorUid: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const log of logs) {
        if (anomalies.get(log.id)?.includes(kind)) counts.set(log.actorUid, (counts.get(log.actorUid) ?? 0) + 1);
    }
    return [...counts.entries()].map(([actorUid, count]) => ({ actorUid, count })).sort((a, b) => b.count - a.count);
}

export interface ReviewDraftInput {
    yearMonth: string;
    totalCount: number;
    logs: AccessLog[];
    anomalies: Map<string, AnomalyKind[]>;
    patterns: AuditKnownPattern[];
    nameOf: (uid: string) => string;
}

/**
 * 점검 소견 초안. 예)
 *   2026-10 접속기록 13,238건 점검. 심야 접속 259건 — 장예시 259건(정상 패턴: 야간 계획 작업).
 *   권한 변경 3건 — (확인 결과를 적어 주세요). 그 외 특이사항 없음.
 */
export function buildReviewDraft(input: ReviewDraftInput): { note: string; actionTaken: string; needsInput: boolean } {
    const { yearMonth, totalCount, logs, anomalies, patterns, nameOf } = input;
    const parts: string[] = [`${yearMonth} 접속기록 ${fmt(totalCount)}건 점검.`];
    let needsInput = false;

    const kinds = (Object.keys(ANOMALY_LABEL) as AnomalyKind[])
        .filter(kind => logs.some(l => anomalies.get(l.id)?.includes(kind)));

    if (kinds.length === 0) {
        parts.push('확인이 필요한 기록 없음. 이상 없음.');
        return { note: parts.join(' '), actionTaken: '해당 없음', needsInput: false };
    }

    for (const kind of kinds) {
        const byActor = countAnomalyByActor(logs, anomalies, kind);
        const total = byActor.reduce((s, a) => s + a.count, 0);
        const detail = byActor.map(({ actorUid, count }) => {
            const known = PATTERN_KINDS.includes(kind)
                ? patterns.find(p => p.kind === kind && p.actorUid === actorUid)
                : undefined;
            if (known) return `${nameOf(actorUid)} ${fmt(count)}건(정상 패턴: ${known.note})`;
            needsInput = true;
            return `${nameOf(actorUid)} ${fmt(count)}건 ${CONFIRM_PLACEHOLDER}`;
        });
        parts.push(`${ANOMALY_LABEL[kind]} ${fmt(total)}건 — ${detail.join(', ')}.`);
    }
    parts.push('그 외 특이사항 없음.');
    return { note: parts.join(' '), actionTaken: '해당 없음', needsInput };
}
