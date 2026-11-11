import type { TestCallable } from "./callableTestTypes";
import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData, clearAuthUsers, EMULATOR_PROJECT_ID, ensureAuthUser } from "./emulator.setup";
import fft from "firebase-functions-test";
import { getAuth } from "firebase-admin/auth";
import { disableUser } from "../api/disableUser";

// Firebase Functions Test SDK 초기화
const testEnv = fft({ projectId: EMULATOR_PROJECT_ID });
const wrappedDisableUser = testEnv.wrap(disableUser) as unknown as TestCallable;

describe("Integration Test: disableUser API", () => {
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

    it("should soft-delete the user in Firestore if caller is an admin of the same organization", async () => {
        const orgId = "org-1";
        const adminUid = "admin-uid-123";
        const targetUid = "employee-uid-456";

        // 1. 관리자와 비활성화 대상 사용자 데이터 생성
        await db.collection("users").doc(adminUid).set({ 
            role: "admin", 
            organizationId: orgId,
            status: "active" 
        });
        await ensureAuthUser(adminUid); // assertCallerActive 가 호출자 Auth 계정을 조회한다
        await db.collection("users").doc(targetUid).set({ 
            role: "employee", 
            organizationId: orgId, 
            status: "active" 
        });

        // 2. 래핑된 disableUser 호출 (v2 onCall: 단일 CallableRequest 객체로 data/auth 주입)
        const result = await wrappedDisableUser({
            data: { uid: targetUid },
            auth: { uid: adminUid, token: {} as any, rawToken: "test-token" },
        });

        // 3. 실행 결과 검증
        expect(result.success).toBe(true);

        // 4. Firestore 상태가 변경되었는지(Soft Delete) 확인
        const targetDoc = await db.collection("users").doc(targetUid).get();
        const data = targetDoc.data();
        expect(data?.status).toBe("disabled");
        expect(data?.disabledAt).toBeDefined();
    });

    it("should REVOKE access (clear custom claims + disable Auth account) — not just flip status", async () => {
        const orgId = "org-1";
        const adminUid = "admin-uid-123";
        const targetUid = "employee-uid-456";
        const auth = getAuth();

        // Auth 계정 + claims(role/orgId) 존재하는 정상 직원
        await auth.createUser({ uid: targetUid, email: "emp@example.com" });
        await auth.setCustomUserClaims(targetUid, { role: "employee", orgId });

        await db.collection("users").doc(adminUid).set({ role: "admin", organizationId: orgId, status: "active" });

        await ensureAuthUser(adminUid); // assertCallerActive 가 호출자 Auth 계정을 조회한다
        await db.collection("users").doc(targetUid).set({ role: "employee", organizationId: orgId, status: "active" });

        await wrappedDisableUser({
            data: { uid: targetUid },
            auth: { uid: adminUid, token: {} as any, rawToken: "test-token" },
        });

        // 핵심 회귀 방지: status 플래그가 아니라 실제 접근 통제(claims/Auth)가 회수돼야 한다.
        const targetAuth = await auth.getUser(targetUid);
        expect(targetAuth.disabled).toBe(true);
        expect(targetAuth.customClaims ?? {}).toEqual({}); // role/orgId 제거 → rules 차단
    });

    it("should throw an error if a non-admin tries to disable a user", async () => {
        const orgId = "org-1";
        const employeeUid = "employee-uid-789";
        const targetUid = "employee-uid-456";

        // 직원이 다른 직원을 비활성화 하려는 시나리오
        await db.collection("users").doc(employeeUid).set({ 
            role: "employee", 
            organizationId: orgId 
        });
        await db.collection("users").doc(targetUid).set({ 
            role: "employee", 
            organizationId: orgId, 
            status: "active" 
        });

        // 에러를 내뱉어야(reject) 통과
        await expect(
            wrappedDisableUser({
                data: { uid: targetUid },
                auth: { uid: employeeUid, token: {} as any, rawToken: "test-token" },
            })
        ).rejects.toThrow("관리자만 직원을 비활성화할 수 있습니다.");
    });
    
    it("should throw an error if an admin tries to disable a user from a different organization", async () => {
        const adminUid = "admin-uid-123";
        const targetUid = "employee-uid-456";

        await db.collection("users").doc(adminUid).set({ 
            role: "admin", 
            organizationId: "org-1" 
        });

        await ensureAuthUser(adminUid); // assertCallerActive 가 호출자 Auth 계정을 조회한다
        await db.collection("users").doc(targetUid).set({ 
            role: "employee", 
            organizationId: "org-2", 
            status: "active" 
        });

        await expect(
            wrappedDisableUser({
                data: { uid: targetUid },
                auth: { uid: adminUid, token: {} as any, rawToken: "test-token" },
            })
        ).rejects.toThrow("다른 기관의 직원을 비활성화할 수 없습니다.");
    });
});
