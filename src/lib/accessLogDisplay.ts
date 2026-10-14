/**
 * 접속기록 점검 화면(AccessLogTab)의 **표시용** 순수 함수 — 숫자·시각·대상 문구.
 * 판정·집계 로직은 accessLogReview.ts, 점검 초안은 auditReviewAssist.ts 에 있다.
 */
import { DENY_REASON_LABEL, describeChangedFields, type AccessLogGroup } from './accessLogReview';

export const fmt = (n: number) => n.toLocaleString('ko-KR');

export function formatAt(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '-';
    // 서버·브라우저 시간대와 무관하게 KST 로 고정해 보여준다 — 점검 기준 시간대가 흔들리면 안 된다.
    const kst = new Date(ms + 9 * 60 * 60 * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(kst.getUTCMonth() + 1)}/${p(kst.getUTCDate())} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}`;
}

/** 이름 목록을 '곽준용, 김용선 외 3명' 꼴로 */
export function summarizeNames(list: string[]): string {
    if (list.length <= 2) return list.join(', ');
    return `${list.slice(0, 2).join(', ')} 외 ${fmt(list.length - 2)}명`;
}

/**
 * 처리 대상을 한 줄로 — 식별자·필드명 대신 사람이 읽을 수 있는 말로.
 * 정보주체는 로그에 ID 로만 있으므로(개인정보 값 미기록 원칙) 여기서 이름을 붙인다.
 */
export function describeTarget(
    group: AccessLogGroup,
    beneficiaryNames: Record<string, string>,
    memberNames: Record<string, string>,
): string {
    const log = group.first;
    if (log.action === 'loginDenied') return DENY_REASON_LABEL[log.denyReason] ?? DENY_REASON_LABEL.unknown;
    if (log.action === 'login' || log.action === 'logout') return log.ip ? `IP ${log.ip}` : '-';

    const parts: string[] = [];
    if (group.logs.length > 1) parts.push(`${fmt(group.logs.length)}건`);

    const nameDict = log.resource === 'users' ? memberNames : beneficiaryNames;
    const subjectNames = new Set<string>();
    let unknownSubjects = 0;
    let bulkSubjects = 0;
    for (const l of group.logs) {
        // 일괄 요약 기록의 subjectCount 는 문서 건수라 '명'으로 세지 않는다 (건수는 queryCond 에 있다)
        bulkSubjects += l.subjectIds.length === 0 && !l.isBulk ? l.subjectCount : 0;
        for (const id of l.subjectIds) {
            const name = nameDict[id];
            if (name) subjectNames.add(name);
            else unknownSubjects += 1;
        }
    }
    const who: string[] = [];
    if (subjectNames.size > 0) who.push(summarizeNames([...subjectNames]));
    if (unknownSubjects > 0 && subjectNames.size === 0) who.push(`${log.resource === 'users' ? '직원' : '이용자'} ${fmt(unknownSubjects)}명`);
    if (bulkSubjects > 0) who.push(`${fmt(bulkSubjects)}명`);
    if (who.length > 0) parts.push(who.join(' · '));

    if (log.queryCond) parts.push(log.queryCond);
    if (log.action === 'update') {
        const fields = describeChangedFields([...new Set(group.logs.flatMap(l => l.changedFields))]);
        if (fields) parts.push(`변경 항목: ${fields}`);
    }
    return parts.join(' · ') || '-';
}
