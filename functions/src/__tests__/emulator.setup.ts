/**
 * emulator.setup.ts — Firebase 에뮬레이터 통합 테스트 환경 설정
 *
 * 에뮬레이터가 실행 중인 상태에서 테스트를 수행한다.
 * 환경변수를 통해 Admin SDK가 에뮬레이터에 연결되도록 설정.
 */
import { initializeApp, getApps, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

/**
 * 에뮬레이터 프로젝트 ID — `demo-` 접두사라 실제 프로젝트에 닿지 않는다.
 * CI 는 `emulators:exec --project` 로 같은 값을 넘긴다(.github/workflows/ci.yml).
 * (예전 이름 demo-vehicle-log 는 이 저장소가 차량 관제 앱에서 갈라져 나온 흔적이었다)
 */
export const EMULATOR_PROJECT_ID = "demo-functions-emulator";

// 에뮬레이터 왕복(특히 파일 첫 beforeEach 의 clearFirestoreData·clearAuthUsers)은 jest 기본
// 5초를 넘길 수 있다 — 갓 뜬 에뮬레이터이거나, 같은 PC 의 셀프호스티드 러너들이 동시에 돌 때.
// 2026-11-14 PR #429 CI 에서 joinOrganization 첫 테스트가 같은 이유로 연속 두 번 실패했다.
// 모든 에뮬레이터 테스트가 이 파일을 import 하므로 여기서 한 번에 늘린다.
jest.setTimeout(30_000);

// 에뮬레이터 호스트 — `firebase emulators:exec` 가 실제로 띄운 주소를 넘겨준다(CI 는 전용 포트 대역,
// scripts/ci-emulator-config.mjs). 직접 띄운 에뮬레이터에 붙을 때만 기본 포트로 채운다.
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
process.env.GCLOUD_PROJECT = EMULATOR_PROJECT_ID;
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;

let initialized = false;

/**
 * Admin SDK 초기화 (에뮬레이터 연결)
 * 여러 번 호출해도 안전하게 한 번만 초기화
 */
export function initializeTestApp() {
    if (initialized) return;
    if (getApps().length === 0) {
        initializeApp({ projectId: EMULATOR_PROJECT_ID });
    }
    initialized = true;
}

/**
 * Firestore 에뮬레이터 데이터 전체 삭제
 * 각 테스트 전/후에 호출하여 격리 보장
 */
export async function clearFirestoreData() {
    const response = await fetch(
        `http://${FIRESTORE_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`,
        { method: "DELETE" }
    );
    if (!response.ok) {
        console.warn("Firestore 데이터 정리 실패:", response.statusText);
    }
}

/**
 * Auth 에뮬레이터 사용자 전체 삭제
 */
export async function clearAuthUsers() {
    const response = await fetch(
        `http://${AUTH_HOST}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/accounts`,
        { method: "DELETE" }
    );
    if (!response.ok) {
        console.warn("Auth 데이터 정리 실패:", response.statusText);
    }
}

/**
 * 테스트용 Firestore 인스턴스
 */
export function getTestFirestore() {
    initializeTestApp();
    return getFirestore();
}

/**
 * 모든 리소스 정리 (afterAll에서 사용)
 */
export async function cleanupAll() {
    await clearFirestoreData();
    await clearAuthUsers();
    const apps = getApps();
    await Promise.all(apps.map((app) => deleteApp(app)));
    initialized = false;
}

/**
 * Auth 에뮬레이터에 계정을 만든다(이미 있으면 그대로).
 *
 * 파괴적 콜러블(disableUser·reactivateUser 등)은 assertCallerActive 로 **호출자의 Auth 계정**을
 * 조회한다 — 계정이 없으면 "계정 상태를 확인할 수 없습니다" 로 거부한다. 실제 운영의 호출자는
 * 항상 Auth 계정이 있으므로 테스트도 users 문서와 함께 만들어야 한다. (이 가드가 추가된 뒤에도
 * 에뮬레이터 테스트가 CI 에서 돌지 않아 그동안 아무도 몰랐다.)
 */
export async function ensureAuthUser(uid: string): Promise<void> {
    initializeTestApp();
    try {
        await getAuth().createUser({ uid });
    } catch (err) {
        if ((err as { code?: string }).code !== "auth/uid-already-exists") throw err;
    }
}
