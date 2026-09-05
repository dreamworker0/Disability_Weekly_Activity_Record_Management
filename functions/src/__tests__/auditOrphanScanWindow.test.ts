/**
 * auditOrphanReferences — 스캔 창 계산.
 *
 * 이 잡은 전체 기간을 매주 훑고 있었다. ADR-0007 의 일 1회 대시보드 풀스캔과 합쳐
 * 읽기 비용이 **이력 총량에 비례해 계속 커지는** 구조였다.
 *
 * 창을 걸어 비용을 줄이되, **영구 공백을 만들지 않는 것**이 이 변경의 핵심이다 —
 * 창만 보면 "오래된 이용자를 오늘 지웠을 때 그 사람의 3년 전 기록" 이 영원히 보고되지 않는다.
 * 그래서 매월 첫 실행은 전체를 훑는다. 그 경계를 여기서 고정한다.
 */
import { isFullScanRun, windowStart } from "../scheduler/auditOrphanReferences";

/** KST 기준 날짜로 Date 를 만든다(스케줄이 Asia/Seoul 이다). */
const kst = (iso: string) => new Date(`${iso}T03:00:00+09:00`);

describe("isFullScanRun — 매월 첫 실행만 전체", () => {
    it.each(["2026-09-01", "2026-09-05", "2026-09-07"])(
        "%s (매월 1~7일) 은 전체 스캔이다",
        (day) => expect(isFullScanRun(kst(day))).toBe(true),
    );

    it.each(["2026-09-08", "2026-09-14", "2026-09-21", "2026-09-30"])(
        "%s 은 창 스캔이다",
        (day) => expect(isFullScanRun(kst(day))).toBe(false),
    );

    it("주 1회 실행이므로 한 달에 정확히 한 번 전체 스캔이 된다", () => {
        // 2026-09 의 일요일들(스케줄은 매주 일요일 03:00 KST)
        const sundays = ["2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27"];
        const fullScans = sundays.filter((d) => isFullScanRun(kst(d)));
        expect(fullScans).toEqual(["2026-09-06"]);
    });
});

describe("windowStart — 13개월 창", () => {
    it("date 필드는 'YYYY-MM-DD' 경계를 준다", () => {
        // 2026-09 기준 13개월 창 → 2025-09-01 부터
        expect(windowStart(kst("2026-09-14"), "date")).toBe("2025-09-01");
    });

    it("yearMonth 필드는 'YYYY-MM' 경계를 준다 (문자열 비교가 그대로 성립)", () => {
        expect(windowStart(kst("2026-09-14"), "yearMonth")).toBe("2025-09");
    });

    it("연도 경계를 넘어간다", () => {
        expect(windowStart(kst("2026-01-14"), "date")).toBe("2025-01-01");
        expect(windowStart(kst("2026-03-14"), "yearMonth")).toBe("2025-03");
    });

    it("창이 지난 회계연도 전체를 덮는다 (13개월인 이유)", () => {
        // 어느 시점에 실행하든 '작년 같은 달' 이 창 안에 들어온다.
        const start = windowStart(kst("2026-12-28"), "yearMonth");
        expect(start).toBe("2025-12");
        expect(start <= "2025-12").toBe(true);
    });
});
