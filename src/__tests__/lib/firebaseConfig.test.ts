import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * firebaseConfig 는 모듈 평가 시점에 import.meta.env 를 읽어 상수를 굳힌다.
 * 따라서 env 를 바꾼 뒤 resetModules + 동적 import 로 다시 평가해야 한다.
 * (실행 환경의 .env.local 유무에 결과가 좌우되지 않도록 항상 전부 명시한다)
 */
const REQUIRED_ENV = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
];

async function loadWith(env: Record<string, string>) {
    for (const key of [...REQUIRED_ENV, 'VITE_FIREBASE_MEASUREMENT_ID']) {
        vi.stubEnv(key, env[key] ?? '');
    }
    vi.resetModules();
    return import('../../lib/firebaseConfig');
}

const allPresent = Object.fromEntries(REQUIRED_ENV.map((k) => [k, 'x']));

describe('getMissingFirebaseConfigKeys', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('필수 값이 모두 있으면 누락이 없다', async () => {
        const { getMissingFirebaseConfigKeys } = await loadWith(allPresent);
        expect(getMissingFirebaseConfigKeys()).toEqual([]);
    });

    it('measurementId 는 없어도 누락으로 보지 않는다 (GA 미연동 허용)', async () => {
        const { getMissingFirebaseConfigKeys } = await loadWith({
            ...allPresent,
            VITE_FIREBASE_MEASUREMENT_ID: '',
        });
        expect(getMissingFirebaseConfigKeys()).toEqual([]);
    });

    it('비어 있는 값의 환경변수 이름을 돌려준다', async () => {
        const { getMissingFirebaseConfigKeys } = await loadWith({
            ...allPresent,
            VITE_FIREBASE_API_KEY: '',
        });
        expect(getMissingFirebaseConfigKeys()).toEqual(['VITE_FIREBASE_API_KEY']);
    });

    it('전부 비면 필수 6개를 모두 돌려준다 — 이때 앱은 안내 화면을 띄운다', async () => {
        const { getMissingFirebaseConfigKeys } = await loadWith({});
        expect(getMissingFirebaseConfigKeys()).toEqual(REQUIRED_ENV);
    });
});
