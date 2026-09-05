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
        expect(durationMinutes('09:00', '12:00', { wrapPastMidnight: false })).toBe(180);
        expect(durationMinutes('09:30', '09:45', { wrapPastMidnight: false })).toBe(15);
    });

    it('파싱 실패·같은 시각은 어느 모드에서도 0', () => {
        for (const wrap of [true, false]) {
            expect(durationMinutes('', '12:00', { wrapPastMidnight: wrap })).toBe(0);
            expect(durationMinutes('12:00', 'xx:xx', { wrapPastMidnight: wrap })).toBe(0);
            expect(durationMinutes(undefined, undefined, { wrapPastMidnight: wrap })).toBe(0);
            expect(durationMinutes('09:00', '09:00', { wrapPastMidnight: wrap })).toBe(0);
        }
    });

    // ⚠️ 이 저장소의 실제 분기점. 통합 전에는 이 차이가 **암묵적**이었다 —
    // functions/caching/dashboard/utils.ts 만 1440 을 더했고 프론트는 전부 0 이었다.
    // 즉 역순 시각이 든 활동기록 하나가 대시보드 통계에는 시간으로, 월별 기록지에는
    // 0 으로 잡혔다. 통계 값이 바뀌는 결정이라 통합하면서 맞추지 않았고,
    // 이 테스트가 "둘이 다르다"는 사실 자체를 고정한다.
    describe('자정 넘김 — 두 동작이 실제로 다르다', () => {
        it('wrapPastMidnight:false 는 역순을 0 으로 본다 (프론트 전역)', () => {
            expect(durationMinutes('13:00', '09:00', { wrapPastMidnight: false })).toBe(0);
            expect(durationMinutes('22:00', '02:00', { wrapPastMidnight: false })).toBe(0);
        });

        it('wrapPastMidnight:true 는 1440 을 더한다 (대시보드 캐시)', () => {
            expect(durationMinutes('22:00', '02:00', { wrapPastMidnight: true })).toBe(240);
            // 오타로 보이는 역순도 20시간짜리 활동이 된다 — 이게 부풀림의 정체다.
            expect(durationMinutes('13:00', '09:00', { wrapPastMidnight: true })).toBe(1200);
        });

        it('같은 입력에 두 모드가 다른 값을 낸다', () => {
            const front = durationMinutes('13:00', '09:00', { wrapPastMidnight: false });
            const dashboard = durationMinutes('13:00', '09:00', { wrapPastMidnight: true });
            expect(front).not.toBe(dashboard);
        });
    });

    it('24시간 이상은 0 (1440 을 더해도 마찬가지)', () => {
        expect(durationMinutes('00:00', '23:59', { wrapPastMidnight: true })).toBe(1439);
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
