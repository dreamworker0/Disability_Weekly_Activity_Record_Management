import { describe, it, expect } from 'vitest';
import {
    CONFIRM_PLACEHOLDER,
    buildReviewDraft,
    countAnomalyByActor,
    isKnownAnomaly,
    splitAnomalies,
} from '../../lib/auditReviewAssist';
import type { AccessLog, AuditKnownPattern } from '../../schemas/accessLog';
import type { AnomalyKind } from '../../lib/accessLogReview';

const log = (id: string, actorUid: string) => ({ id, actorUid }) as unknown as AccessLog;
const pattern = (actorUid: string, note = '야간 계획 작업', kind = 'nightAccess') =>
    ({ id: `p-${actorUid}`, kind, actorUid, note, createdBy: 'admin', createdByName: '가가멜', createdAt: '' }) as AuditKnownPattern;

const logs = [log('1', 'jang'), log('2', 'jang'), log('3', 'kim'), log('4', 'kim'), log('5', 'lee')];
const anomalies = new Map<string, AnomalyKind[]>([
    ['1', ['nightAccess']],
    ['2', ['nightAccess']],
    ['3', ['nightAccess']],
    ['4', ['permissionChange']],
]);
const names: Record<string, string> = { jang: '장유진', kim: '김해경' };
const nameOf = (uid: string) => names[uid] ?? uid;

describe('정상 패턴 판정', () => {
    it('그 사람의 심야 접속 패턴이 있으면 확인된 것으로 본다', () => {
        expect(isKnownAnomaly(logs[0], ['nightAccess'], [pattern('jang')])).toBe(true);
        expect(isKnownAnomaly(logs[2], ['nightAccess'], [pattern('jang')])).toBe(false);
    });

    it('심야 접속이 아닌 징후는 패턴이 있어도 확인된 것으로 보지 않는다 — 건마다 확인한다', () => {
        expect(isKnownAnomaly(logs[3], ['permissionChange'], [pattern('kim', 'x', 'permissionChange')])).toBe(false);
        expect(isKnownAnomaly(logs[0], ['nightAccess', 'bulkDownload'], [pattern('jang')])).toBe(false);
    });

    it('징후 기록을 새로 확인할 것 / 이전에 확인한 것으로 나눈다', () => {
        const { newIds, knownIds } = splitAnomalies(logs, anomalies, [pattern('jang')]);
        expect([...knownIds].sort()).toEqual(['1', '2']);
        expect([...newIds].sort()).toEqual(['3', '4']);
    });

    it('사람별 집계는 많은 순', () => {
        expect(countAnomalyByActor(logs, anomalies, 'nightAccess')).toEqual([
            { actorUid: 'jang', count: 2 }, { actorUid: 'kim', count: 1 },
        ]);
    });
});

describe('점검 초안', () => {
    const base = { yearMonth: '2026-10', totalCount: 13238, logs, nameOf };

    it('징후가 없으면 "이상 없음" 초안 — 바로 남길 수 있다', () => {
        const d = buildReviewDraft({ ...base, anomalies: new Map(), patterns: [] });
        expect(d.note).toBe('2026-10 접속기록 13,238건 점검. 확인이 필요한 기록 없음. 이상 없음.');
        expect(d.needsInput).toBe(false);
    });

    it('모든 징후가 정상 패턴이면 패턴 메모를 담아 바로 남길 수 있다', () => {
        const onlyJang = new Map<string, AnomalyKind[]>([['1', ['nightAccess']], ['2', ['nightAccess']]]);
        const d = buildReviewDraft({ ...base, anomalies: onlyJang, patterns: [pattern('jang')] });
        expect(d.note).toContain('심야 접속 2건 — 장유진 2건(정상 패턴: 야간 계획 작업)');
        expect(d.needsInput).toBe(false);
    });

    it('새로 확인할 징후는 자리표시를 남긴다 — 확인 없이 저장되지 않게', () => {
        const d = buildReviewDraft({ ...base, anomalies, patterns: [pattern('jang')] });
        expect(d.needsInput).toBe(true);
        expect(d.note).toContain(`김해경 1건 ${CONFIRM_PLACEHOLDER}`);
        expect(d.note).toContain('권한 변경 1건');
        expect(d.note).toContain('장유진 2건(정상 패턴');
    });
});
