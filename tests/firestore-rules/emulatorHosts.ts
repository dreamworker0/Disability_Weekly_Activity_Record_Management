/**
 * Rules 테스트가 붙을 에뮬레이터 주소.
 *
 * `firebase emulators:exec` 는 자식 프로세스에 실제로 띄운 주소를 환경변수로 넘긴다
 * (`FIRESTORE_EMULATOR_HOST`·`FIREBASE_STORAGE_EMULATOR_HOST`). 예전에는 8080·9199 를
 * 하드코딩해서, CI 가 다른 포트 대역으로 에뮬레이터를 띄울 수 없었다 — 셀프호스티드 러너가
 * Windows 와 포트를 공유해(WSL 미러 네트워킹) 로컬에서 띄운 에뮬레이터와 `port taken` 으로
 * 부딪쳤다(scripts/ci-emulator-config.mjs). 환경변수가 없으면 firebase.json 기본 포트를 쓴다.
 */
function parseHost(value: string | undefined, fallbackPort: number): { host: string; port: number } {
    if (!value) return { host: '127.0.0.1', port: fallbackPort };
    // "127.0.0.1:28080" · "localhost:28080" · "[::1]:28080"
    const i = value.lastIndexOf(':');
    const host = value.slice(0, i).replace(/^\[|\]$/g, '') || '127.0.0.1';
    const port = Number(value.slice(i + 1));
    return { host, port: Number.isFinite(port) && port > 0 ? port : fallbackPort };
}

export const firestoreEmulator = () => parseHost(process.env.FIRESTORE_EMULATOR_HOST, 8080);
export const storageEmulator = () => parseHost(process.env.FIREBASE_STORAGE_EMULATOR_HOST, 9199);
