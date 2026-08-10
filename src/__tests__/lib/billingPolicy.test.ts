import { describe, expect, it } from 'vitest';
import {
    BILLING_START_EPOCH_MS,
    UNIT_PRICE_PER_BENEFICIARY,
    billingBasisDate,
    countEnrolledOn,
    isBillingActive,
    isEnrolledOn,
    monthlyFeeFor,
    toDateKey,
    toKstYearMonth,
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

    describe('toKstYearMonth / billingBasisDate', () => {
        it('KST 기준으로 청구월을 구한다', () => {
            expect(toKstYearMonth(kst(2027, 3, 15, 12))).toBe('2027-03');
        });

        it('UTC 로는 전달인 시각도 KST 기준 월로 판정한다', () => {
            // 2027-04-01 00:30 KST = 2027-03-31 15:30 UTC
            expect(toKstYearMonth(kst(2027, 4, 1, 0, 30))).toBe('2027-04');
        });

        it('과금 기준일은 청구월 1일이다', () => {
            expect(billingBasisDate('2027-04')).toBe('2027-04-01');
        });
    });

    describe('toDateKey', () => {
        it("'YYYY-MM-DD' 문자열은 그대로 쓴다", () => {
            expect(toDateKey('2026-08-10')).toBe('2026-08-10');
        });

        it('KST 자정 저장분(ISO 문자열)이 하루 앞으로 밀리지 않는다', () => {
            // 2026-08-10 00:00 KST 를 Zod 가 ISO 로 변환한 모양
            expect(toDateKey('2026-08-09T15:00:00.000Z')).toBe('2026-08-10');
        });

        it('Firestore Timestamp(toDate 보유 객체)도 KST 날짜로 정규화한다', () => {
            const timestamp = { toDate: () => new Date(Date.UTC(2026, 7, 9, 15, 0)) };
            expect(toDateKey(timestamp)).toBe('2026-08-10');
        });

        it('빈 값·깨진 값은 null 이다', () => {
            expect(toDateKey('')).toBeNull();
            expect(toDateKey(undefined)).toBeNull();
            expect(toDateKey('알 수 없음')).toBeNull();
        });
    });

    /**
     * 합의된 과금 기준 — "청구월 1일에 재적 중인 당사자 수 × 5,000원".
     * 등록일·종결일 모두 **당일 포함**으로 본다.
     */
    describe('isEnrolledOn — 8/10 등록 → 9/9 종결 시나리오', () => {
        const beneficiary = {
            registrationDate: '2026-08-10',
            terminationDate: '2026-09-09',
            isActive: false,
        };

        it('8월은 미재적 — 8/1 시점에 아직 등록 전이다', () => {
            expect(isEnrolledOn(beneficiary, '2026-08-01')).toBe(false);
        });

        it('9월은 재적 — 9/1 시점에 아직 종결 전이다', () => {
            expect(isEnrolledOn(beneficiary, '2026-09-01')).toBe(true);
        });

        it('10월은 미재적 — 종결일이 지났다', () => {
            expect(isEnrolledOn(beneficiary, '2026-10-01')).toBe(false);
        });

        it('결과적으로 9월 한 달치(5,000원)만 청구된다', () => {
            const months = ['2026-08-01', '2026-09-01', '2026-10-01'];
            const billed = months.filter((basis) => isEnrolledOn(beneficiary, basis));
            expect(billed).toEqual(['2026-09-01']);
            expect(monthlyFeeFor(billed.length)).toBe(5000);
        });
    });

    describe('isEnrolledOn — 경계 포함 규칙', () => {
        it('등록일 당일은 재적이다', () => {
            expect(isEnrolledOn({ registrationDate: '2027-03-01' }, '2027-03-01')).toBe(true);
        });

        it('종결일 당일은 재적이다 (끝 경계 포함)', () => {
            expect(
                isEnrolledOn({ registrationDate: '2027-01-05', terminationDate: '2027-03-01' }, '2027-03-01'),
            ).toBe(true);
        });

        it('월 안에서 등록·종결이 끝나면 어느 달에도 잡히지 않는다', () => {
            const shortStay = { registrationDate: '2027-03-02', terminationDate: '2027-03-30' };
            expect(isEnrolledOn(shortStay, '2027-03-01')).toBe(false);
            expect(isEnrolledOn(shortStay, '2027-04-01')).toBe(false);
        });
    });

    describe('isEnrolledOn — 레거시 문서 하위 호환', () => {
        it('종결일자가 없으면 isActive 가 이용 여부의 진실이다', () => {
            expect(isEnrolledOn({ registrationDate: '2027-01-05', isActive: true }, '2027-03-01')).toBe(true);
            expect(isEnrolledOn({ registrationDate: '2027-01-05', isActive: false }, '2027-03-01')).toBe(false);
        });

        it('종결일자가 있으면 isActive 보다 우선한다', () => {
            // 종결 예정일을 미리 입력하며 isActive 를 먼저 내린 문서
            expect(
                isEnrolledOn(
                    { registrationDate: '2027-01-05', terminationDate: '2027-05-31', isActive: false },
                    '2027-03-01',
                ),
            ).toBe(true);
        });

        it('등록일자가 없으면 생성일시로 판정한다', () => {
            expect(isEnrolledOn({ createdAt: '2027-04-10', isActive: true }, '2027-03-01')).toBe(false);
            expect(isEnrolledOn({ createdAt: '2027-02-10', isActive: true }, '2027-03-01')).toBe(true);
        });

        it('등록일자·생성일시가 모두 없으면 이미 등록된 것으로 본다', () => {
            expect(isEnrolledOn({ isActive: true }, '2027-03-01')).toBe(true);
        });
    });

    describe('countEnrolledOn', () => {
        it('기준일 재적 인원만 센다', () => {
            const beneficiaries = [
                { registrationDate: '2027-01-01', isActive: true },                                  // 재적
                { registrationDate: '2027-03-15', isActive: true },                                  // 기준일 이후 등록
                { registrationDate: '2026-05-01', terminationDate: '2027-02-20', isActive: false },  // 기준일 전 종결
                { registrationDate: '2026-05-01', terminationDate: '2027-03-09', isActive: false },  // 기준월 중 종결 → 재적
            ];
            expect(countEnrolledOn(beneficiaries, '2027-03-01')).toBe(2);
            expect(monthlyFeeFor(countEnrolledOn(beneficiaries, '2027-03-01'))).toBe(10_000);
        });

        it('빈 목록은 0명이다', () => {
            expect(countEnrolledOn([], '2027-03-01')).toBe(0);
        });
    });
});
