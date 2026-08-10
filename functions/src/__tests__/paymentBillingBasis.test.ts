/**
 * 과금 기준(청구월 1일 재적 인원) 판정의 서버 측 단위 테스트.
 *
 * 이 파일은 프론트 정본 `src/lib/billingPolicy.ts` 의 미러인 `utils/payment.ts` 를 검증한다.
 * 두 곳이 갈라지면 화면 안내와 실제 청구액이 어긋나므로, 시나리오를
 * `src/__tests__/lib/billingPolicy.test.ts` 와 **같은 사례**로 맞춰 둔다.
 */
import {
    UNIT_PRICE_PER_BENEFICIARY,
    billingBasisDate,
    countEnrolledOn,
    isEnrolledOn,
    toDateKey,
    toKstYearMonth,
} from "../utils/payment";

/** KST(UTC+9) 기준 시각을 epoch ms 로. 실행 환경 타임존에 영향받지 않는다. */
const kst = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
    Date.UTC(year, month - 1, day, hour - 9, minute);

describe("과금 기준 — 청구월 1일 재적 인원", () => {
    it("단가는 프론트 정본과 같은 5,000원이다", () => {
        expect(UNIT_PRICE_PER_BENEFICIARY).toBe(5000);
    });

    describe("toKstYearMonth / billingBasisDate", () => {
        it("KST 기준으로 청구월을 구한다", () => {
            expect(toKstYearMonth(kst(2027, 3, 15, 12))).toBe("2027-03");
        });

        it("UTC 로는 전달인 시각도 KST 기준 월로 판정한다 (Functions 런타임은 UTC)", () => {
            expect(toKstYearMonth(kst(2027, 4, 1, 0, 30))).toBe("2027-04");
        });

        it("과금 기준일은 청구월 1일이다", () => {
            expect(billingBasisDate("2027-04")).toBe("2027-04-01");
        });
    });

    describe("toDateKey — 서버는 Zod 를 안 거친 raw 값을 받는다", () => {
        it("'YYYY-MM-DD' 문자열은 그대로 쓴다", () => {
            expect(toDateKey("2026-08-10")).toBe("2026-08-10");
        });

        it("Firestore Timestamp 가 하루 앞으로 밀리지 않는다", () => {
            // 2026-08-10 00:00 KST = 2026-08-09T15:00Z
            const timestamp = { toDate: () => new Date(Date.UTC(2026, 7, 9, 15, 0)) };
            expect(toDateKey(timestamp)).toBe("2026-08-10");
        });

        it("빈 값·깨진 값은 null 이다", () => {
            expect(toDateKey("")).toBeNull();
            expect(toDateKey(undefined)).toBeNull();
            expect(toDateKey("알 수 없음")).toBeNull();
        });
    });

    describe("isEnrolledOn — 8/10 등록 → 9/9 종결 시나리오", () => {
        const beneficiary = {
            registrationDate: "2026-08-10",
            terminationDate: "2026-09-09",
            isActive: false,
        };

        it("8월은 미재적 — 8/1 시점에 아직 등록 전이다", () => {
            expect(isEnrolledOn(beneficiary, "2026-08-01")).toBe(false);
        });

        it("9월은 재적 — 9/1 시점에 아직 종결 전이다", () => {
            expect(isEnrolledOn(beneficiary, "2026-09-01")).toBe(true);
        });

        it("10월은 미재적 — 종결일이 지났다", () => {
            expect(isEnrolledOn(beneficiary, "2026-10-01")).toBe(false);
        });
    });

    describe("isEnrolledOn — 경계 포함 규칙", () => {
        it("등록일 당일은 재적이다", () => {
            expect(isEnrolledOn({ registrationDate: "2027-03-01" }, "2027-03-01")).toBe(true);
        });

        it("종결일 당일은 재적이다 (끝 경계 포함)", () => {
            expect(
                isEnrolledOn(
                    { registrationDate: "2027-01-05", terminationDate: "2027-03-01" },
                    "2027-03-01"
                )
            ).toBe(true);
        });

        it("월 안에서 등록·종결이 끝나면 어느 달에도 잡히지 않는다", () => {
            const shortStay = { registrationDate: "2027-03-02", terminationDate: "2027-03-30" };
            expect(isEnrolledOn(shortStay, "2027-03-01")).toBe(false);
            expect(isEnrolledOn(shortStay, "2027-04-01")).toBe(false);
        });
    });

    describe("isEnrolledOn — 레거시 문서 하위 호환", () => {
        it("종결일자가 없으면 isActive 가 이용 여부의 진실이다", () => {
            expect(isEnrolledOn({ registrationDate: "2027-01-05", isActive: true }, "2027-03-01")).toBe(true);
            expect(isEnrolledOn({ registrationDate: "2027-01-05", isActive: false }, "2027-03-01")).toBe(false);
        });

        it("종결일자가 있으면 isActive 보다 우선한다", () => {
            expect(
                isEnrolledOn(
                    { registrationDate: "2027-01-05", terminationDate: "2027-05-31", isActive: false },
                    "2027-03-01"
                )
            ).toBe(true);
        });

        it("등록일자·생성일시가 모두 없으면 이미 등록된 것으로 본다", () => {
            expect(isEnrolledOn({ isActive: true }, "2027-03-01")).toBe(true);
        });
    });

    describe("countEnrolledOn", () => {
        it("기준일 재적 인원만 센다", () => {
            const beneficiaries = [
                { registrationDate: "2027-01-01", isActive: true },
                { registrationDate: "2027-03-15", isActive: true },
                { registrationDate: "2026-05-01", terminationDate: "2027-02-20", isActive: false },
                { registrationDate: "2026-05-01", terminationDate: "2027-03-09", isActive: false },
            ];
            expect(countEnrolledOn(beneficiaries, "2027-03-01")).toBe(2);
        });

        it("빈 목록은 0명이다", () => {
            expect(countEnrolledOn([], "2027-03-01")).toBe(0);
        });
    });
});
