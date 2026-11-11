/**
 * firebase-functions-test 의 `wrap(onCall)` 은 실제 `CallableRequest`(rawRequest·acceptsStreaming·
 * auth.rawToken 까지)를 요구한다. 단위 테스트는 data·auth 만으로 핸들러를 부르므로 그 최소 형태로
 * 받는 함수 타입으로 바꿔 쓴다 — 테스트 파일이 타입 검사(tsconfig.typecheck.json)를 받게 되면서 생겼다.
 */
export type TestCallable = (req: { data: unknown; auth?: unknown }) => Promise<any>;
