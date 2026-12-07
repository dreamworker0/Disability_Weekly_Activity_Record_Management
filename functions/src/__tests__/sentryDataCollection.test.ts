/**
 * Sentry 데이터 수집 범위 회귀 테스트.
 *
 * @sentry/node 11 은 dataCollection 을 비워 두면 사용자 IP·쿠키·HTTP 요청/응답 본문·DB 쿼리 데이터를
 * 기본으로 수집한다. callable 요청 본문에는 이용자 개인정보가 담기므로 v10 범위를 명시해 두었다 —
 * 누가 옵션을 "정리"하다 지우면 개인정보가 Sentry 로 새기 시작하므로 여기서 고정한다.
 */
import { SENTRY_DATA_COLLECTION } from "../utils/sentry";

describe("SENTRY_DATA_COLLECTION — v10 수준의 수집 범위 유지", () => {
    it("HTTP 요청·응답 본문을 수집하지 않는다", () => {
        expect(SENTRY_DATA_COLLECTION.httpBodies).toEqual([]);
    });

    it("사용자 정보(IP)·쿠키·DB 쿼리 데이터·큐 인자를 수집하지 않는다", () => {
        expect(SENTRY_DATA_COLLECTION.userInfo).toBe(false);
        expect(SENTRY_DATA_COLLECTION.cookies).toBe(false);
        expect(SENTRY_DATA_COLLECTION.databaseQueryData).toBe(false);
        expect(SENTRY_DATA_COLLECTION.queues).toBe(false);
    });

    it("헤더·쿼리 파라미터에서 IP·사용자 식별 키를 제외한다", () => {
        const deny = { deny: expect.arrayContaining(["forwarded", "-ip", "-user"]) };
        expect(SENTRY_DATA_COLLECTION.httpHeaders).toEqual({ request: deny, response: deny });
        expect(SENTRY_DATA_COLLECTION.urlQueryParams).toEqual(deny);
    });
});
