/**
 * Firestore 함수 통합 re-export — 장애인주간활동 도메인
 *
 * 모든 Firestore 관련 함수를 컬렉션별 모듈에서 가져와 통합 export합니다.
 * 기존 `import { ... } from '../lib/firestore'` 구문이 그대로 동작합니다.
 */

// 사용자 (Users)
export {
    getUser,
    createUser,
    leaveOrganization,
    updateUser,
    getOrganizationMembers,
    getOrgMemberDirectory,
    getOrgMemberCounts,
    getOrganizationMembersByRole,
} from './users';


// 기관 (Organizations)
export {
    createOrganization,
    getOrganization,
    updateOrganization,
    deleteOrganization,
    permanentDeleteOrganization,
    restoreOrganization,
    withdrawOrganization,
    getPendingOrganizations,
    getRejectedOrganizations,
    getDeletedOrganizations,
    getWithdrawnOrganizations,
    getApprovedOrganizations,
    approveOrganization,
    rejectOrganization,
    generateInviteCode,
    findOrganizationByInviteCode,
    regenerateInviteCode,
} from './organizations';

// 알림 (Notifications)
export {
    createNotification,
    getNotifications,
    markNotificationRead,
    subscribeNotifications,
    deleteNotification,
} from './notifications';

// 커스텀 휴일 (Custom Holidays)
export {
    getCustomHolidays,
    addCustomHoliday,
    deleteCustomHoliday,
} from './holidays';

// 일정 설정 이력 (Schedule Settings)
export {
    getScheduleSettings,
    addScheduleSetting,
    updateScheduleSetting,
    deleteScheduleSetting,
} from './scheduleSettings';


// 피드백 (Feedbacks)
export {
    createFeedback,
    getAllFeedbacks,
    updateFeedback,
    deleteFeedback,
} from './feedbacks';

// 슈퍼관리자 관리
export {
    getSuperAdmins,
    getUserByEmail,
    addSuperAdmin,
    removeSuperAdmin,
} from './superAdmin';

// 사전 등록 직원 (Pre-registered) / 직원 상태 변경 로그
export {
    getPreRegistered,
    addPreRegistered,
    deletePreRegistered,
} from './preRegistered';
export { addEmployeeStatusLog } from './employeeStatusLogs';

// 장애인주간활동 도메인 Firestore 함수
export * from './beneficiaries';
export * from './groups';
export * from './programs';
export * from './activityPlans';
export * from './activityRecords';
export * from './programChangeLogs';
export * from './dailyPlanTemplates';
export * from './payments';
export * from './voucherPayments';

