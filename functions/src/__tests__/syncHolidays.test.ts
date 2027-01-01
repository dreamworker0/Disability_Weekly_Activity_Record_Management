/**
 * syncHolidays — 공휴일 캐시 스케줄러의 회귀 테스트.
 *
 * 2026-08 장애: 연도별 fetch 를 순차로 돌려 재시도 예산(10초 × 3회 × 2개 연도 = 66초)이
 * 함수 타임아웃 60초를 넘겼다. 함수가 강제 종료 → 실행 실패로 집계 → 스케줄러가 3회 더 재시도해
 * 외부 API 장애 1건이 Discord 알림 8건이 됐다. 예산 관계식과 경보 수위를 여기서 고정한다.
 */
// 모듈 로드 시 초기화되는 외부 의존성만 차단하고, 순수 함수를 그대로 가져온다.
// (실제 firebase-admin/firestore 를 끌어오면 google-gax → ESM uuid 까지 딸려와 로드에 실패한다)
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(),
    Timestamp: {
        now: () => ({ toMillis: () => Date.now() }),
        fromMillis: (ms: number) => ({ toMillis: () => ms }),
    },
}));
jest.mock("firebase-functions/v2/scheduler", () => ({
    onSchedule: (_opts: unknown, handler: (...args: unknown[]) => unknown) => handler,
}));
jest.mock("firebase-functions/params", () => ({
    defineString: () => ({ value: () => "TEST_KEY" }),
}));
jest.mock("../utils/helpers", () => ({ log: jest.fn() }));
jest.mock("../utils/fetchWithRetry", () => ({ fetchWithRetry: jest.fn() }));

import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { toKstYearMonth } from "../utils/billingDate";
import { fetchWithRetry } from "../utils/fetchWithRetry";
import {
    FETCH_RETRIES,
    FETCH_TIMEOUT_MS,
    FUNCTION_TIMEOUT_SEC,
    STALE_ALERT_DAYS,
    buildHolidayUrl,
    evaluateFailure,
    interpretBody,
    parseHolidayItems,
    readCachedState,
    runSyncHolidays,
    worstCaseDurationMs,
} from "../scheduler/syncHolidays";

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 7, 10);

describe("syncHolidays — 재시도 예산", () => {
    it("최악의 소요 시간이 함수 타임아웃 안에 들어온다", () => {
        expect(worstCaseDurationMs()).toBeLessThan(FUNCTION_TIMEOUT_SEC * 1000);
    });

    it("여유가 최소 10초는 남는다 (Firestore 쓰기·콜드스타트 몫)", () => {
        expect(FUNCTION_TIMEOUT_SEC * 1000 - worstCaseDurationMs()).toBeGreaterThanOrEqual(10_000);
    });

    it("장애 당시 조합(10초 × 3회 × 2개 연도 순차)은 예산을 넘겼다", () => {
        const sequentialTwoYears = 2 * (3 * 10_000 + 1_000 + 2_000);
        expect(sequentialTwoYears).toBeGreaterThan(FUNCTION_TIMEOUT_SEC * 1000);
    });

    it("연도별 시도 횟수는 3회다", () => {
        expect(FETCH_RETRIES + 1).toBe(3);
        expect(FETCH_TIMEOUT_MS).toBeGreaterThan(10_000); // 공공데이터 포털은 10초를 넘기곤 한다
    });
});

describe("buildHolidayUrl", () => {
    it("연도와 JSON 타입을 쿼리에 담는다", () => {
        const url = buildHolidayUrl("KEY", 2026);
        expect(url).toContain("solYear=2026");
        expect(url).toContain("_type=json");
        expect(url).toContain("numOfRows=100");
    });

    it("serviceKey 를 인코딩하지 않고 그대로 넣는다 (이중 인코딩 방지)", () => {
        expect(buildHolidayUrl("a+b/c==", 2026)).toContain("serviceKey=a+b/c==");
    });
});

describe("parseHolidayItems", () => {
    const item = (locdate: number | string, dateName: string, isHoliday = "Y") => ({ locdate, dateName, isHoliday });
    const wrap = (i: unknown) => ({ response: { body: { items: { item: i } } } });

    it("배열 응답을 날짜 맵으로 바꾼다", () => {
        expect(parseHolidayItems(wrap([item(20260101, "1월1일"), item(20260606, "현충일")]))).toEqual({
            "2026-01-01": "1월1일",
            "2026-06-06": "현충일",
        });
    });

    it("항목이 1건이면 배열이 아니라 객체로 오는데 이것도 처리한다", () => {
        expect(parseHolidayItems(wrap(item(20260101, "1월1일")))).toEqual({ "2026-01-01": "1월1일" });
    });

    it("isHoliday 가 N 인 항목은 제외한다", () => {
        expect(parseHolidayItems(wrap([item(20260101, "1월1일"), item(20260214, "정월대보름", "N")]))).toEqual({
            "2026-01-01": "1월1일",
        });
    });

    it("형식이 깨진 항목은 버리되 나머지는 살린다", () => {
        expect(parseHolidayItems(wrap([item("2026", "깨진값"), item(20260606, "현충일")]))).toEqual({
            "2026-06-06": "현충일",
        });
    });

    it("items 가 없거나 응답이 비어도 빈 맵을 준다 (throw 하지 않는다)", () => {
        expect(parseHolidayItems(wrap(undefined))).toEqual({});
        expect(parseHolidayItems({})).toEqual({});
        expect(parseHolidayItems(null)).toEqual({});
    });
});

describe("interpretBody — 빈 응답이 캐시를 지우지 못하게 막는다", () => {
    const wrap = (item: unknown, header?: Record<string, string>) => ({
        response: { ...(header ? { header } : {}), body: { items: { item } } },
    });
    const item = (locdate: number, dateName: string) => ({ locdate, dateName, isHoliday: "Y" });

    it("정상 응답(resultCode 00)은 맵을 준다", () => {
        const result = interpretBody(wrap([item(20260101, "1월1일")], { resultCode: "00", resultMsg: "NORMAL SERVICE." }));
        expect(result.map).toEqual({ "2026-01-01": "1월1일" });
        expect(result.error).toBeUndefined();
    });

    it("header 가 없는 응답도 항목만 있으면 통과시킨다", () => {
        expect(interpretBody(wrap([item(20260606, "현충일")])).map).toEqual({ "2026-06-06": "현충일" });
    });

    it("HTTP 200 이어도 resultCode 가 00 이 아니면 실패로 본다 (키 오류·트래픽 초과)", () => {
        const result = interpretBody(
            wrap([], { resultCode: "22", resultMsg: "LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR" }),
        );
        expect(result.map).toBeUndefined();
        expect(result.error).toContain("22");
        expect(result.error).toContain("LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR");
    });

    it("항목이 0개면 실패로 본다 — 빈 맵을 쓰면 merge:true 라도 그 해 캐시가 지워진다", () => {
        expect(interpretBody(wrap([])).map).toBeUndefined();
        expect(interpretBody(wrap(undefined)).map).toBeUndefined();
        expect(interpretBody({}).map).toBeUndefined();
    });

    it("isHoliday 가 전부 N 이라 걸러진 경우도 실패로 본다", () => {
        const result = interpretBody(wrap([{ locdate: 20260214, dateName: "정월대보름", isHoliday: "N" }]));
        expect(result.map).toBeUndefined();
        expect(result.error).toContain("공휴일 항목이 없음");
    });
});

describe("readCachedState", () => {
    const snap = (exists: boolean, data?: Record<string, unknown>) =>
        ({ exists, data: () => data }) as never;

    it("연도 키만 골라내고 lastFullSyncAt 을 ms 로 바꾼다", () => {
        const state = readCachedState(
            snap(true, {
                "2026": { "2026-01-01": "1월1일" },
                "2027": {},
                lastFullSyncAt: Timestamp.fromMillis(NOW),
            }),
        );
        expect(state.years.sort()).toEqual(["2026", "2027"]);
        expect(state.lastFullSyncAtMs).toBe(NOW);
    });

    it("문서가 없으면 빈 상태로 본다", () => {
        expect(readCachedState(snap(false))).toEqual({ years: [], lastFullSyncAtMs: null });
    });

    it("lastFullSyncAt 이 없는 예전 캐시도 읽는다", () => {
        expect(readCachedState(snap(true, { "2026": {} })).lastFullSyncAtMs).toBeNull();
    });
});

describe("evaluateFailure — 실패를 언제 사람에게 알릴지", () => {
    const cached = (years: string[], lastFullSyncAtMs: number | null) => ({ years, lastFullSyncAtMs });

    it("캐시가 어제까지 멀쩡했으면 WARNING — 내일 다시 부르면 된다", () => {
        const { severity } = evaluateFailure(cached(["2026", "2027"], NOW - DAY_MS), 2026, NOW);
        expect(severity).toBe("WARNING");
    });

    it("올해 공휴일이 캐시에 아예 없으면 ERROR — 미룰 수 없다", () => {
        const { severity, reason } = evaluateFailure(cached(["2025"], NOW - DAY_MS), 2026, NOW);
        expect(severity).toBe("ERROR");
        expect(reason).toContain("2026");
    });

    it(`마지막 성공이 ${STALE_ALERT_DAYS}일 넘게 지났으면 ERROR`, () => {
        const { severity } = evaluateFailure(cached(["2026"], NOW - STALE_ALERT_DAYS * DAY_MS), 2026, NOW);
        expect(severity).toBe("ERROR");
    });

    it(`${STALE_ALERT_DAYS}일 직전까지는 WARNING 을 유지한다`, () => {
        const { severity } = evaluateFailure(cached(["2026"], NOW - (STALE_ALERT_DAYS * DAY_MS - 1)), 2026, NOW);
        expect(severity).toBe("WARNING");
    });

    it("lastFullSyncAt 이 없는 예전 캐시라도 올해 데이터가 있으면 WARNING", () => {
        const { severity } = evaluateFailure(cached(["2026"], null), 2026, NOW);
        expect(severity).toBe("WARNING");
    });
});

/**
 * 2027-01-01 사고: 형제 앱이 새해 첫날 2028년을 못 받았다고 ERROR 를 보냈다.
 * 이 앱은 내년분 실패가 `lastFullSyncAt` 을 묶어 두어 7일 뒤부터 매일 ERROR 가 날 상태였다.
 */
describe("runSyncHolidays — 경보는 올해 공휴일만 본다", () => {
    const CURRENT = Number(toKstYearMonth().slice(0, 4));
    const NEXT = CURRENT + 1;
    const set = jest.fn();

    /** ok 에 든 연도만 공휴일을 돌려주고, 나머지는 빈 응답(고시 전)을 준다. */
    const setup = (ok: number[], cachedDoc: Record<string, unknown>) => {
        (fetchWithRetry as jest.Mock).mockImplementation(async (url: string) => {
            const year = Number(/solYear=(\d{4})/.exec(url)?.[1]);
            const item = { isHoliday: "Y", locdate: `${year}0101`, dateName: "1월1일" };
            const items = ok.includes(year) ? { item } : "";
            return { ok: true, json: async () => ({ response: { header: { resultCode: "00" }, body: { items } } }) };
        });
        (getFirestore as jest.Mock).mockReturnValue({
            collection: () => ({
                doc: () => ({ set, get: async () => ({ exists: true, data: () => cachedDoc }) }),
            }),
        });
    };
    const severities = () => (log as jest.Mock).mock.calls.map(([severity]) => severity);
    const stale = () => Timestamp.fromMillis(Date.now() - (STALE_ALERT_DAYS + 1) * DAY_MS);

    beforeEach(() => jest.clearAllMocks());

    it("내년분만 못 받으면 마지막 성공이 오래됐어도 INFO 로만 남기고 시계를 되감는다", async () => {
        setup([CURRENT], { [CURRENT]: {}, lastFullSyncAt: stale() });
        await runSyncHolidays();

        expect(new Set(severities())).toEqual(new Set(["INFO"]));
        const saved = set.mock.calls[0][0];
        expect(saved).toHaveProperty("lastFullSyncAt");
        // 못 받은 해의 키를 쓰면 기존 캐시가 지워진다
        expect(saved).not.toHaveProperty(String(NEXT));
    });

    it("올해분을 오래 못 받으면 내년분을 받았어도 ERROR 를 1건 보낸다", async () => {
        setup([NEXT], { [CURRENT]: {}, lastFullSyncAt: stale() });
        await runSyncHolidays();

        expect(severities().filter((s) => s === "ERROR")).toHaveLength(1);
        expect(set.mock.calls[0][0]).not.toHaveProperty("lastFullSyncAt");
    });

    it("1월 1일 00:05 KST 실행은 새해를 올해로 본다 (UTC 로는 아직 전날)", async () => {
        const now = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2028-01-01T00:05:00+09:00"));
        try {
            setup([], {});
            await runSyncHolidays();
        } finally {
            now.mockRestore();
        }

        const errors = (log as jest.Mock).mock.calls.filter(([severity]) => severity === "ERROR");
        expect(errors).toHaveLength(1);
        expect(errors[0][2]).toContain("2028년");
    });
});
