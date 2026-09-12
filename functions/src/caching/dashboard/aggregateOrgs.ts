/**
 * 기관·사용자 문서 순회 — 기관 단위 누산기와 사용자 집계를 만든다.
 *
 * `buildDashboardStats` 의 첫 두 패스를 그대로 옮긴 것이다(동작 변경 없음).
 * 기록 패스가 여기서 만든 `approvedOrgMap` 에 누적하므로 **반드시 먼저** 돈다.
 */
import { toDate } from "./utils";
import type { ParsedData, OrgInfo, OrgStats } from "./types";

export interface OrgAggregate {
    /** 승인·미삭제 기관만. 기록 패스가 여기에 records/activityMinutes 를 더한다. */
    approvedOrgMap: Record<string, OrgStats>;
    /** 상태 무관 전체 목록 — 승인/탈퇴 수, 코호트, 탈퇴 사유의 원천. */
    allOrgList: OrgInfo[];
    approvalList: { approvedAt: Date; name: string }[];
    firstEmpDaysList: { days: number; approvedAt: Date }[];
    /** 직원이 한 명이라도 있는 기관 id — 일별 기관 추세가 쓴다. */
    orgHasEmployee: Set<string>;
    totalUsers: number;
    adminCount: number;
    employeeCount: number;
    darkCount: number;
    lightCount: number;
    noneCount: number;
    welcomeDismissedCount: number;
    welcomeNotDismissedCount: number;
}

export function aggregateOrgs(parsed: ParsedData, orgFilterId: string | null): OrgAggregate {
    const approvedOrgMap: Record<string, OrgStats> = {};
    const allOrgList: OrgInfo[] = [];
    const approvalList: { approvedAt: Date; name: string }[] = [];
    const firstEmpDaysList: { days: number; approvedAt: Date }[] = [];

    parsed.orgs.forEach((data) => {
        if (orgFilterId && data.id !== orgFilterId) return;
        const createdAt = toDate(data.createdAt);
        const approvedAt = toDate(data.approvedAt);

        allOrgList.push({
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0,
            lng: data.lng || 0,
            status: data.status || "",
            deletedAt: data.deletedAt || null,
            createdAt,
            approvedAt,
            timeToFirstEmployeeDays: data.timeToFirstEmployeeDays ?? null,
            withdrawalReason: typeof data.withdrawalReason === "string"
                ? data.withdrawalReason
                : null,
        });

        if (data.deletedAt || data.status !== "approved") return;

        approvedOrgMap[data.id] = {
            id: data.id,
            name: data.name || "이름 없음",
            address: data.address || data.aiVerifyDetail?.address || "",
            lat: data.lat || 0,
            lng: data.lng || 0,
            records: 0,
            users: 0,
            beneficiaries: 0,
            activityMinutes: 0,
            lastRecordDate: null,
            totalDuration: 0,
            durationCount: 0,
        };

        if (approvedAt) {
            approvalList.push({ approvedAt, name: data.name || "이름 없음" });
            if (data.timeToFirstEmployeeDays != null) {
                firstEmpDaysList.push({
                    days: data.timeToFirstEmployeeDays,
                    approvedAt,
                });
            }
        }
    });

    let totalUsers = 0;
    let adminCount = 0;
    let employeeCount = 0;
    let darkCount = 0;
    let lightCount = 0;
    let noneCount = 0;
    let welcomeDismissedCount = 0;
    let welcomeNotDismissedCount = 0;
    const orgHasEmployee = new Set<string>();

    parsed.users.forEach((data) => {
        if (orgFilterId && data.organizationId !== orgFilterId) return;
        if (data.role === "superAdmin") return;

        totalUsers++;
        if (data.role === "admin") adminCount++;
        else if (data.role === "employee") employeeCount++;

        if (data.theme === "dark") darkCount++;
        else if (data.theme === "light") lightCount++;
        else noneCount++;

        if (data.welcomeDismissed === true) welcomeDismissedCount++;
        else welcomeNotDismissedCount++;

        if (data.organizationId) {
            orgHasEmployee.add(data.organizationId);
            if (approvedOrgMap[data.organizationId]) {
                approvedOrgMap[data.organizationId].users++;
            }
        }
    });

    return {
        approvedOrgMap,
        allOrgList,
        approvalList,
        firstEmpDaysList,
        orgHasEmployee,
        totalUsers,
        adminCount,
        employeeCount,
        darkCount,
        lightCount,
        noneCount,
        welcomeDismissedCount,
        welcomeNotDismissedCount,
    };
}

/** 이용자 수를 기관 누산기에 더한다. 기록 패스와 독립이라 순서는 상관없다. */
export function countBeneficiaries(
    parsed: ParsedData,
    orgFilterId: string | null,
    approvedOrgMap: Record<string, OrgStats>,
): void {
    parsed.beneficiaries.forEach((data) => {
        const orgId = data.organizationId || data.orgId;
        if (orgFilterId && orgId !== orgFilterId) return;
        if (orgId && approvedOrgMap[orgId]) {
            approvedOrgMap[orgId].beneficiaries++;
        }
    });
}
