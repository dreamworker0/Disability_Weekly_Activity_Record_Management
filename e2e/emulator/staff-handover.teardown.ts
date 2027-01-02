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
    // 월별 활동(하루 계획틀 지정)은 **일부러 남긴다.** 반별 매칭 화면의 저장은 화면이 들고 있던 그 달 매칭을
    // 다시 쓰므로, 동시에 돌던 class-matching-template 이 방금 지운 매칭을 되살릴 수 있다. 계획틀까지 지우면
    // 그 매칭이 '미지정 N명'에 잡힌다. 혼자 남은 이 문서는 어느 화면에도 나오지 않고 다음 시드가 덮어쓴다.
    const logs = await db
        .collection(`organizations/${ORG_ID}/employeeStatusLogs`)
        .where('employeeId', '==', staff.uid)
        .get();
    await Promise.all(logs.docs.map((d) => d.ref.delete()));
}

main().then(() => process.exit(0)).catch((err) => { console.error('[staff-handover.teardown] 실패:', err); process.exit(1); });
