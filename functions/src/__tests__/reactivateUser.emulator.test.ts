import type { TestCallable } from "./callableTestTypes";
import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData, clearAuthUsers, EMULATOR_PROJECT_ID, ensureAuthUser } from "./emulator.setup";
import fft from "firebase-functions-test";
import { getAuth } from "firebase-admin/auth";
import { disableUser } from "../api/disableUser";
import { reactivateUser } from "../api/reactivateUser";

const testEnv = fft({ projectId: EMULATOR_PROJECT_ID });
const wrappedDisableUser = testEnv.wrap(disableUser) as unknown as TestCallable;
const wrappedReactivateUser = testEnv.wrap(reactivateUser) as unknown as TestCallable;

describe("Integration Test: disableUser → reactivateUser round-trip", () => {
    let db: FirebaseFirestore.Firestore;

    beforeAll(() => {
        initializeTestApp();
        db = getTestFirestore();
    });

    beforeEach(async () => {
        await clearFirestoreData();
        await clearAuthUsers();
    });

    afterAll(async () => {
        await cleanupAll();
        testEnv.cleanup();
    });

    it("disable revokes access, reactivate restores it (Auth enabled + claims back)", async () => {
        const orgId = "org-1";
        const adminUid = "admin-uid-123";
        const targetUid = "employee-uid-456";
        const auth = getAuth();

        await auth.createUser({ uid: targetUid, email: "emp@example.com" });
        await auth.setCustomUserClaims(targetUid, { role: "employee", orgId });
        await db.collection("users").doc(adminUid).set({ role: "admin", organizationId: orgId, status: "active" });
        await ensureAuthUser(adminUid); // assertCallerActive 가 호출자 Auth 계정을 조회한다
        await db.collection("users").doc(targetUid).set({ role: "employee", organizationId: orgId, status: "active" });

        // 1) 비활성화 → 접근 회수 + 문서 status:disabled
        await wrappedDisableUser({ data: { uid: targetUid }, auth: { uid: adminUid, token: {} as any, rawToken: "test-token" } });
        let target = await auth.getUser(targetUid);
        expect(target.disabled).toBe(true);
        expect(target.customClaims ?? {}).toEqual({});
        expect((await db.collection("users").doc(targetUid).get()).data()?.status).toBe("disabled");

        // 2) 재활성화 → 접근 복원(claims) + 문서 status:active 원자적 복구
        await wrappedReactivateUser({ data: { uid: targetUid }, auth: { uid: adminUid, token: {} as any, rawToken: "test-token" } });
        target = await auth.getUser(targetUid);
        expect(target.disabled).toBe(false);
        expect(target.customClaims).toEqual({ role: "employee", orgId });
        expect((await db.collection("users").doc(targetUid).get()).data()?.status).toBe("active");
    });

    it("blocks an admin from reactivating a user in another organization", async () => {
        const adminUid = "admin-uid-123";
        const targetUid = "employee-uid-456";
        const auth = getAuth();

        await auth.createUser({ uid: targetUid, email: "emp2@example.com" });
        await db.collection("users").doc(adminUid).set({ role: "admin", organizationId: "org-1", status: "active" });
        await ensureAuthUser(adminUid); // assertCallerActive 가 호출자 Auth 계정을 조회한다
        await db.collection("users").doc(targetUid).set({ role: "employee", organizationId: "org-2", status: "disabled" });

        await expect(
            wrappedReactivateUser({ data: { uid: targetUid }, auth: { uid: adminUid, token: {} as any, rawToken: "test-token" } })
        ).rejects.toThrow("다른 기관의 직원을 재활성화할 수 없습니다.");
    });
});
