#!/usr/bin/env node
/**
 * CI 전용 에뮬레이터 설정 — firebase.json 을 복사하되 **포트만** 이 리포 전용 대역으로 바꾼다.
 *
 * ## 왜
 * CI 는 지금 GitHub 호스티드에서만 돌아 이 충돌이 나지 않는다. 로컬에서 기본 포트를 이미 쓰고 있을
 * 때도 쓸 수 있어 남겨 둔다. 만든 배경은 이렇다 —
 *
 * 예전에 PR CI 는 이 PC 의 WSL 셀프호스티드 러너에서 돌았다. `.wslconfig` 가 `networkingMode=mirrored` 라
 * WSL 과 Windows 가 포트를 **공유**한다. 그래서 Windows 에서 띄운 에뮬레이터(로컬 개발·다른
 * 프로젝트·로컬 테스트)가 기본 포트 8080·9199·4400… 을 잡고 있으면 CI 의 Rules 테스트가
 * `Could not start Firestore Emulator, port taken` 으로 깨졌다. `flock` 잠금은 WSL 러너끼리만
 * 순서를 정해 Windows 쪽은 막지 못한다. 2026-11 한 달에만 이 때문에 재실행이 여러 번 필요했다.
 *
 * ## 무엇을 바꾸나
 * firebase.json 에 적힌 포트(auth·firestore·functions·storage)와, 적혀 있지 않아 **기본값**을
 * 쓰던 포트(hub 4400·logging 4500·firestore websocket 9150·UI 4000)까지 모두 옮긴다 — 하나라도
 * 기본값으로 남으면 그 포트에서 같은 충돌이 난다. 규칙 파일 경로 등 나머지는 그대로 둔다.
 *
 * 대역: 28000 번대. 같은 PC 의 performance-management E2E 는 21000 + 러너번호×20 을 쓴다.
 * 바꾸려면 CI_EMULATOR_PORT_BASE 환경변수.
 *
 * 사용: node scripts/ci-emulator-config.mjs  →  firebase.ci.json (gitignore)
 *       npx firebase-tools emulators:exec --config firebase.ci.json --only firestore,storage "…"
 * 테스트는 emulators:exec 가 넘기는 *_EMULATOR_HOST 로 실제 포트를 읽는다(tests/firestore-rules/emulatorHosts.ts).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = Number(process.env.CI_EMULATOR_PORT_BASE ?? 28000);
if (!Number.isInteger(base) || base < 1024 || base > 60000) {
    console.error(`CI_EMULATOR_PORT_BASE 가 올바르지 않습니다: ${process.env.CI_EMULATOR_PORT_BASE}`);
    process.exit(1);
}

/** 서비스별 오프셋 — 끝자리를 기본 포트와 비슷하게 맞춰 로그에서 알아보기 쉽게 한다 */
export const PORT_OFFSETS = {
    auth: 99,
    firestore: 80,
    firestoreWebsocket: 150,
    functions: 1,
    storage: 199,
    hub: 400,
    logging: 500,
};

const config = JSON.parse(readFileSync(resolve(root, 'firebase.json'), 'utf8'));
const emulators = { ...(config.emulators ?? {}) };
emulators.auth = { ...emulators.auth, port: base + PORT_OFFSETS.auth };
emulators.firestore = { ...emulators.firestore, port: base + PORT_OFFSETS.firestore, websocketPort: base + PORT_OFFSETS.firestoreWebsocket };
emulators.functions = { ...emulators.functions, port: base + PORT_OFFSETS.functions };
emulators.storage = { ...emulators.storage, port: base + PORT_OFFSETS.storage };
emulators.hub = { ...emulators.hub, port: base + PORT_OFFSETS.hub };
emulators.logging = { ...emulators.logging, port: base + PORT_OFFSETS.logging };
// UI 는 CI 에 필요 없고, 켜 두면 4000 번을 또 잡는다.
emulators.ui = { enabled: false };
config.emulators = emulators;

const out = resolve(root, 'firebase.ci.json');
writeFileSync(out, JSON.stringify(config, null, 2) + '\n');
console.log(`firebase.ci.json — 에뮬레이터 포트 ${base} 대역: ` +
    Object.entries({ firestore: emulators.firestore.port, storage: emulators.storage.port, auth: emulators.auth.port, hub: emulators.hub.port, logging: emulators.logging.port })
        .map(([k, v]) => `${k}=${v}`).join(' '));
