/**
 * 활동 구성비 순수 계산 검증.
 *
 * 핵심 계약은 두 가지다:
 *  1. 비율 반올림이 월간 활동 기록지 출력화면의 요약표와 **완전히 같다** — 다르면 같은 달·같은
 *     사람인데 출력물과 통계의 % 가 갈려 어느 쪽을 관에 낼지 알 수 없게 된다.
 *  2. 외부활동 계(외부+협력)는 **더한 뒤 한 번만** 반올림한다 — 각각 반올림해 더하면 기준
 *     충족/미달 판정이 1%p 어긋난다.
 */
import { describe, it, expect } from 'vitest';
import {
    OUTSIDE_ACTIVITY_TARGET_RATIO,
    addActivityCompositionHours,
    buildActivityCompositionResult,
    computeActivityCompositionRatios,
    emptyActivityCompositionHours,
    formatCompositionHours,
    meetsOutsideActivityTarget,
    sumActivityCompositionHours,
    type ActivityCompositionHours,
} from '../../lib/activityComposition';

/** 카테고리 시간에서 총합을 채워 합계 객체를 만든다 */
function hours(internal: number, external: number, coop: number, trans: number): ActivityCompositionHours {
    return { internal, external, coop, trans, total: internal + external + coop + trans };
}

describe('computeActivityCompositionRatios', () => {
    it('기록지 요약표와 같은 정수 반올림을 쓴다', () => {
        // 캡처된 실제 출력물 값: 총 120.0h / 내부 80.0h 67% · 외부 30.0h 25% · 협력 10.0h 8%
        const r = computeActivityCompositionRatios(hours(80, 30, 10, 0));
        expect(r.internal).toBe(67);
        expect(r.external).toBe(25);
        expect(r.coop).toBe(8);
        expect(r.trans).toBe(0);
    });

    it('기록지 출력물과 같은 공식(Math.round)으로 계산한다', () => {
        const h = hours(53.5, 21.25, 9.75, 6.5);
        const r = computeActivityCompositionRatios(h);
        // printViewParts.tsx 의 표기 공식과 동일해야 한다.
        expect(r.internal).toBe(Math.round((h.internal / h.total) * 100));
        expect(r.external).toBe(Math.round((h.external / h.total) * 100));
        expect(r.coop).toBe(Math.round((h.coop / h.total) * 100));
        expect(r.trans).toBe(Math.round((h.trans / h.total) * 100));
    });

    it('총 활동시간이 0 이면 모두 0% 다 (0 나눗셈 방지)', () => {
        const r = computeActivityCompositionRatios(emptyActivityCompositionHours());
        expect(r).toEqual({ internal: 0, external: 0, coop: 0, trans: 0, outside: 0 });
    });

    it('외부활동 계는 외부+협력을 더한 뒤 한 번만 반올림한다', () => {
        // 외부 14.5%, 협력 14.5% → 각각 반올림(15+15=30)이면 충족, 합산 후 반올림(29)이면 미달.
        // 실제 합은 29%라 미달이 맞다 — 각각 반올림해 더하면 거짓 '충족'이 된다.
        const h = hours(71, 14.5, 14.5, 0);
        const r = computeActivityCompositionRatios(h);
        expect(r.outside).toBe(29);
        expect(meetsOutsideActivityTarget(r)).toBe(false);
    });

    it('송영은 외부활동 계에 들어가지 않는다', () => {
        // 송영 40% 를 외부활동으로 세면 기준을 채운 것처럼 보이지만, 지침의 외부활동은
        // 자체 외부 프로그램과 협력기관 이용만 뜻한다.
        const r = computeActivityCompositionRatios(hours(50, 5, 5, 40));
        expect(r.outside).toBe(10);
        expect(meetsOutsideActivityTarget(r)).toBe(false);
    });
});

describe('meetsOutsideActivityTarget', () => {
    it('기준값과 정확히 같으면 충족이다', () => {
        expect(meetsOutsideActivityTarget(computeActivityCompositionRatios(hours(70, 20, 10, 0)))).toBe(true);
        expect(OUTSIDE_ACTIVITY_TARGET_RATIO).toBe(30);
    });

    it('기준값 미만이면 미달이다', () => {
        expect(meetsOutsideActivityTarget(computeActivityCompositionRatios(hours(71, 20, 9, 0)))).toBe(false);
    });
});

describe('시간 합계 누적', () => {
    it('두 합계를 더하면 카테고리와 총합이 모두 더해진다', () => {
        const sum = addActivityCompositionHours(hours(10, 2, 1, 0.5), hours(20, 4, 2, 1));
        expect(sum).toEqual({ internal: 30, external: 6, coop: 3, trans: 1.5, total: 40.5 });
    });

    it('여러 합계를 한 번에 더한다 (빈 목록은 0)', () => {
        expect(sumActivityCompositionHours([])).toEqual(emptyActivityCompositionHours());
        expect(sumActivityCompositionHours([hours(1, 1, 1, 1), hours(2, 2, 2, 2)]))
            .toEqual({ internal: 3, external: 3, coop: 3, trans: 3, total: 12 });
    });
});

describe('buildActivityCompositionResult', () => {
    const monthlyHours = [
        { yearMonth: '2026-07', hours: hours(60, 20, 10, 10) },
        { yearMonth: '2026-08', hours: hours(40, 10, 20, 5) },
    ];

    it('월별 합계를 기간 합계로 누적한다', () => {
        const result = buildActivityCompositionResult(monthlyHours, []);
        expect(result.hours).toEqual({ internal: 100, external: 30, coop: 30, trans: 15, total: 175 });
        expect(result.monthly.map(m => m.yearMonth)).toEqual(['2026-07', '2026-08']);
        // 월별 비율은 그 달 총합 기준으로 각각 낸다 (기간 합계 비율과 다르다).
        expect(result.monthly[0].ratios.outside).toBe(30);
        expect(result.monthly[1].ratios.outside).toBe(40);
    });

    it('활동시간이 0 인 당사자는 표에서 제외한다', () => {
        const result = buildActivityCompositionResult(monthlyHours, [
            { beneficiaryId: 'b1', beneficiaryName: '김예시', hours: hours(50, 20, 10, 0) },
            { beneficiaryId: 'b2', beneficiaryName: '이보기', hours: emptyActivityCompositionHours() },
        ]);
        expect(result.byBeneficiary.map(b => b.beneficiaryId)).toEqual(['b1']);
    });

    it('외부활동 비율이 낮은 당사자를 먼저 보여준다 (점검 대상 우선)', () => {
        const result = buildActivityCompositionResult(monthlyHours, [
            { beneficiaryId: 'high', beneficiaryName: '가', hours: hours(50, 30, 20, 0) },   // 50%
            { beneficiaryId: 'low', beneficiaryName: '나', hours: hours(90, 5, 5, 0) },      // 10%
            { beneficiaryId: 'mid', beneficiaryName: '다', hours: hours(70, 20, 10, 0) },    // 30%
        ]);
        expect(result.byBeneficiary.map(b => b.beneficiaryId)).toEqual(['low', 'mid', 'high']);
    });

    it('비율이 같으면 활동시간이 많은 당사자를 먼저 보여준다', () => {
        const result = buildActivityCompositionResult(monthlyHours, [
            { beneficiaryId: 'small', beneficiaryName: '가', hours: hours(7, 2, 1, 0) },   // 30%, 10h
            { beneficiaryId: 'big', beneficiaryName: '나', hours: hours(70, 20, 10, 0) },  // 30%, 100h
        ]);
        expect(result.byBeneficiary.map(b => b.beneficiaryId)).toEqual(['big', 'small']);
    });
});

describe('formatCompositionHours', () => {
    it('기록지와 같은 소수 1자리로 표기한다', () => {
        expect(formatCompositionHours(120)).toBe('120.0');
        expect(formatCompositionHours(9.75)).toBe('9.8');
        expect(formatCompositionHours(0)).toBe('0.0');
    });
});
