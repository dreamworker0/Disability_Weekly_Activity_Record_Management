/**
 * 보안 감사 게이트의 **차단 기준**.
 *
 * 이 게이트는 pre-push 와 CI 에서 돈다. 기준이 조용히 느슨해지면 아무도 모르는 채로
 * 취약한 의존성이 배포되므로, 정책 자체를 테스트로 못 박는다.
 *
 * 배경: 예전 규칙은 "Critical 이면 차단, High 면 경고" 하나였다. High 를 경고로 둔 이유는
 * devDependency 의 High 가 흔해서였는데, 그 완화가 **배포물에 들어가는 의존성에도 똑같이**
 * 적용됐다. 실제로 2026-09-12 `functions` 의 `nodemailer` High 4건(수신 도메인 검증 우회)이
 * pre-push 를 경고로 통과했다. 그래서 스코프를 나눴다.
 */
import { describe, it, expect } from 'vitest';
import {
    type AuditCounts,
    decideAuditOutcome,
    devOnlyCounts,
    emptyCounts,
    parseAuditCounts,
} from '../../scripts/lib/auditPolicy';

function counts(partial: Partial<AuditCounts>): AuditCounts {
    return { ...emptyCounts(), ...partial };
}

const clean = { label: '프론트엔드', prod: emptyCounts(), dev: emptyCounts() };

describe('parseAuditCounts — npm audit 출력 파싱', () => {
    it('심각도별로 센다', () => {
        const raw = JSON.stringify({
            vulnerabilities: {
                a: { severity: 'high' },
                b: { severity: 'high' },
                c: { severity: 'moderate' },
                d: { severity: 'critical' },
            },
        });
        expect(parseAuditCounts(raw)).toEqual(counts({ critical: 1, high: 2, moderate: 1 }));
    });

    it('취약점이 없으면 전부 0', () => {
        expect(parseAuditCounts(JSON.stringify({ vulnerabilities: {} }))).toEqual(emptyCounts());
    });

    /**
     * 0건과 "못 읽었다"를 같은 값으로 뭉개면 audit 이 깨진 날 게이트가 조용히 초록이 된다.
     */
    it('JSON 이 아니면 0건이 아니라 null 이다', () => {
        expect(parseAuditCounts('<html>502 Bad Gateway</html>')).toBeNull();
        expect(parseAuditCounts('')).toBeNull();
    });

    it('vulnerabilities 키가 없어도 null 이다 (형태가 다른 출력)', () => {
        expect(parseAuditCounts(JSON.stringify({ error: 'ENETUNREACH' }))).toBeNull();
    });

    it('모르는 심각도는 무시하고 세지 않는다', () => {
        const raw = JSON.stringify({ vulnerabilities: { a: { severity: 'info' }, b: { severity: 'high' } } });
        expect(parseAuditCounts(raw)).toEqual(counts({ high: 1 }));
    });
});

describe('devOnlyCounts — 개발 전용은 전체에서 프로덕션을 뺀 것', () => {
    it('양쪽에 걸린 패키지는 개발 전용으로 세지 않는다', () => {
        const all = counts({ high: 3, moderate: 2 });
        const prod = counts({ high: 3 });
        expect(devOnlyCounts(all, prod)).toEqual(counts({ moderate: 2 }));
    });

    it('음수는 0으로 접는다', () => {
        expect(devOnlyCounts(counts({ high: 1 }), counts({ high: 3 }))).toEqual(emptyCounts());
    });
});

describe('decideAuditOutcome — 차단 기준', () => {
    it('깨끗하면 통과한다', () => {
        expect(decideAuditOutcome([clean]).block).toBe(false);
    });

    /** 이 테스트가 이 파일의 핵심 — 예전 규칙에서는 경고로 지나가던 경우다. */
    it('프로덕션 High 는 차단한다 (배포물에 그대로 나간다)', () => {
        const outcome = decideAuditOutcome([
            clean,
            { label: 'Cloud Functions', prod: counts({ high: 4 }), dev: emptyCounts() },
        ]);
        expect(outcome.block).toBe(true);
        expect(outcome.lines.join('\n')).toContain('Cloud Functions 프로덕션 High 4건');
    });

    it('프로덕션 Critical 도 차단한다', () => {
        expect(decideAuditOutcome([{ label: 'X', prod: counts({ critical: 1 }), dev: emptyCounts() }]).block).toBe(true);
    });

    /**
     * 개발 전용 High 는 경고로 둔다 — 빌드 도구 권고마다 푸시가 막히면 게이트를 꺼 버린다.
     * 이게 원래 High 를 경고로 뒀던 이유이고, 그 취지는 개발 쪽에 그대로 남긴다.
     */
    it('개발 전용 High 는 차단하지 않고 경고한다', () => {
        const outcome = decideAuditOutcome([{ label: 'X', prod: emptyCounts(), dev: counts({ high: 5 }) }]);
        expect(outcome.block).toBe(false);
        expect(outcome.lines.join('\n')).toContain('배포물에는 들어가지 않습니다');
    });

    /** 기존 동작 보존 — 이 변경은 차단 범위를 넓히기만 하고 좁히지 않는다. */
    it('개발 전용 Critical 은 예전처럼 차단한다', () => {
        const outcome = decideAuditOutcome([{ label: 'X', prod: emptyCounts(), dev: counts({ critical: 1 }) }]);
        expect(outcome.block).toBe(true);
        expect(outcome.lines.join('\n')).toContain('개발 의존성 Critical');
    });

    it('프로덕션 moderate·low 는 차단하지 않는다', () => {
        const outcome = decideAuditOutcome([
            { label: 'X', prod: counts({ moderate: 9, low: 20 }), dev: emptyCounts() },
        ]);
        expect(outcome.block).toBe(false);
    });

    /**
     * 오프라인·레지스트리 장애로 푸시가 통째로 막히는 쪽이 더 나쁘고, 그 경우 취약점이
     * 있다는 근거도 없다. 대신 조용히 넘어가지 않도록 문구를 남긴다.
     */
    it('audit 을 읽지 못한 스코프는 차단하지 않되 눈에 띄게 알린다', () => {
        const outcome = decideAuditOutcome([
            { label: 'Cloud Functions', prod: emptyCounts(), dev: emptyCounts(), unreadable: true },
        ]);
        expect(outcome.block).toBe(false);
        expect(outcome.lines.join('\n')).toContain('읽지 못했습니다');
    });

    it('읽지 못한 스코프가 있어도 다른 스코프의 차단은 살아 있다', () => {
        const outcome = decideAuditOutcome([
            { label: 'A', prod: emptyCounts(), dev: emptyCounts(), unreadable: true },
            { label: 'B', prod: counts({ high: 1 }), dev: emptyCounts() },
        ]);
        expect(outcome.block).toBe(true);
    });

    it('차단 사유를 여러 건 모아서 한 번에 보여 준다', () => {
        const outcome = decideAuditOutcome([
            { label: 'A', prod: counts({ critical: 1 }), dev: emptyCounts() },
            { label: 'B', prod: counts({ high: 2 }), dev: counts({ critical: 3 }) },
        ]);
        const text = outcome.lines.join('\n');
        expect(text).toContain('A 프로덕션 Critical 1건');
        expect(text).toContain('B 프로덕션 High 2건');
        expect(text).toContain('B 개발 의존성 Critical 3건');
    });
});
