/**
 * accessLogReview — 접속기록 점검 보조 로직 (순수 함수).
 *
 * 고시 제8조 2항은 접속기록을 **점검**하라고 요구한다. 수천 건을 눈으로 훑는 것은 점검이 아니라
 * 점검한 척이므로, 내부관리계획 7.4가 정한 네 가지를 기계가 먼저 골라낸다:
 * 심야 접속 · 대량 다운로드 · 반복 접속 거부 · 접근권한 변경.
 *
 * 임계값은 "의심스럽다"가 아니라 **"확인하고 넘어가야 한다"** 수준으로 낮게 잡았다.
 * 너무 높으면 아무것도 안 걸려 점검이 형식이 되고, 너무 낮으면 전건이 걸려 같은 결과가 된다.
 */
import type { AccessLog } from '../schemas/accessLog';

export type AnomalyKind = 'nightAccess' | 'bulkDownload' | 'repeatedDenial' | 'permissionChange';

export const ANOMALY_LABEL: Record<AnomalyKind, string> = {
    nightAccess: '심야 접속',
    bulkDownload: '대량 반출',
    repeatedDenial: '반복 접속 거부',
    permissionChange: '권한 변경',
};

export const ANOMALY_HINT: Record<AnomalyKind, string> = {
    nightAccess: '업무시간 외(00~06시) 접속입니다. 사유를 확인하세요.',
    bulkDownload: '많은 인원의 개인정보가 파일로 반출됐습니다. 목적과 파기 여부를 확인하세요.',
    repeatedDenial: '같은 계정의 접속 거부가 반복됐습니다. 계정 도용 시도를 의심할 수 있습니다.',
    permissionChange: '접근권한이 바뀌었습니다. 승인된 변경인지 확인하세요(3년 보관 대상).',
};

/** 업무시간 외로 보는 구간 (KST) — 00시 이상 06시 미만 */
const NIGHT_FROM_HOUR = 0;
const NIGHT_TO_HOUR = 6;
/** 한 번의 반출에 담긴 정보주체 수가 이 이상이면 대량 반출 */
const BULK_SUBJECT_THRESHOLD = 30;
/** 같은 사람이 하루에 이만큼 반출하면 대량 반출 */
const DAILY_EXPORT_THRESHOLD = 10;
/** 같은 사람의 접속 거부가 이만큼 반복되면 이상징후 */
const DENIAL_THRESHOLD = 3;

const EXPORT_ACTIONS = new Set(['export', 'print']);

/** ISO 문자열 → KST 시(0~23). 파싱 불가면 -1 (판정에서 제외) */
export function kstHour(iso: string): number {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return -1;
    return new Date(ms + 9 * 60 * 60 * 1000).getUTCHours();
}

/** ISO 문자열 → KST 날짜 'YYYY-MM-DD'. 파싱 불가면 '' */
export function kstDate(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '';
    return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 로그별 이상징후 판정. 반환은 `로그 ID → 징후 목록`.
 * 한 건이 여러 징후에 걸릴 수 있다(예: 심야에 대량 반출).
 */
export function detectAnomalies(logs: AccessLog[]): Map<string, AnomalyKind[]> {
    const result = new Map<string, AnomalyKind[]>();
    const add = (id: string, kind: AnomalyKind) => {
        const list = result.get(id);
        if (list) {
            if (!list.includes(kind)) list.push(kind);
        } else {
            result.set(id, [kind]);
        }
    };

    // 사람×날짜 단위 집계가 필요한 항목을 먼저 센다
    const exportsByActorDay = new Map<string, string[]>();
    const denialsByActor = new Map<string, string[]>();

    for (const log of logs) {
        if (EXPORT_ACTIONS.has(log.action)) {
            const key = `${log.actorUid}|${kstDate(log.at)}`;
            const bucket = exportsByActorDay.get(key);
            if (bucket) bucket.push(log.id);
            else exportsByActorDay.set(key, [log.id]);
        }
        if (log.action === 'loginDenied') {
            const bucket = denialsByActor.get(log.actorUid);
            if (bucket) bucket.push(log.id);
            else denialsByActor.set(log.actorUid, [log.id]);
        }
    }

    for (const log of logs) {
        const hour = kstHour(log.at);
        // 로그아웃은 자동으로 남을 수 있어(탭 닫기) 심야 판정에서 제외한다 — 소음만 늘린다.
        if (hour >= NIGHT_FROM_HOUR && hour < NIGHT_TO_HOUR && log.action !== 'logout') {
            add(log.id, 'nightAccess');
        }
        if (EXPORT_ACTIONS.has(log.action) && log.subjectCount >= BULK_SUBJECT_THRESHOLD) {
            add(log.id, 'bulkDownload');
        }
        if (log.isPermissionChange) {
            add(log.id, 'permissionChange');
        }
    }

    for (const ids of exportsByActorDay.values()) {
        if (ids.length >= DAILY_EXPORT_THRESHOLD) ids.forEach(id => add(id, 'bulkDownload'));
    }
    for (const ids of denialsByActor.values()) {
        if (ids.length >= DENIAL_THRESHOLD) ids.forEach(id => add(id, 'repeatedDenial'));
    }

    return result;
}

export interface AccessLogSummary {
    total: number;
    anomalyCount: number;
    actorCount: number;
    /** action → 건수 */
    byAction: Record<string, number>;
    /** 징후 → 건수 */
    byAnomaly: Record<AnomalyKind, number>;
}

export function summarizeAccessLogs(
    logs: AccessLog[],
    anomalies: Map<string, AnomalyKind[]>,
): AccessLogSummary {
    const byAction: Record<string, number> = {};
    const actors = new Set<string>();
    for (const log of logs) {
        byAction[log.action] = (byAction[log.action] ?? 0) + 1;
        if (log.actorUid) actors.add(log.actorUid);
    }

    const byAnomaly: Record<AnomalyKind, number> = {
        nightAccess: 0, bulkDownload: 0, repeatedDenial: 0, permissionChange: 0,
    };
    for (const kinds of anomalies.values()) {
        for (const kind of kinds) byAnomaly[kind] += 1;
    }

    return {
        total: logs.length,
        anomalyCount: anomalies.size,
        actorCount: actors.size,
        byAction,
        byAnomaly,
    };
}

/** 화면 표시용 행위 이름 — 수행업무(고시 필수 항목) 구분과 같은 낱말을 쓴다 */
export const ACTION_LABEL: Record<string, string> = {
    login: '로그인',
    logout: '로그아웃',
    loginDenied: '접속 거부',
    read: '조회',
    create: '입력',
    update: '변경',
    delete: '삭제',
    export: '다운로드',
    print: '출력',
};

export const DENY_REASON_LABEL: Record<string, string> = {
    inactive: '비활성 계정',
    pending: '승인 대기',
    orgDeleted: '삭제된 기관',
    noUserDoc: '사용자 정보 없음',
    unknown: '사유 미상',
};
