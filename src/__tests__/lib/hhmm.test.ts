import { describe, it, expect } from 'vitest';
import { parseHHmm, durationMinutes, formatHHmm } from '../../lib/hhmm';
import { calculateDurationHours } from '../../hooks/monthlyActivityReport/utils';

describe('parseHHmm', () => {
    it('정상 형식을 자정 기준 분으로 바꾼다', () => {
        expect(parseHHmm('00:00')).toBe(0);
        expect(parseHHmm('09:30')).toBe(570);
        expect(parseHHmm('23:59')).toBe(1439);
    });

    it('한 자리 시(9:30)와 앞뒤 공백을 받는다', () => {
        expect(parseHHmm('9:30')).toBe(570);
        expect(parseHHmm(' 09:30 ')).toBe(570);
    });

    // 통합 전 functions 쪽 구현이 split(":") 이라 초가 붙은 값을 받아들였다.
    // 좁히면 대시보드 통계가 조용히 0 으로 바뀔 수 있어 관용을 유지한다.
    it('초는 있어도 받고 버린다', () => {
        expect(parseHHmm('09:30:00')).toBe(570);
        expect(parseHHmm('09:30:45')).toBe(570);
    });

    it('형식이 어긋나면 null 이다 — 0 이 아니다', () => {
        for (const bad of ['', '930', '9', '09:60', '24:00', '25:00', 'ab:cd', '09-30', null, undefined, 570]) {
            expect(parseHHmm(bad)).toBeNull();
        }
    });
});

describe('durationMinutes', () => {
    it('보통 구간의 분을 센다', () => {
        expect(durationMinutes('09:00', '12:00')).toBe(180);
        expect(durationMinutes('09:30', '09:45')).toBe(15);
    });

    it('파싱 실패·같은 시각은 0', () => {
        expect(durationMinutes('', '12:00')).toBe(0);
        expect(durationMinutes('12:00', 'xx:xx')).toBe(0);
        expect(durationMinutes(undefined, undefined)).toBe(0);
        expect(durationMinutes('09:00', '09:00')).toBe(0);
    });

    /**
     * ⚠️ 이 저장소가 실제로 갈라져 있던 지점. 통합 전에는
     * `functions/caching/dashboard/utils.ts` 만 1440 을 더해, 역순 시각이 든 활동기록
     * 하나가 **대시보드 통계에는 시간으로, 월별 기록지에는 0 으로** 잡혔다.
     *
     * 2026-09-05 에 **0 으로 통일**했다(ADR-0019). 이 테스트가 그 규칙을 고정한다 —
     * 어디선가 다시 1440 을 더하기 시작하면 여기서 걸린다.
     */
    describe('자정 넘김은 0 이다 (ADR-0019)', () => {
        it('역순 시각은 0', () => {
            expect(durationMinutes('13:00', '09:00')).toBe(0);
            expect(durationMinutes('22:00', '02:00')).toBe(0);
        });

        it('오타 하나가 20시간짜리 활동이 되지 않는다', () => {
            // 통합 전 대시보드 경로는 이 입력에 1200(20시간)을 줬다.
            expect(durationMinutes('13:00', '09:00')).not.toBe(1200);
        });
    });

    it('하루 미만의 최대 구간은 그대로 센다', () => {
        expect(durationMinutes('00:00', '23:59')).toBe(1439);
    });
});

describe('formatHHmm', () => {
    it('분을 HH:mm 으로 만든다', () => {
        expect(formatHHmm(0)).toBe('00:00');
        expect(formatHHmm(570)).toBe('09:30');
        expect(formatHHmm(1439)).toBe('23:59');
    });

    // 통합 전 지역 fromMinutes 는 되감지 않아 "24:30" 같은 값을 뱉을 수 있었다
    // (assignFundSources 의 국비 한도 분할이 자정을 넘길 때).
    it('24시를 넘기면 되돌려 감는다', () => {
        expect(formatHHmm(1440)).toBe('00:00');
        expect(formatHHmm(1470)).toBe('00:30');
    });
});

// 위임이 기존 동작을 그대로 유지하는지 — 통합의 핵심 조건이다.
describe('calculateDurationHours (공유 구현 위임 후에도 동일)', () => {
    it('분을 시간(소수)으로 돌려준다', () => {
        expect(calculateDurationHours('09:00', '12:00')).toBe(3);
        expect(calculateDurationHours('09:00', '09:30')).toBe(0.5);
    });

    it('역순·빈값·잘못된 형식은 0', () => {
        expect(calculateDurationHours('13:00', '09:00')).toBe(0);
        expect(calculateDurationHours('', '12:00')).toBe(0);
        expect(calculateDurationHours('09:00', '')).toBe(0);
        expect(calculateDurationHours('bad', 'worse')).toBe(0);
    });
});
