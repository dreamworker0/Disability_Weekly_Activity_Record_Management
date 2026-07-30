import { buildDashboardStats, ParsedData } from "../caching/dashboard/builder";

describe("buildDashboardStats", () => {
    it("활동기록 수와 활동시간으로 캐시 버전 2를 생성한다", () => {
        const records = [
            {
                id: "record-1",
                orgId: "org-1",
                createdBy: "employee-1",
                date: "2026-07-30",
                startTime: "09:00",
                endTime: "11:30",
            },
            {
                id: "record-2",
                orgId: "org-1",
                createdBy: "employee-1",
                date: "2026-07-30",
                startTime: "13:00",
                endTime: "14:00",
            },
        ];
        const parsed: ParsedData = {
            orgs: [{
                id: "org-1",
                name: "테스트 기관",
                status: "approved",
                createdAt: "2026-07-01T00:00:00.000Z",
                approvedAt: "2026-07-01T00:00:00.000Z",
            }],
            users: [{
                id: "employee-1",
                organizationId: "org-1",
                role: "employee",
            }],
            records,
            beneficiaries: [],
            pendingAppsCount: 0,
            totalRecordsCount: records.length,
        };

        const result = buildDashboardStats(parsed, null, Date.now());

        expect(result.dashboardStats).toMatchObject({
            schemaVersion: 2,
            totalRecords: 2,
            totalActivityMinutes: 210,
        });
        expect(result.dashboardStats).not.toHaveProperty("totalDistance");
        expect(result.dashboardStats).not.toHaveProperty("hipassRatio");
        expect(result.dashboardTimeSeries.dailyRecordStats).toContainEqual({
            date: "2026-07-30",
            count: 2,
        });
        expect(result.dashboardTimeSeries).not.toHaveProperty("quickDriveRatio");
        expect(result.dashboardOrgRankings.topOrgs[0]).toMatchObject({
            records: 2,
            activityMinutes: 210,
        });
        expect(result.dashboardOrgRankings.topOrgs[0]).not.toHaveProperty(
            "lastDriveDate",
        );
    });
});
