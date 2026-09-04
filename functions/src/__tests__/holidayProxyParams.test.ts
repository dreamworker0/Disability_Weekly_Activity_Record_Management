/**
 * holidayProxy — 쿼리 파라미터 검증.
 *
 * `solYear` 와 `numOfRows` 는 **호출자가 정하는 값**인데 검증 없이 업스트림 URL 에 보간되고
 * 있었다. 쿼리 문자열에 `&`·`#` 을 넣으면 뒤 파라미터(`_type=json`)를 잘라내거나 새 파라미터를
 * 주입해 업스트림 요청을 조작할 수 있다. 여기서는 **어떤 URL 이 실제로 만들어지는가** 를 본다.
 *
 * `serviceKey` 는 일부러 인코딩하지 않는다 — 공공데이터포털 키는 이미 URL 인코딩된 형태로
 * 발급되는 경우가 있어 다시 인코딩하면 401 이 난다(`scheduler/syncHolidays.ts:49` 와 같은 이유).
 * 그 값은 우리가 관리하는 시크릿이라 주입 위험이 없다.
 */
type ProxyHandler = (req: unknown, res: unknown, uid: string) => Promise<void>;

let capturedHandler: ProxyHandler;
const mockFetchWithRetry = jest.fn();

jest.mock("../utils/createAuthenticatedProxy", () => ({
    // 인증·레이트리밋 래퍼를 벗기고 핸들러만 붙잡는다.
    createAuthenticatedProxy: (_name: string, handler: ProxyHandler) => {
        capturedHandler = handler;
        return handler;
    },
}));

jest.mock("../utils/fetchWithRetry", () => ({
    fetchWithRetry: (...args: unknown[]) => mockFetchWithRetry(...args),
}));

jest.mock("../utils/helpers", () => ({ log: jest.fn() }));

jest.mock("firebase-functions/params", () => ({
    defineString: () => ({ value: () => "TEST%2BKEY%3D%3D" }),
}));

import "../api/holidayProxy";

/** express Response 흉내 — status/json 을 기록한다. */
function fakeRes() {
    const state: { code?: number; body?: unknown } = {};
    const res = {
        status(code: number) {
            state.code = code;
            return res;
        },
        json(body: unknown) {
            state.body = body;
            return res;
        },
    };
    return { res, state };
}

async function call(query: Record<string, unknown>) {
    const { res, state } = fakeRes();
    await capturedHandler({ query }, res, "uid-1");
    return state;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFetchWithRetry.mockResolvedValue({ json: async () => ({ response: {} }) });
});

/** fetch 에 실제로 넘어간 URL. */
const fetchedUrl = () => mockFetchWithRetry.mock.calls[0][0] as string;

describe("holidayProxy — 정상 요청", () => {
    it("4자리 연도로 업스트림을 호출한다", async () => {
        const state = await call({ solYear: "2026" });

        expect(state.code).toBe(200);
        expect(fetchedUrl()).toBe(
            "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo" +
            "?serviceKey=TEST%2BKEY%3D%3D&solYear=2026&numOfRows=50&_type=json",
        );
    });

    it("numOfRows 를 지정할 수 있다", async () => {
        await call({ solYear: "2026", numOfRows: "10" });
        expect(fetchedUrl()).toContain("&numOfRows=10&");
    });

    it("serviceKey 는 다시 인코딩하지 않는다 (이중 인코딩 시 401)", async () => {
        await call({ solYear: "2026" });
        expect(fetchedUrl()).toContain("serviceKey=TEST%2BKEY%3D%3D");
        expect(fetchedUrl()).not.toContain("TEST%252B");
    });
});

describe("holidayProxy — solYear 검증", () => {
    it("파라미터 주입을 거부한다 (업스트림 요청 조작 차단)", async () => {
        for (const bad of [
            "2026&numOfRows=9999",
            "2026&serviceKey=attacker",
            "2026#",
            "2026/../other",
            "../../etc/passwd",
            "<script>",
        ]) {
            const state = await call({ solYear: bad });
            expect(state.code).toBe(400);
        }
        expect(mockFetchWithRetry).not.toHaveBeenCalled();
    });

    it("4자리가 아닌 값·빈 값을 거부한다", async () => {
        for (const bad of ["", "26", "20266", "abcd", " 2026"]) {
            expect((await call({ solYear: bad })).code).toBe(400);
        }
        expect((await call({})).code).toBe(400);
    });

    it("배열로 와도 첫 값만 보고, 그 값이 부적합하면 거부한다", async () => {
        // express 는 같은 키가 반복되면 배열을 준다 — 예전 코드는 배열을 그대로 보간했다.
        expect((await call({ solYear: ["2026&x=1", "2026"] })).code).toBe(400);
    });

    it("배열의 첫 값이 정상이면 그것만 쓴다", async () => {
        await call({ solYear: ["2026", "1999"] });
        expect(fetchedUrl()).toContain("solYear=2026");
        expect(fetchedUrl()).not.toContain("1999");
    });
});

describe("holidayProxy — numOfRows 검증", () => {
    it("정수 범위(1~100) 밖을 거부한다", async () => {
        for (const bad of ["0", "-1", "101", "99999", "1.5", "abc", "10&x=1"]) {
            const state = await call({ solYear: "2026", numOfRows: bad });
            expect(state.code).toBe(400);
        }
        expect(mockFetchWithRetry).not.toHaveBeenCalled();
    });

    it("생략하면 기본값 50 을 쓴다", async () => {
        await call({ solYear: "2026" });
        expect(fetchedUrl()).toContain("&numOfRows=50&");
    });

    it("경계값 1 과 100 은 통과한다", async () => {
        expect((await call({ solYear: "2026", numOfRows: "1" })).code).toBe(200);
        expect((await call({ solYear: "2026", numOfRows: "100" })).code).toBe(200);
    });
});
