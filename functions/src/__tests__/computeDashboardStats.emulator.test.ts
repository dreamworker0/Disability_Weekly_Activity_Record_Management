import { initializeTestApp, getTestFirestore, cleanupAll, clearFirestoreData, clearAuthUsers } from "./emulator.setup";
import { getFirestore } from "firebase-admin/firestore";
import { computeAllDashboardStats } from "../caching/computeDashboardStats"; 

describe("Integration Test: computeDashboardStats", () => {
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
    });

    it("should correctly aggregate organizations, users, and activity records into system/ caching", async () => {
        // 1. 테스트용 Mock 데이터 세팅
        const orgId = "test-org-123";
        const now = new Date();
        // 활동기록은 최근 30일 윈도우(`where("date", ">=", ...)`)로 조회되므로
        // 집계에 포함되려면 date 필드(로컬 YYYY-MM-DD)가 필요하다.
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

        // 기관 세팅 (approved 상태)
        await db.collection("organizations").doc(orgId).set({
            name: "테스트 복지센터",
            status: "approved",
            createdAt: now,
            approvedAt: now,
            lat: 37.0,
            lng: 127.0
        });

        // 유저 세팅 (employee 2명)
        await db.collection("users").doc("user-1").set({
            role: "employee",
            organizationId: orgId,
            theme: "dark"
        });
        await db.collection("users").doc("user-2").set({
            role: "employee",
            organizationId: orgId,
            theme: "light"
        });

        // 활동 기록 세팅 (최근 1개, 거리 15km)
        await db.collection("activityRecords").doc("log-1").set({
            organizationId: orgId,
            driverUid: "user-1",
            date: todayStr,
            createdAt: now,
            startKm: 100,
            endKm: 115,  // distance 15
            startTime: "09:00",
            endTime: "10:00"
        });

        // 2. computeDashboardStats 실행
        await computeAllDashboardStats();

        // 3. 결과 검증 (system/ 경로 확인)
        const statsDoc = await db.doc("system/dashboardStats").get();
        const stats = statsDoc.data();
        
        expect(statsDoc.exists).toBe(true);
        expect(stats?.approvedOrgs).toBe(1);
        expect(stats?.totalUsers).toBe(2);
        expect(stats?.totalLogs).toBe(1);
        expect(stats?.totalDistance).toBe(15);
        expect(stats?.themeStats.dark).toBe(1);
        expect(stats?.themeStats.light).toBe(1);
        
        // 특정 기관별 캐시 검증
        const orgStatsDoc = await db.doc(`system/dashboardStats_${orgId}`).get();
        expect(orgStatsDoc.exists).toBe(true);
        expect(orgStatsDoc.data()?.totalLogs).toBe(1);
    });

    it("should handle empty collections without throwing errors", async () => {
        // 데이터가 없는 상태에서 실행
        await computeAllDashboardStats();

        const statsDoc = await db.doc("system/dashboardStats").get();
        const stats = statsDoc.data();
        
        expect(statsDoc.exists).toBe(true);
        expect(stats?.approvedOrgs).toBe(0);
        expect(stats?.totalUsers).toBe(0);
        expect(stats?.totalLogs).toBe(0);
    });
});
