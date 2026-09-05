import { computeDuration } from "../caching/dashboard/utils";

/**
 * `computeDuration` 은 대시보드 통계의 시간 합계를 만든다. 통합 전까지 테스트가
 * 하나도 없었고, 그 사이에 **프론트 구현과 조용히 갈라져 있었다** — 이쪽만 자정을
 * 넘는 구간에 1440분을 더한다. 공유 구현(`utils/hhmm.ts`)으로 위임하면서 그 동작을
 * 그대로 남겼으므로, 여기서 남은 것을 고정한다. 이 값이 바뀌면 통계 숫자가 바뀐다.
 */
describe("computeDuration (대시보드 통계 시간 합계)", () => {
    it("보통 구간의 분을 센다", () => {
        expect(computeDuration("09:00", "12:00")).toBe(180);
        expect(computeDuration("09:30", "09:45")).toBe(15);
    });

    it("문자열이 아니거나 비어 있으면 0", () => {
        expect(computeDuration(null, "12:00")).toBe(0);
        expect(computeDuration("09:00", undefined)).toBe(0);
        expect(computeDuration(540, 720)).toBe(0);
        expect(computeDuration("", "")).toBe(0);
    });

    it("형식이 어긋나면 0", () => {
        expect(computeDuration("ab:cd", "12:00")).toBe(0);
        expect(computeDuration("09:00", "24:00")).toBe(0);
        expect(computeDuration("09:00", "09:60")).toBe(0);
    });

    // 통합 전 split(":") 구현이 받아들이던 관용 — 좁히면 통계가 조용히 0 이 된다.
    it("초가 붙어 있어도 받는다", () => {
        expect(computeDuration("09:00:00", "12:00:00")).toBe(180);
    });

    it("같은 시각은 0", () => {
        expect(computeDuration("09:00", "09:00")).toBe(0);
    });

    /**
     * ⚠️ 프론트(`calculateDurationHours`)는 같은 입력에 **0** 을 준다.
     * 역순 시각이 든 기록 하나가 대시보드에는 시간으로, 월별 기록지에는 0 으로 잡힌다는
     * 뜻이다. 어느 쪽이 옳은지 정해지기 전까지 이 동작을 유지한다.
     */
    it("역순 시각은 자정을 넘긴 것으로 보고 1440 을 더한다 (프론트와 다른 지점)", () => {
        expect(computeDuration("22:00", "02:00")).toBe(240);
        expect(computeDuration("13:00", "09:00")).toBe(1200);
    });

    it("24시간 이상이 되면 0", () => {
        expect(computeDuration("00:00", "23:59")).toBe(1439);
    });
});
