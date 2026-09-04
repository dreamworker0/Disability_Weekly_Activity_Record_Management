/**
 * holidayProxy — 공공데이터 포털 공휴일 API 프록시
 */
import { defineString } from "firebase-functions/params";
import { createAuthenticatedProxy } from "../utils/createAuthenticatedProxy";
import { fetchWithRetry } from "../utils/fetchWithRetry";
import { log } from "../utils/helpers";

const HOLIDAY_API_KEY = defineString("HOLIDAY_API_KEY");

/** 쿼리 파라미터에서 첫 값 하나만 뽑는다(express 는 같은 키가 반복되면 배열로 준다). */
function firstValue(v: unknown): string {
    if (Array.isArray(v)) return typeof v[0] === "string" ? v[0] : "";
    return typeof v === "string" ? v : "";
}

export const holidayProxy = createAuthenticatedProxy("holidayProxy", async (req, res) => {
    // 두 값 모두 **검증 없이 업스트림 URL 에 보간**되고 있었다. 쿼리 문자열은 호출자가 정하는
    // 값이라, 그대로 넣으면 `&`·`#` 등으로 뒤 파라미터(`_type=json`)를 잘라내거나 새 파라미터를
    // 주입해 업스트림 요청을 조작할 수 있다. 형식을 못 박고 인코딩한다.
    const solYear = firstValue(req.query.solYear);
    const numOfRowsRaw = firstValue(req.query.numOfRows);

    if (!/^\d{4}$/.test(solYear)) {
        res.status(400).json({ error: "solYear must be a 4-digit year" });
        return;
    }

    // 기본 50 — 한 해 공휴일이 20건 남짓이라 충분하다. 상한을 둬 업스트림 부하도 막는다.
    const numOfRows = numOfRowsRaw === "" ? 50 : Number(numOfRowsRaw);
    if (!Number.isInteger(numOfRows) || numOfRows < 1 || numOfRows > 100) {
        res.status(400).json({ error: "numOfRows must be an integer between 1 and 100" });
        return;
    }

    const apiKey = HOLIDAY_API_KEY.value();
    const url =
        `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo` +
        // apiKey 는 우리가 관리하는 시크릿이고 공공데이터포털 키는 이미 URL 인코딩된 형태로
        // 발급되는 경우가 있어 **다시 인코딩하지 않는다**(이중 인코딩 시 401 이 난다).
        // 주입 위험은 호출자가 정하는 아래 두 값에만 있다.
        `?serviceKey=${apiKey}` +
        `&solYear=${encodeURIComponent(solYear)}` +
        `&numOfRows=${numOfRows}&_type=json`;

    const response = await fetchWithRetry(url, {
        timeoutMs: 5000,
        retries: 2, // 2번 추가 재시도 (총 3번)
    });
    const data = await response.json();

    log("INFO", "holidayProxy", `공휴일 조회 완료: ${solYear}년`);
    res.status(200).json(data);
});
