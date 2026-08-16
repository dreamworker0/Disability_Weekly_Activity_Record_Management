// beneficiary-delete-empty-matching.spec.ts 전용 시드 — 별도 tsx 프로세스로 실행한다.
// (playwright 로더 컨텍스트에서 firebase-admin 을 import 하면 gaxios→uuid(ESM override)
//  require 링킹이 깨지므로, 시드처럼 자식 프로세스로 분리한다.)
//
// 두 이용자를 만든다:
//  - 빈 매칭만 있는 이용자 → 삭제되어야 한다(정보 없는 껍데기는 삭제를 막지 않는다)
//  - 실제 반에 배정된 이용자 → 삭제가 막혀야 한다
import {
    AUTH_EMULATOR_HOST,
    FIRESTORE_EMULATOR_HOST,
    E2E_PROJECT_ID,
    ORG_ID,
    GROUP_NAME,
} from './constants';

export const EMPTY_MATCHING_BEN = { id: 'e2e-ben-empty-matching', name: '미배정테스트' };
export const ASSIGNED_BEN = { id: 'e2e-ben-assigned-matching', name: '배정테스트' };

async function main() {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;

    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
    const db = getFirestore(app);

    const nowIso = new Date('2026-01-01T00:00:00+09:00').toISOString();
    // 매칭 연월은 **이번 달도 지난달도 아닌** 과거로 둔다.
    // 지난달로 두면 반별 매칭 화면이 그 배정을 이번 달로 이월해 A반 카드에 끼워 넣고,
    // 같은 시드를 공유하는 class-matching-template 스펙의 인원 수 기대치(2명)가 깨진다.
    const yearMonth = '2026-01';

    for (const ben of [EMPTY_MATCHING_BEN, ASSIGNED_BEN]) {
        await db.doc(`beneficiaries/${ben.id}`).set({
            orgId: ORG_ID,
            name: ben.name,
            birthDate: '1990-01-01',
            gender: '남',
            disabilityType: '지적장애',
            monthlyHours: 132,
            isActive: true,
            registrationDate: '2026-01-01',
            createdAt: nowIso,
            updatedAt: nowIso,
        });
    }

    // 반별 매칭 저장이 예전 방식으로 남긴 '빈 껍데기' — 반·담당인력이 모두 비어 있다.
    await db.doc('classMatchings/e2e-cm-empty').set({
        organizationId: ORG_ID,
        yearMonth,
        beneficiaryId: EMPTY_MATCHING_BEN.id,
        group: '',
        staffId: '',
        staffIds: [],
        createdAt: '2026-01-01',
    });

    // 실제 배정 — 이쪽은 삭제를 막아야 한다.
    await db.doc('classMatchings/e2e-cm-assigned').set({
        organizationId: ORG_ID,
        yearMonth,
        beneficiaryId: ASSIGNED_BEN.id,
        group: GROUP_NAME,
        staffId: 'e2e-employee',
        staffIds: ['e2e-employee'],
        createdAt: '2026-01-01',
    });

    console.log('[seed:delete-empty-matching] 완료');
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
