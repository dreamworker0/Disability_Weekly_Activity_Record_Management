import { describe, it, expect } from 'vitest';
import { toDateSafe, formatTimestampFull } from '../../lib/dateUtils';

/**
 * 세 기관 카드(DeletedOrgCard·WithdrawnOrgCard·OrgCardHeader)가 각자 갖고 있던
 * Timestamp→Date 변환을 하나로 모으면서 만든 함수. 셋 다 `new Date(garbage)` 의
 * `Invalid Date` 를 그대로 흘려보내 경과일이 `NaN` 이 됐고, 화면에는
 * "삭제 NaN일 경과" 가 찍혔다 — 던지지 않으니 아무도 알아채지 못한다.
 */
describe('toDateSafe', () => {
    it('Firestore Timestamp 를 받는다', () => {
        const when = new Date('2026-03-01T12:00:00Z');
        expect(toDateSafe({ toDate: () => when })).toEqual(when);
    });

    it('ISO 문자열·Date·epoch 를 받는다 (Zod 가 문자열로 정규화한 경로)', () => {
        const when = new Date('2026-03-01T12:00:00Z');
        expect(toDateSafe('2026-03-01T12:00:00Z')).toEqual(when);
        expect(toDateSafe(when)).toEqual(when);
        expect(toDateSafe(when.getTime())).toEqual(when);
    });

    it('빈 값은 null', () => {
        expect(toDateSafe(null)).toBeNull();
        expect(toDateSafe(undefined)).toBeNull();
        expect(toDateSafe('')).toBeNull();
    });

    // 이 케이스가 회귀의 본체다. 예전 구현들은 여기서 Invalid Date 를 돌려줬다.
    it('읽을 수 없는 값은 Invalid Date 가 아니라 null 이다', () => {
        for (const bad of ['그냥 글자', 'not-a-date', {}, { toDate: 'nope' }, NaN]) {
            const d = toDateSafe(bad);
            expect(d).toBeNull();
        }
    });

    it('null 이면 경과일 계산이 NaN 으로 새지 않는다', () => {
        const d = toDateSafe('망가진 값');
        const elapsed = d ? Math.floor((Date.now() - d.getTime()) / 86400000) : 0;
        expect(Number.isNaN(elapsed)).toBe(false);
        expect(elapsed).toBe(0);
    });
});

describe('formatTimestampFull (같은 구현 위에서 동작 유지)', () => {
    it('Timestamp·문자열을 YYYY.MM.DD HH:MM 으로 만든다', () => {
        const when = new Date(2026, 2, 1, 15, 4);
        expect(formatTimestampFull({ toDate: () => when })).toBe('2026.03.01 15:04');
        expect(formatTimestampFull(when)).toBe('2026.03.01 15:04');
    });

    it('빈 값·읽을 수 없는 값은 null', () => {
        expect(formatTimestampFull(null)).toBeNull();
        expect(formatTimestampFull(undefined)).toBeNull();
        expect(formatTimestampFull('망가진 값')).toBeNull();
    });
});
