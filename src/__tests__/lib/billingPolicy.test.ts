import { describe, expect, it } from 'vitest';
import {
    BILLING_START_EPOCH_MS,
    UNIT_PRICE_PER_BENEFICIARY,
    isBillingActive,
    monthlyFeeFor,
} from '../../lib/billingPolicy';

/** KST(UTC+9) 기준 시각을 epoch ms 로. 테스트 실행 환경 타임존에 영향받지 않는다. */
const kst = (
    year: number,
    month: number,
    day: number,
    hour = 0,
    minute = 0,
): number => Date.UTC(year, month - 1, day, hour - 9, minute);

describe('billingPolicy', () => {
    it('유료 전환 시점은 2027-01-01 00:00 KST 이다', () => {
        expect(BILLING_START_EPOCH_MS).toBe(kst(2027, 1, 1));
    });

    describe('isBillingActive — 경계값', () => {
        it('무료 기간 중(2026-08-09)에는 과금하지 않는다', () => {
            expect(isBillingActive(kst(2026, 8, 9, 12))).toBe(false);
        });

        it('2026-12-31 23:59 KST 까지는 무료다', () => {
            expect(isBillingActive(kst(2026, 12, 31, 23, 59))).toBe(false);
        });

        it('2027-01-01 00:00 KST 부터 과금이 시작된다', () => {
            expect(isBillingActive(kst(2027, 1, 1, 0, 0))).toBe(true);
        });

        it('전환 이후(2027-02-01)에는 계속 과금 상태다', () => {
            expect(isBillingActive(kst(2027, 2, 1))).toBe(true);
        });
    });

    describe('monthlyFeeFor', () => {
        it('당사자 1인당 월 5,000원으로 계산한다', () => {
            expect(UNIT_PRICE_PER_BENEFICIARY).toBe(5000);
            expect(monthlyFeeFor(20)).toBe(100_000);
        });

        it('당사자가 없으면 0원이다', () => {
            expect(monthlyFeeFor(0)).toBe(0);
        });
    });
});
