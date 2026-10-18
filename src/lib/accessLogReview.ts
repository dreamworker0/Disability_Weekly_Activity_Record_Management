/**
 * accessLogReview — 접속기록 점검 보조 로직 (순수 함수).
 *
 * 고시 제8조 2항은 접속기록을 **점검**하라고 요구한다. 수천 건을 눈으로 훑는 것은 점검이 아니라
 * 점검한 척이므로, 내부관리계획 7.4가 정한 네 가지를 기계가 먼저 골라낸다:
 * 심야 접속 · 대량 다운로드 · 반복 접속 거부 · 접근권한 변경.
 *
 * 임계값은 "의심스럽다"가 아니라 **"확인하고 넘어가야 한다"** 수준으로 낮게 잡았다.
 * 너무 높으면 아무것도 안 걸려 점검이 형식이 되고, 너무 낮으면 전건이 걸려 같은 결과가 된다.
 */
import type { AccessLog } from '../schemas/accessLog';

export type AnomalyKind = 'nightAccess' | 'bulkDownload' | 'repeatedDenial' | 'permissionChange';

export const ANOMALY_LABEL: Record<AnomalyKind, string> = {
    nightAccess: '심야 접속',
    bulkDownload: '대량 반출',
    repeatedDenial: '반복 접속 거부',
    permissionChange: '권한 변경',
};

export const ANOMALY_HINT: Record<AnomalyKind, string> = {
    nightAccess: '업무시간 외(00~06시) 접속입니다. 사유를 확인하세요.',
    bulkDownload: '많은 인원의 개인정보가 파일로 반출됐습니다. 목적과 파기 여부를 확인하세요.',
    repeatedDenial: '같은 계정의 접속 거부가 반복됐습니다. 계정 도용 시도를 의심할 수 있습니다.',
    permissionChange: '접근권한이 바뀌었습니다. 승인된 변경인지 확인하세요(3년 보관 대상).',
};

/** 업무시간 외로 보는 구간 (KST) — 00시 이상 06시 미만 */
const NIGHT_FROM_HOUR = 0;
const NIGHT_TO_HOUR = 6;
/** 한 번의 반출에 담긴 정보주체 수가 이 이상이면 대량 반출 */
const BULK_SUBJECT_THRESHOLD = 30;
/** 같은 사람이 하루에 이만큼 반출하면 대량 반출 */
const DAILY_EXPORT_THRESHOLD = 10;
/** 같은 사람의 접속 거부가 이만큼 반복되면 이상징후 */
const DENIAL_THRESHOLD = 3;

const EXPORT_ACTIONS = new Set(['export', 'print']);

/**
 * 권한 필드를 가진 컬렉션 — 서버 `functions/src/utils/auditLog.ts` 의 PERMISSION_RESOURCES 와 같다.
 * 2026-10 이전 트리거는 활동계획·활동기록의 `status` 까지 권한 변경으로 찍었으므로,
 * 이미 쌓인 기록도 여기서 한 번 더 걸러 점검 화면에 오분류가 쏟아지지 않게 한다.
 */
const PERMISSION_RESOURCES = new Set(['users', 'organizations']);

export function isRealPermissionChange(log: AccessLog): boolean {
    return log.isPermissionChange && PERMISSION_RESOURCES.has(log.resource);
}

/** ISO 문자열 → KST 시(0~23). 파싱 불가면 -1 (판정에서 제외) */
export function kstHour(iso: string): number {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return -1;
    return new Date(ms + 9 * 60 * 60 * 1000).getUTCHours();
}

/** ISO 문자열 → KST 날짜 'YYYY-MM-DD'. 파싱 불가면 '' */
export function kstDate(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '';
    return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 로그별 이상징후 판정. 반환은 `로그 ID → 징후 목록`.
 * 한 건이 여러 징후에 걸릴 수 있다(예: 심야에 대량 반출).
 */
export function detectAnomalies(logs: AccessLog[]): Map<string, AnomalyKind[]> {
    const result = new Map<string, AnomalyKind[]>();
    const add = (id: string, kind: AnomalyKind) => {
        const list = result.get(id);
        if (list) {
            if (!list.includes(kind)) list.push(kind);
        } else {
            result.set(id, [kind]);
        }
    };

    // 사람×날짜 단위 집계가 필요한 항목을 먼저 센다
    const exportsByActorDay = new Map<string, string[]>();
    const denialsByActor = new Map<string, string[]>();

    for (const log of logs) {
        if (EXPORT_ACTIONS.has(log.action)) {
            const key = `${log.actorUid}|${kstDate(log.at)}`;
            const bucket = exportsByActorDay.get(key);
            if (bucket) bucket.push(log.id);
            else exportsByActorDay.set(key, [log.id]);
        }
        if (log.action === 'loginDenied') {
            const bucket = denialsByActor.get(log.actorUid);
            if (bucket) bucket.push(log.id);
            else denialsByActor.set(log.actorUid, [log.id]);
        }
    }

    for (const log of logs) {
        const hour = kstHour(log.at);
        // 로그아웃은 자동으로 남을 수 있어(탭 닫기) 심야 판정에서 제외한다 — 소음만 늘린다.
        if (hour >= NIGHT_FROM_HOUR && hour < NIGHT_TO_HOUR && log.action !== 'logout') {
            add(log.id, 'nightAccess');
        }
        if (EXPORT_ACTIONS.has(log.action) && log.subjectCount >= BULK_SUBJECT_THRESHOLD) {
            add(log.id, 'bulkDownload');
        }
        if (isRealPermissionChange(log)) {
            add(log.id, 'permissionChange');
        }
    }

    for (const ids of exportsByActorDay.values()) {
        if (ids.length >= DAILY_EXPORT_THRESHOLD) ids.forEach(id => add(id, 'bulkDownload'));
    }
    for (const ids of denialsByActor.values()) {
        if (ids.length >= DENIAL_THRESHOLD) ids.forEach(id => add(id, 'repeatedDenial'));
    }

    return result;
}

export interface AccessLogSummary {
    total: number;
    anomalyCount: number;
    actorCount: number;
    /** action → 건수 */
    byAction: Record<string, number>;
    /** 징후 → 건수 */
    byAnomaly: Record<AnomalyKind, number>;
}

export function summarizeAccessLogs(
    logs: AccessLog[],
    anomalies: Map<string, AnomalyKind[]>,
): AccessLogSummary {
    const byAction: Record<string, number> = {};
    const actors = new Set<string>();
    for (const log of logs) {
        byAction[log.action] = (byAction[log.action] ?? 0) + 1;
        if (log.actorUid) actors.add(log.actorUid);
    }

    const byAnomaly: Record<AnomalyKind, number> = {
        nightAccess: 0, bulkDownload: 0, repeatedDenial: 0, permissionChange: 0,
    };
    for (const kinds of anomalies.values()) {
        for (const kind of kinds) byAnomaly[kind] += 1;
    }

    return {
        total: logs.length,
        anomalyCount: anomalies.size,
        actorCount: actors.size,
        byAction,
        byAnomaly,
    };
}

/** 화면 표시용 행위 이름 — 수행업무(고시 필수 항목) 구분과 같은 낱말을 쓴다 */
export const ACTION_LABEL: Record<string, string> = {
    login: '로그인',
    logout: '로그아웃',
    loginDenied: '접속 거부',
    read: '조회',
    create: '입력',
    update: '변경',
    delete: '삭제',
    export: '다운로드',
    print: '출력',
};

export const DENY_REASON_LABEL: Record<string, string> = {
    inactive: '비활성 계정',
    pending: '승인 대기',
    orgDeleted: '삭제된 기관',
    noUserDoc: '사용자 정보 없음',
    unknown: '사유 미상',
};

/** 처리 대상 자료 이름 — 컬렉션명을 그대로 보여주면 사람이 읽을 수 없다 */
export const RESOURCE_LABEL: Record<string, string> = {
    session: '로그인',
    activityRecords: '활동기록',
    activityPlans: '활동계획',
    beneficiaries: '이용자 정보',
    users: '직원 계정',
    beneficiaryMonthlyActivities: '월별 이용 정보',
    voucherPayments: '바우처 결제',
    classMatchings: '반별 매칭',
    hourHistories: '급여량 이력',
    organizations: '기관 권한 설정',
    accessLogs: '접속기록',
    programChangeLogs: '프로그램 변경 이력',
    // superAdmin 운영 화면의 열람 (ADR-0006 T2)
    feedbacks: '피드백',
    notifications: '알림',
    orgCertificates: '증빙서류',
};

export const ROLE_LABEL: Record<string, string> = {
    superAdmin: '플랫폼 관리자',
    admin: '기관 관리자',
    employee: '직원',
    system: '시스템',
};

/**
 * 변경 항목 이름. 여기 없는 필드는 '기타 항목'으로 접는다 — 내부 필드명이 새어 나가지 않게.
 * 시작·종료처럼 짝을 이루는 필드는 같은 낱말로 묶여 한 번만 나온다.
 */
const FIELD_LABEL: Record<string, string> = {
    date: '날짜', timeSlot: '시간대', startTime: '시간', endTime: '시간',
    programCategory: '프로그램', programName: '프로그램',
    supportContent: '활동 내용', activityContent: '활동 내용',
    activityNote: '메모', specialNote: '특이사항', observationNote: '관찰 내용',
    bodyTemp: '체온', arrivalTime: '등·하원 시간', departureTime: '등·하원 시간',
    status: '상태', substituteStaffId: '대체인력', substituteStaffName: '대체인력', substituteStaffNameOverride: '대체인력',
    paymentApproved: '결제 확인', paymentModified: '결제 확인',
    name: '이름', phone: '연락처', email: '이메일', address: '주소', birthDate: '생년월일',
    disabilityType: '장애유형', disabilityGrade: '장애정도', allottedHours: '급여량', note: '특이사항',
    reducedHoursReason: '축소 사유', role: '역할(권한)', isActive: '계정 사용 여부',
    employeeMenuPermissions: '직원 메뉴 권한', group: '반', staffId: '담당자', staffIds: '담당자', staffNameOverride: '담당자',
    // 2026-08~10 실제 수정 기록에 나온 필드 중 위에 없던 것 (운영 데이터에서 뽑았다)
    program: '프로그램', programMainCategory: '프로그램 분류', programMidCategory: '프로그램 분류',
    department: '부서', position: '직위', providerId: '제공인력번호', organizationStatus: '소속 상태',
    theme: '화면 설정(다크 모드)', lastSeenReleaseDate: '새 소식 확인', fcmToken: '알림 설정',
    history: '변경 이력', terminationDate: '종결일', registrationDate: '등록일', cityGroupType: '시비 그룹형태',
    dailyPlanTemplateId: '하루 계획틀',
    approvedAt: '기관 승인', inviteCode: '초대 코드', inviteCodeIssuedAt: '초대 코드',
    aiVerified: '기관 인증', aiVerifyDetail: '기관 인증', uniqueNumber: '고유번호',
};

/** 사람에게 의미 없는 시스템 필드 — 변경 항목에서 뺀다 */
const INTERNAL_FIELDS = new Set([
    '_auditBulk', 'id', 'orgId', 'organizationId', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
    'syncSource', 'lastSyncedAt', 'beneficiaryId', 'beneficiaryName', 'yearMonth',
]);

export function describeChangedFields(fields: string[]): string {
    const labels: string[] = [];
    let hasOther = false;
    for (const f of fields) {
        if (INTERNAL_FIELDS.has(f)) continue;
        const label = FIELD_LABEL[f];
        if (!label) hasOther = true;
        else if (!labels.includes(label)) labels.push(label);
    }
    if (hasOther) labels.push('기타 항목');
    return labels.join(', ');
}

/**
 * 화면에 한 줄로 보여줄 묶음. 같은 사람이 같은 분(KST)에 같은 자료를 같은 방식으로 처리한 기록은
 * 일괄 작업 한 번이므로 한 줄로 접는다(예: 활동계획 일괄 삭제 300건 → 1줄). 원본 기록은 그대로 둔다.
 */
export interface AccessLogGroup {
    /** 묶음의 첫 기록 ID (React key) */
    id: string;
    logs: AccessLog[];
    first: AccessLog;
    anomalies: AnomalyKind[];
}

const GROUPABLE_ACTIONS = new Set(['create', 'update', 'delete', 'read']);

export function groupAccessLogs(
    logs: AccessLog[],
    anomalies: Map<string, AnomalyKind[]>,
): AccessLogGroup[] {
    const groups: AccessLogGroup[] = [];
    let current: AccessLogGroup | null = null;
    let currentKey = '';
    for (const log of logs) {
        const key = GROUPABLE_ACTIONS.has(log.action)
            ? `${log.actorUid}|${log.action}|${log.resource}|${log.at.slice(0, 16)}`
            : '';
        if (current && key && key === currentKey) {
            current.logs.push(log);
        } else {
            current = { id: log.id, logs: [log], first: log, anomalies: [] };
            groups.push(current);
            currentKey = key;
        }
        for (const kind of anomalies.get(log.id) ?? []) {
            if (!current.anomalies.includes(kind)) current.anomalies.push(kind);
        }
    }
    return groups;
}

/** 화면(컴포넌트) 이름 → 메뉴 이름. 없으면 원래 값을 그대로 보여준다 */
export const SCREEN_LABEL: Record<string, string> = {
    ActivityPlanBulkUploadModal: '활동계획 엑셀 업로드',
    ActivityRecordBulkUploadModal: '활동기록 엑셀 업로드',
    ActivityRecordManager: '활동기록 관리',
    BeneficiaryManager: '이용자 관리',
    ClassMatchingManager: '반별 매칭',
    EmployeeManager: '직원/제공인력',
    LogManager: '기록 관리',
    MonthlyActivityPlanPrintView: '활동계획지 출력',
    MonthlyActivityPrintView: '활동 기록지 출력',
    MonthlyActivityReport: '활동 기록지',
    MyRecords: '내 기록',
    ProgramPerformanceTab: '통계',
    SuperAdminDashboard: '플랫폼 관리 · 대시보드',
    SuperAdminFeedbacks: '플랫폼 관리 · 피드백',
    SuperAdminOrgApplications: '플랫폼 관리 · 기관 신청 심사',
    SuperAdminOrgDetail: '플랫폼 관리 · 기관 관리',
};
