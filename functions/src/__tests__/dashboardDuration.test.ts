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
     * ⚠️ 예전에는 이 경로만 1440 을 더해 `13:00~09:00` 오타 하나가 20시간짜리 활동이
     * 됐다. 지금은 프론트(`calculateDurationHours`)와 같은 값을 준다 — 두 화면의 숫자가
     * 어긋나지 않는 것이 이 통일의 요점이다.
     */
    it("역순 시각은 0 이다 — 1440 을 더하지 않는다", () => {
        expect(computeDuration("22:00", "02:00")).toBe(0);
        expect(computeDuration("13:00", "09:00")).toBe(0);
    });

    it("하루 미만의 최대 구간은 그대로 센다", () => {
        expect(computeDuration("00:00", "23:59")).toBe(1439);
    });
});
