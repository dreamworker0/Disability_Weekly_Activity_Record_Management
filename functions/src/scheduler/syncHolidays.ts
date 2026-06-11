/**
 * syncHolidays — 매주 월요일 오전 6시에 공공데이터 포털 공휴일 정보를 가져와 Firestore에 캐싱
 *
 * 임시공휴일(대통령 선거일 등)이 수시로 지정될 수 있으므로 매주 갱신한다.
 * 클라이언트는 Firestore 캐시만 읽고, 공공 API를 직접 호출하지 않는다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineString } from "firebase-functions/params";
import { getFirestore } from "firebase-admin/firestore";
import { fetchWithRetry } from "../utils/fetchWithRetry";
import { log } from "../utils/helpers";

const HOLIDAY_API_KEY = defineString("HOLIDAY_API_KEY");

export const syncHolidaysScheduled = onSchedule(
    {
        schedule: "0 6 * * 1",   // 매주 월요일 오전 6시
        timeZone: "Asia/Seoul",
        retryCount: 3,
        timeoutSeconds: 60,
    },
    async () => {
        try {
            const db = getFirestore();
            const apiKey = HOLIDAY_API_KEY.value();
            const currentYear = new Date().getFullYear();
            const yearsToFetch = [currentYear, currentYear + 1];

            const docRef = db.collection("system").doc("holidays");

            const holidaysData: Record<string, Record<string, string>> = {};

            for (const year of yearsToFetch) {
                const url =
                    `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo` +
                    `?serviceKey=${apiKey}&solYear=${year}&numOfRows=100&_type=json`;

                try {
                    const response = await fetchWithRetry(url, {
                        timeoutMs: 10000,
                        retries: 2,
                    });
                    if (!response.ok) {
                        log("ERROR", "syncHolidays", `공휴일 API 응답 오류 (${year}년): ${response.status}`);
                        continue;
                    }

                    const data = await response.json() as {
                        response?: { body?: { items?: { item?: { isHoliday: string; locdate: number; dateName: string }[] | { isHoliday: string; locdate: number; dateName: string } } } };
                    };
                    const items = data?.response?.body?.items?.item;

                    const map: Record<string, string> = {};
                    if (items) {
                        const list = Array.isArray(items) ? items : [items];
                        list.forEach((item) => {
                            if (item.isHoliday === "Y") {
                                const locdate = String(item.locdate);
                                const dateStr = `${locdate.slice(0, 4)}-${locdate.slice(4, 6)}-${locdate.slice(6, 8)}`;
                                map[dateStr] = item.dateName;
                            }
                        });
                    }

                    holidaysData[year] = map;
                    log("INFO", "syncHolidays", `${year}년 공휴일 ${Object.keys(map).length}개 조회 완료`);
                } catch (fetchErr: unknown) {
                    log("ERROR", "syncHolidays", `${year}년 공휴일 API 호출 실패`, { error: (fetchErr as Error).message });
                }
            }

            if (Object.keys(holidaysData).length > 0) {
                await docRef.set(holidaysData, { merge: true });
                log("INFO", "syncHolidays", "Firestore 공휴일 캐시 갱신 완료");
            } else {
                log("WARNING", "syncHolidays", "가져온 공휴일 데이터 없음, Firestore 갱신 건너뜀");
            }
        } catch (error: unknown) {
            log("ERROR", "syncHolidays", "공휴일 동기화 실패", { error: (error as Error).message });
        }
    }
);
