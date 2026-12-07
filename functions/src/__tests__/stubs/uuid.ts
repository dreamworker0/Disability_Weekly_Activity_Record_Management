/**
 * `uuid` 의 Jest 용 대체 모듈 (package.json jest.moduleNameMapper).
 *
 * functions 는 overrides 로 `uuid` 를 ESM 전용 버전(v14)으로 고정한다. 배포 런타임(Node 24)은
 * require(esm) 로 읽지만 **Jest 의 모듈 시스템은 그러지 못해**, google-gax 가 uuid 를 부르는
 * 경로(실제 Firestore 클라이언트 — 에뮬레이터 테스트 전부)가 "Must use import to load ES Module"
 * 로 깨졌다. 쓰이는 것은 v4 뿐이라 crypto.randomUUID 로 충분하다.
 */
import { randomUUID } from "crypto";

export const v4 = (): string => randomUUID();
export const NIL = "00000000-0000-0000-0000-000000000000";
export function validate(value: unknown): boolean {
    return typeof value === "string"
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
export default { v4, NIL, validate };
