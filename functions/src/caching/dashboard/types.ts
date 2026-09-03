export interface DashboardSourceDocument {
    id: string;
    orgId?: string;
    organizationId?: string;
    name?: string;
    address?: string;
    aiVerifyDetail?: { address?: string };
    lat?: number;
    lng?: number;
    status?: string;
    deletedAt?: unknown;
    createdAt?: unknown;
    approvedAt?: unknown;
    timeToFirstEmployeeDays?: number;
    role?: string;
    theme?: string;
    welcomeDismissed?: boolean;
    createdBy?: string;
    date?: string;
    timestamp?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    /** organizations — 자진 탈퇴 사유 카테고리 (탈퇴 사유 분포) */
    withdrawalReason?: unknown;
    /** billingSnapshots — 청구월('YYYY-MM')·재적 인원·청구액 (청구 추세) */
    billingMonth?: unknown;
    beneficiaryCount?: unknown;
    amount?: unknown;
}

/**
 * 전체 기간 집계 — 활동기록 **풀스캔에서만** 나오는 값들 (ADR-0007 안 A).
 *
 * 이 값들은 하루 1회 풀스캔에서 계산해 캐시하고, 나머지 실행은 최근 창(window) 문서만
 * 읽어 창 지표만 다시 계산한다. 캐시가 주어지면 빌더는 기록 순회에서 아래 누적을 **건너뛴다**.
 */
export interface AllTimeAggregate {
    /** 전체 기간 활동시간 합(분) */
    totalActivityMinutes: number;
    /** 전체 활동기록 수 */
    totalRecords: number;
    /** 기관별 전체 기간 누적 — topOrgs·orgAvgDuration·lastRecordDate 의 근거 */
    perOrg: Record<string, {
        records: number;
        activityMinutes: number;
        lastRecordDate: string | null;
        totalDuration: number;
        durationCount: number;
    }>;
    /** 기관별 '기록을 남긴 달'('YYYY-MM') — 코호트 리텐션의 분자 */
    orgActiveMonths: Record<string, string[]>;
}

export interface ParsedData {
    orgs: DashboardSourceDocument[];
    users: DashboardSourceDocument[];
    records: DashboardSourceDocument[];
    beneficiaries: DashboardSourceDocument[];
    /** 청구 추세용. 기관×청구월 1건씩이라 규모가 작다(ADR-0007 의 풀스캔 대상과 다르다). */
    billingSnapshots?: DashboardSourceDocument[];
    pendingAppsCount: number;
    totalRecordsCount?: number;
    /**
     * 있으면 `records` 는 **최근 창 부분집합**으로 간주하고, 전체 기간 값은 이 캐시를 쓴다.
     * 없으면 `records` 를 전체로 보고 종전처럼 전부 계산한다(하루 1회 풀스캔 경로).
     */
    allTimeCache?: AllTimeAggregate;
}

export interface OrgInfo {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    status: string;
    deletedAt: unknown;
    createdAt: Date | null;
    approvedAt: Date | null;
    timeToFirstEmployeeDays: number | null;
    /** 자진 탈퇴 사유 카테고리 (withdrawOrganization 이 기록). 탈퇴가 아니면 null */
    withdrawalReason: string | null;
}

export interface OrgStats {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    records: number;
    users: number;
    beneficiaries: number;
    activityMinutes: number;
    lastRecordDate: string | null;
    totalDuration: number;
    durationCount: number;
}

/** 'YYYY-MM' — 코호트·청구월 키. billingSnapshots.billingMonth 와 같은 형식이다. */
export function monthKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** 연·월을 하나의 정수로 — 월 차이 계산과 '아직 도달하지 않은 달' 판정에 쓴다. */
export function monthIndex(date: Date): number {
    return date.getFullYear() * 12 + date.getMonth();
}

/** monthIndex 의 역변환 */
export function monthKeyFromIndex(index: number): string {
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function toLocalDateKey(date: Date): string {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}
