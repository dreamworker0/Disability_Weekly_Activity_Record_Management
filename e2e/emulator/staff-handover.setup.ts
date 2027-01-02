// staff-handover.spec.ts 전용 시드 — 별도 tsx 프로세스로 실행한다.
// (playwright 로더에서 firebase-admin import 시 gaxios→uuid(ESM override) 링킹이 깨지므로 분리)
//
// 인자: repeatEachIndex (staff-handover.fixture.ts 참고)
// 퇴사 처리할 전용 직원 + 그 직원이 담당하는 당월 반 매칭 1건을 만든다. 공유 시드의
// 지원사(박지원)·A반은 건드리지 않는다. 매번 set 으로 덮어써 재시도·반복 실행에도 재직 상태로 시작한다.
import {
    ORG_ID,
    E2E_PROJECT_ID,
    AUTH_EMULATOR_HOST,
    FIRESTORE_EMULATOR_HOST,
    DAILY_PLAN_TEMPLATES,
} from './constants';
import { HANDOVER_GROUP, handoverFixture } from './staff-handover.fixture';

async function main() {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: E2E_PROJECT_ID });
    const db = getFirestore(app);

    const { staff, beneficiary, matchingId } = handoverFixture(Number(process.argv[2] ?? 0));
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const createdAt = Timestamp.fromDate(new Date('2026-01-01T00:00:00+09:00'));

    // 1. 직원 — 관리자 화면은 users(organizationId) 만 읽으므로 Auth 계정은 만들지 않는다.
    //    (퇴사 시 부르는 disableUser 콜러블은 Functions 에뮬레이터가 없어 실패하고, 앱은
    //     '서버에서 이어서 처리' 안내로 넘어간다 — 공유 직원으로 돌던 때와 같은 경로)
    await db.doc(`users/${staff.uid}`).set({
        name: staff.name,
        email: staff.email,
        role: 'employee',
        organizationId: ORG_ID,
        status: 'active',
        createdAt,
    });

    // 2. 이용자 — 반별 매칭 화면은 기관 반 목록에 없는 반을 카드로 그리지 않으므로 A반 인원 수에 끼지 않는다.
    await db.doc(`beneficiaries/${beneficiary.id}`).set({
        orgId: ORG_ID,
        name: beneficiary.name,
        birthDate: '1995-03-01',
        gender: '남',
        allottedHours: 132,
        disabilityType: '지적장애',
        group: HANDOVER_GROUP,
        isActive: true,
        assignedStaffUids: [staff.uid],
        history: [],
        createdAt,
        updatedAt: createdAt,
    });

    // 3. 당월 하루 계획틀 — 반별 매칭 화면의 '하루 계획틀 미지정 N명' 배너는 기관 반 목록으로 거르지 않고
    //    이번 달 매칭을 모두 센다. 지정해 두지 않으면 동시에 도는 class-matching-template 의 인원 수가 어긋난다.
    //    매칭보다 먼저 만들어야 '매칭은 있는데 계획틀은 없는' 순간이 생기지 않는다.
    await db.doc(`beneficiaryMonthlyActivities/${ORG_ID}_${beneficiary.id}_${yearMonth}`).set({
        orgId: ORG_ID,
        beneficiaryId: beneficiary.id,
        yearMonth,
        dailyPlanTemplateId: DAILY_PLAN_TEMPLATES[0].id,
        cityHoursEnabled: false,
        updatedAt: createdAt,
    });

    // 4. 당월 반 매칭 — 재배정 모달은 이번 달 classMatchings 중 퇴사자가 담당인 것만 띄운다.
    await db.doc(`classMatchings/${matchingId}`).set({
        id: matchingId,
        organizationId: ORG_ID,
        yearMonth,
        group: HANDOVER_GROUP,
        beneficiaryId: beneficiary.id,
        staffId: staff.uid,
        staffIds: [staff.uid],
        createdAt: now.toISOString(),
    });
}

main().then(() => process.exit(0)).catch((err) => { console.error('[staff-handover.setup] 실패:', err); process.exit(1); });
