/**
 * syncHolidays — 매일 오전 6시에 공공데이터 포털 공휴일 정보를 가져와 Firestore에 캐싱
 *
 * 임시공휴일(대통령 선거일 등)이 수시로 지정될 수 있으므로 주기적으로 갱신한다.
 * 클라이언트는 Firestore 캐시만 읽고, 공공 API를 직접 호출하지 않는다.
 *
 * 공휴일은 하루 사이에 바뀌는 정보가 아니고 캐시도 이미 채워져 있다.
 * 그래서 외부 API가 응답하지 않는 날은 **그냥 넘기고 다음 날 다시 부른다** — 즉각 재시도로
 * 밀어붙이지 않는다. 대신 "며칠째 못 받아오고 있다"는 상태만 알림으로 드러낸다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineString } from "firebase-functions/params";
import { getFirestore, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { fetchWithRetry } from "../utils/fetchWithRetry";
import { log } from "../utils/helpers";

const HOLIDAY_API_KEY = defineString("HOLIDAY_API_KEY");

/**
 * 아래 네 값은 서로 묶여 있다 — 재시도 예산(worstCaseDurationMs)이 함수 타임아웃 안에 들어와야
 * 외부 API가 무응답일 때 함수가 도중에 강제 종료되지 않는다. 넘기면 요약 로그도 남지 않고
 * 실행 자체가 실패로 집계돼 스케줄러 재시도까지 겹친다. 실제로 그렇게 터졌던 조합이
 * `10초 × 3회 × 2개 연도 순차 = 66초 > 60초`였다. 관계식은 syncHolidays.test.ts가 지킨다.
 */
export const FETCH_TIMEOUT_MS = 15_000; // 공공데이터 포털은 10초를 넘기는 응답이 드물지 않다
export const FETCH_RETRIES = 2;         // 첫 시도 + 2회 = 연도당 최대 3회
export const FETCH_BASE_DELAY_MS = 1_000;
export const FUNCTION_TIMEOUT_SEC = 60;

/** 마지막 완전 성공이 이만큼 지나도록 갱신되지 않으면 사람이 봐야 할 문제로 본다. */
export const STALE_ALERT_DAYS = 7;

/**
 * 한 번의 실행이 최악의 경우 소비하는 시간(ms).
 * 연도들은 병렬로 요청하므로 연도 수와 무관하게 "연도 1개분"이 곧 전체 예산이다.
 */
export function worstCaseDurationMs(): number {
    let backoffMs = 0;
    for (let i = 0; i < FETCH_RETRIES; i++) backoffMs += FETCH_BASE_DELAY_MS * 2 ** i;
    return (FETCH_RETRIES + 1) * FETCH_TIMEOUT_MS + backoffMs;
}

interface HolidayItem {
    isHoliday: string;
    locdate: number | string;
    dateName: string;
}

/**
 * serviceKey는 발급받은 문자열을 **그대로** 붙인다.
 * 공공데이터 포털은 Encoding/Decoding 두 형태의 키를 함께 주는데, 어느 쪽이 등록돼 있는지에 따라
 * encodeURIComponent가 이중 인코딩이 되어 멀쩡한 키를 깨뜨린다. 손대지 말 것.
 */
export function buildHolidayUrl(apiKey: string, year: number): string {
    return (
        `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo` +
        `?serviceKey=${apiKey}&solYear=${year}&numOfRows=100&_type=json`
    );
}

/** 응답 본문을 `{ 'YYYY-MM-DD': '공휴일명' }`으로 정규화한다. 항목이 1건이면 배열이 아니라 객체로 온다. */
export function parseHolidayItems(data: unknown): Record<string, string> {
    const items = (
        data as {
            response?: { body?: { items?: { item?: HolidayItem[] | HolidayItem } } };
        }
    )?.response?.body?.items?.item;

    const map: Record<string, string> = {};
    if (!items) return map;

    for (const item of Array.isArray(items) ? items : [items]) {
        if (item?.isHoliday !== "Y") continue;
        const locdate = String(item.locdate);
        // 형식이 깨진 항목 하나 때문에 그 해 전체를 버리지는 않는다
        if (!/^\d{8}$/.test(locdate)) continue;
        map[`${locdate.slice(0, 4)}-${locdate.slice(4, 6)}-${locdate.slice(6, 8)}`] = item.dateName;
    }
    return map;
}

/**
 * 응답 본문 한 건을 "쓸 수 있는 맵" 또는 "실패"로 가른다.
 *
 * 공공데이터 포털은 서비스 키 오류·일일 트래픽 초과 같은 실패도 **HTTP 200 본문**에 실어 보낸다.
 * 그걸 성공으로 보고 빈 맵을 쓰면 그 해 캐시가 통째로 지워진다 — 에뮬레이터 실측 결과
 * `set({ '2026': {} }, { merge: true })` 는 기존 키를 보존하지 않고 `2026` 을 `{}` 으로 만든다.
 * 그래서 "항목 0개"는 성공이 아니라 실패로 취급한다. 대한민국 공휴일이 0개인 해는 없다.
 */
export function interpretBody(data: unknown): { map?: Record<string, string>; error?: string } {
    const header = (data as { response?: { header?: { resultCode?: string; resultMsg?: string } } })?.response?.header;
    const code = header?.resultCode;
    if (typeof code === "string" && code !== "00") {
        return { error: `포털 응답 오류 ${code}${header?.resultMsg ? ` (${header.resultMsg})` : ""}` };
    }

    const map = parseHolidayItems(data);
    if (Object.keys(map).length === 0) {
        return { error: "응답에 공휴일 항목이 없음 (본문 형식 변경 또는 오류 응답) — 기존 캐시를 지키려고 쓰지 않는다" };
    }
    return { map };
}

/**
 * 오늘 실패가 "내일 다시 부르면 그만"인지, 사람이 봐야 할 상태인지 가른다.
 * 캐시에 올해 공휴일이 아예 없으면 앱이 당장 공휴일을 모르는 상태라 미룰 수 없고,
 * 마지막 완전 성공이 STALE_ALERT_DAYS 넘게 지났다면 하루 이틀 문제가 아니다.
 */
export function evaluateFailure(
    cached: { years: string[]; lastFullSyncAtMs: number | null },
    currentYear: number,
    nowMs: number,
): { severity: "ERROR" | "WARNING"; reason: string } {
    if (!cached.years.includes(String(currentYear))) {
        return { severity: "ERROR", reason: `${currentYear}년 공휴일 캐시가 비어 있어 앱이 공휴일을 인식하지 못합니다` };
    }
    // lastFullSyncAt 이 없으면 이 필드를 쓰기 전에 채워진 캐시다 — 데이터 자체는 있으므로 미룬다.
    if (cached.lastFullSyncAtMs !== null && (nowMs - cached.lastFullSyncAtMs) / 86_400_000 >= STALE_ALERT_DAYS) {
        return { severity: "ERROR", reason: `공휴일 캐시가 ${STALE_ALERT_DAYS}일 이상 갱신되지 않았습니다` };
    }
    return { severity: "WARNING", reason: "캐시가 아직 유효합니다 — 내일 실행이 다시 시도합니다" };
}

/** 실패 경보 수위를 정하려고 캐시 문서에서 필요한 것만 추린다. */
export function readCachedState(snapshot: DocumentSnapshot): { years: string[]; lastFullSyncAtMs: number | null } {
    const data = snapshot.exists ? snapshot.data() ?? {} : {};
    // instanceof 로 좁히지 않고 toMillis 유무로 본다 — Timestamp 클래스가 여러 벌 로드되면
    // (admin SDK 중첩 설치, 테스트 모킹) instanceof 가 조용히 false 가 되어 판정이 뒤집힌다.
    const lastFullSyncAt = data.lastFullSyncAt as { toMillis?: () => number } | undefined;
    return {
        years: Object.keys(data).filter((key) => /^\d{4}$/.test(key)),
        lastFullSyncAtMs: typeof lastFullSyncAt?.toMillis === "function" ? lastFullSyncAt.toMillis() : null,
    };
}

interface YearResult {
    year: number;
    map?: Record<string, string>;
    error?: string;
}

async function fetchHolidaysForYear(apiKey: string, year: number): Promise<YearResult> {
    try {
        const response = await fetchWithRetry(buildHolidayUrl(apiKey, year), {
            timeoutMs: FETCH_TIMEOUT_MS,
            retries: FETCH_RETRIES,
            baseDelayMs: FETCH_BASE_DELAY_MS,
        });
        if (!response.ok) return { year, error: `HTTP ${response.status}` };
        return { year, ...interpretBody(await response.json()) };
    } catch (err: unknown) {
        return { year, error: (err as Error).message };
    }
}

export const syncHolidaysScheduled = onSchedule(
    {
        // 매일 06:00 KST — 실패한 날은 그냥 넘기고 다음 날 실행이 따라잡는 것이 재시도 전략이다.
        schedule: "0 6 * * *",
        timeZone: "Asia/Seoul",
        // 스케줄러 재시도는 두지 않는다. 같은 외부 장애를 몇 분 안에 다시 두드려봐야 성공률은
        // 그대로면서 알림만 배로 늘어난다(과거 이 조합으로 장애 1건이 알림 8건이 됐다).
        retryCount: 0,
        timeoutSeconds: FUNCTION_TIMEOUT_SEC,
    },
    async () => {
        try {
            const db = getFirestore();
            const apiKey = HOLIDAY_API_KEY.value();
            const currentYear = new Date().getFullYear();
            const yearsToFetch = [currentYear, currentYear + 1];
            const docRef = db.collection("system").doc("holidays");

            // 병렬 — 순차로 돌리면 연도 수만큼 예산이 곱해져 함수 타임아웃을 넘긴다(위 주석 참고).
            const results = await Promise.all(yearsToFetch.map((year) => fetchHolidaysForYear(apiKey, year)));

            const holidaysData: Record<string, unknown> = {};
            for (const result of results) {
                if (!result.map) continue;
                holidaysData[String(result.year)] = result.map;
                log("INFO", "syncHolidays", `${result.year}년 공휴일 ${Object.keys(result.map).length}개 조회 완료`);
            }

            const failed = results.filter((result) => !result.map);

            // 전부 성공한 날만 시계를 되감는다 — 한 해라도 놓쳤다면 "며칠째 못 받는 중"으로 계속 세야 한다.
            if (failed.length === 0) holidaysData.lastFullSyncAt = Timestamp.now();

            if (Object.keys(holidaysData).length > 0) {
                await docRef.set(holidaysData, { merge: true });
                log("INFO", "syncHolidays", "Firestore 공휴일 캐시 갱신 완료");
            }

            if (failed.length === 0) return;

            // 실패는 연도별로 쪼개지 않고 실행당 1건으로 묶는다.
            const detail = failed.map((result) => `${result.year}년: ${result.error}`).join(" / ");
            const { severity, reason } = evaluateFailure(readCachedState(await docRef.get()), currentYear, Date.now());
            log(
                severity,
                "syncHolidays",
                `공휴일 API 호출 실패 (${failed.length}/${yearsToFetch.length}개 연도) — ${reason}`,
                { detail },
            );
        } catch (error: unknown) {
            log("ERROR", "syncHolidays", "공휴일 동기화 실패", { error: (error as Error).message });
        }
    }
);
