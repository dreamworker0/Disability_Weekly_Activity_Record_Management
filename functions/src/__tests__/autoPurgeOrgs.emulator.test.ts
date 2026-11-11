/**
 * autoPurgeOrgs — 에뮬레이터 통합 테스트: 탈퇴 기관의 업무 데이터가 **실제로** 지워지는가
 *
 * 단위 테스트(autoPurgeOrgs.test.ts)는 순서만 본다. 여기서는 진짜 Firestore 에 이용자·하위 이력·
 * 활동기록·기관 하위 컬렉션을 깔고, 파기 뒤 남은 것을 센다:
 *  - 탈퇴 기관의 업무 데이터는 0건이어야 한다 (예전에는 기관 문서만 사라지고 전부 남았다)
 *  - 접속기록·결제/청구 기록은 남아야 한다 (법정 보존)
 *  - **다른 기관의 데이터는 한 건도 건드리지 않아야 한다**
 */
jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({ bucket: () => ({ deleteFiles: async () => undefined }) }),
}));
jest.mock("../utils/authRevocation", () => ({ revokeManyUserAccess: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../utils/helpers", () => ({ log: jest.fn() }));

import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData } from "./emulator.setup";
import { runAutoPurgeOrgs } from "../scheduler/autoPurgeOrgs";

// 갓 뜬 에뮬레이터의 첫 정리 요청·BulkWriter 왕복이 기본 5초를 넘길 수 있다.
jest.setTimeout(30_000);

const GONE = "org-gone";
const LIVE = "org-live";

describe("Integration Test: autoPurgeOrgs", () => {
    let db: FirebaseFirestore.Firestore;

    beforeAll(() => {
        initializeTestApp();
        db = getTestFirestore();
    });

    beforeEach(async () => {
        await clearFirestoreData();
    });

    afterAll(async () => {
        await cleanupAll();
    });

    async function seedOrg(orgId: string, status: string, deletedAt: Date | null) {
        await db.doc(`organizations/${orgId}`).set({ name: `${orgId} 센터`, status, deletedAt });
        await db.doc(`users/admin-${orgId}`).set({ role: "admin", organizationId: orgId });

        await db.doc(`beneficiaries/ben-${orgId}`).set({ orgId, name: "홍길동", disabilityType: "지적" });
        await db.doc(`beneficiaries/ben-${orgId}/hourHistories/2026-09`).set({ orgId, hours: 120 });
        await db.doc(`activityRecords/rec-${orgId}`).set({ orgId, beneficiaryId: `ben-${orgId}` });
        await db.doc(`activityPlans/plan-${orgId}`).set({ orgId });
        await db.doc(`beneficiaryMonthlyActivities/bma-${orgId}`).set({ orgId, note: "특이사항" });
        await db.doc(`voucherPayments/vp-${orgId}`).set({ orgId, beneficiaryName: "홍길동" });
        await db.doc(`programs/prog-${orgId}`).set({ orgId });
        await db.doc(`substituteStaff/sub-${orgId}`).set({ orgId });
        await db.doc(`groups/grp-${orgId}`).set({ orgId });
        await db.doc(`classMatchings/cm-${orgId}`).set({ organizationId: orgId });
        await db.doc(`notifications/noti-${orgId}`).set({ organizationId: orgId, targetUid: `admin-${orgId}` });

        await db.doc(`organizations/${orgId}/customHolidays/h1`).set({ date: "2026-10-09" });
        await db.doc(`organizations/${orgId}/preRegistered/p1`).set({ phone: "010-0000-0000" });
        await db.doc(`organizations/${orgId}/employeeStatusLogs/l1`).set({ targetUid: "x" });
        await db.doc(`organizations/${orgId}/accessLogs/a1`).set({ action: "read" });

        await db.doc(`orders/order-${orgId}`).set({ orgId, uid: `admin-${orgId}` });
        await db.doc(`payments/order-${orgId}`).set({ uid: `admin-${orgId}` });
        await db.doc(`billingSnapshots/${orgId}_2026-10`).set({ orgId, beneficiaryCount: 1 });
    }

    async function countWhere(collection: string, field: string, orgId: string) {
        return (await db.collection(collection).where(field, "==", orgId).count().get()).data().count;
    }

    it("30일 지난 탈퇴 기관의 업무 데이터를 지우고, 법정 보존 기록과 다른 기관은 남긴다", async () => {
        const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000);
        await seedOrg(GONE, "withdrawn", fortyDaysAgo);
        await seedOrg(LIVE, "approved", null);

        await runAutoPurgeOrgs();

        // 기관 문서·소속 계정
        expect((await db.doc(`organizations/${GONE}`).get()).exists).toBe(false);
        expect((await db.doc(`users/admin-${GONE}`).get()).exists).toBe(false);

        // 업무 데이터 — 전부 0건
        for (const collection of [
            "beneficiaries", "activityRecords", "activityPlans", "beneficiaryMonthlyActivities",
            "voucherPayments", "programs", "substituteStaff", "groups",
        ]) {
            expect({ collection, left: await countWhere(collection, "orgId", GONE) }).toEqual({ collection, left: 0 });
        }
        for (const collection of ["classMatchings", "notifications"]) {
            expect({ collection, left: await countWhere(collection, "organizationId", GONE) }).toEqual({ collection, left: 0 });
        }
        // 이용자 하위 이력 — 부모를 지워도 Firestore 는 하위 컬렉션을 남긴다
        expect((await db.doc(`beneficiaries/ben-${GONE}/hourHistories/2026-09`).get()).exists).toBe(false);
        // 기관 하위 컬렉션 (접속기록 제외)
        for (const sub of ["customHolidays", "preRegistered", "employeeStatusLogs"]) {
            const left = (await db.collection(`organizations/${GONE}/${sub}`).count().get()).data().count;
            expect({ sub, left }).toEqual({ sub, left: 0 });
        }

        // 법정 보존 — 접속기록(기존 1건 + 파기 요약 1건)·결제·청구 기록
        const accessLogs = await db.collection(`organizations/${GONE}/accessLogs`).get();
        expect(accessLogs.size).toBe(2);
        const purgeLog = accessLogs.docs.map(d => d.data()).find(d => d.actorUid === "system:autoPurgeOrgs");
        expect(purgeLog).toMatchObject({ action: "delete", isBulk: true });
        expect(purgeLog?.queryCond).toContain("beneficiaries 1건");
        expect((await db.doc(`orders/order-${GONE}`).get()).exists).toBe(true);
        expect((await db.doc(`payments/order-${GONE}`).get()).exists).toBe(true);
        expect((await db.doc(`billingSnapshots/${GONE}_2026-10`).get()).exists).toBe(true);

        // 다른 기관 — 한 건도 건드리지 않는다
        expect((await db.doc(`organizations/${LIVE}`).get()).exists).toBe(true);
        expect((await db.doc(`users/admin-${LIVE}`).get()).exists).toBe(true);
        expect(await countWhere("beneficiaries", "orgId", LIVE)).toBe(1);
        expect(await countWhere("activityRecords", "orgId", LIVE)).toBe(1);
        expect(await countWhere("classMatchings", "organizationId", LIVE)).toBe(1);
        expect((await db.doc(`beneficiaries/ben-${LIVE}/hourHistories/2026-09`).get()).exists).toBe(true);
        expect((await db.collection(`organizations/${LIVE}/customHolidays`).count().get()).data().count).toBe(1);
    });

    it("30일이 안 된 탈퇴 기관은 건드리지 않는다 (복구 기간)", async () => {
        await seedOrg(GONE, "withdrawn", new Date(Date.now() - 10 * 86_400_000));

        await runAutoPurgeOrgs();

        expect((await db.doc(`organizations/${GONE}`).get()).exists).toBe(true);
        expect(await countWhere("beneficiaries", "orgId", GONE)).toBe(1);
        expect((await db.doc(`organizations/${GONE}`).get()).get("purgeStartedAt")).toBeUndefined();
    });
});
