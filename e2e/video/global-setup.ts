// 촬영 globalSetup — 에뮬레이터 기동을 확인하고 시드를 넣는다.
// 반드시 `npm run video:record` 로 실행한다 (firebase emulators:exec 가 에뮬레이터를 띄운다).
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AUTH_EMULATOR_HOST, FIRESTORE_EMULATOR_HOST } from './constants';

async function assertEmulatorUp(name: string, host: string) {
    try {
        await fetch(`http://${host}/`);
    } catch {
        throw new Error(`${name} 에뮬레이터(${host})에 연결할 수 없습니다.\n촬영은 npm run video:record 로 실행하세요.`);
    }
}

/** 시드 CLI 를 별도 tsx 프로세스로 실행한다 (Playwright 로더 안에서는 firebase-admin 링킹이 깨진다) */
export function runSeedCli(...args: string[]) {
    const cli = fileURLToPath(new URL('./seed-cli.ts', import.meta.url));
    execFileSync('npx', ['tsx', cli, ...args], { stdio: 'inherit', shell: true });
}

export default async function globalSetup() {
    await assertEmulatorUp('Auth', AUTH_EMULATOR_HOST);
    await assertEmulatorUp('Firestore', FIRESTORE_EMULATOR_HOST);
    runSeedCli('seed');
}
