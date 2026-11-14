// staff-handover.spec.ts 전용 시드 정리 — 별도 tsx 프로세스로 실행한다.
// 인자: repeatEachIndex. 전용 직원·이용자·반 매칭과, 퇴사 처리가 남긴 그 직원의 상태 변경 로그를 지운다.
import {
    ORG_ID,
    E2E_PROJECT_ID,
    AUTH_EMULATOR_HOST,
    FIRESTORE_EMULATOR_HOST,
} from './constants';
import { handoverFixture } from './staff-handover.fixture';

async function main() {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
    const db = getFirestore(app);

    const { staff, beneficiary, matchingId } = handoverFixture(Number(process.argv[2] ?? 0));

    await db.doc(`users/${staff.uid}`).delete();
    await db.doc(`beneficiaries/${beneficiary.id}`).delete();
    await db.doc(`classMatchings/${matchingId}`).delete();
    const logs = await db
        .collection(`organizations/${ORG_ID}/employeeStatusLogs`)
        .where('employeeId', '==', staff.uid)
        .get();
    await Promise.all(logs.docs.map((d) => d.ref.delete()));
}

main().then(() => process.exit(0)).catch((err) => { console.error('[staff-handover.teardown] 실패:', err); process.exit(1); });
