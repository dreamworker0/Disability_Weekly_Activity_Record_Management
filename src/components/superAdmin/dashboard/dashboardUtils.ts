/**
 * ServiceDashboard 공통 유틸리티 & 상수
 */

/* ── 상수 ── */
export const ORG_PAGE_SIZE = 10;

/* ── 헬퍼 함수 ── */

export function minutesToHours(minutes: number): string {
    const hours = Math.max(0, minutes) / 60;
    return Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1);
}

export const tooltipStyle = {
    contentStyle: {
        backgroundColor: 'rgba(17, 24, 39, 0.9)',
        border: '1px solid #374151',
        borderRadius: '12px',
        fontSize: '13px',
        color: '#e5e7eb',
    },
    labelStyle: { color: '#9ca3af', marginBottom: '4px' },
    itemStyle: { color: '#e5e7eb' },
} as const;

/* ── 타입 정의 ── */

export interface ServiceStats {
    approvedOrgs: number;
    withdrawnOrgs?: number;
    totalUsers: number;
    adminCount: number;
    employeeCount: number;
    totalRecords: number;
    totalActivityMinutes: number;
    pendingApps: number;
    themeStats?: {
        dark: number;
        light: number;
        none: number;
    };
    welcomeStats?: {
        rate: number;
        dismissed: number;
        notDismissed: number;
    };
}

export interface MonthlyStatsData {
    monthLabel: string;
    records: number;
    activityMinutes: number;
    activeUsers: number;
    prevRecords: number;
    prevActivityMinutes: number;
    prevActiveUsers: number;
}

export interface OrgData {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    records: number;
    users: number;
    beneficiaries: number;
    activityMinutes: number;
    lastRecordDate: Date | null;
    totalDuration: number;
    durationCount: number;
}

export interface FunnelStep {
    label: string;
    value: number;
    icon: string;
    color: string;
    gradient: string;
    rate: number;
    dropoff: number;
    conversionFromPrev: number;
}

export interface NotifSummaryData {
    total: number;
    read: number;
    unread: number;
    readRate: number;
}

export interface FirstEmployeeStatsData {
    avg: number;
    median: number;
    sameDayRate: number;
    total: number;
}

export type SortKey = 'name' | 'users' | 'records' | 'lastRecordDate';

/**
 * recharts Tooltip formatter 헬퍼.
 * `Formatter<ValueType, NameType>` 시그니처(`value: ValueType | undefined`)와 호환되도록
 * undefined 처리를 중앙화한다.
 */
export function tooltipFormatter(suffix: string, label: string) {
    return (value: number | string | readonly (number | string)[] | undefined) =>
        [`${value ?? ''}${suffix}`, label] as const;
}

/** 숫자 로케일 포맷 + suffix 형태 formatter */
export function tooltipLocaleFormatter(suffix: string, label: string) {
    return (value: number | string | readonly (number | string)[] | undefined) =>
        [`${Number(value ?? 0).toLocaleString()}${suffix}`, label] as const;
}

