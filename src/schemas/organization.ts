import { z } from 'zod';
import { timestampSchema } from './common';

export const orgStatusSchema = z.enum(['pending', 'approved', 'rejected', 'deleted', 'withdrawn']);

export const dailyPlanTemplateItemSchema = z.object({
    id: z.string().catch(''),
    name: z.string().catch(''),
    startTime: z.string().catch(''),
    endTime: z.string().catch(''),
});

export const organizationSchema = z.object({
    id: z.string().catch(''),
    name: z.string().catch(''),
    address: z.string().optional().catch(undefined),
    // 주소 지오코딩 좌표 — 슈퍼관리자 대시보드 지도/좌표 등록에서 사용.
    // 문자열 좌표(기존/수동 입력)는 coerce 로 받되, 빈 문자열·null 은 undefined 로 먼저 걸러
    // z.coerce.number 가 0 으로 바꿔 Null Island(0,0)로 저장되는 부작용을 막는다.
    lat: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().optional()).catch(undefined),
    lng: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().optional()).catch(undefined),
    phone: z.string().optional().catch(undefined),
    representativeName: z.string().optional().catch(undefined),
    adminEmail: z.string().optional().catch(undefined),
    applicantUid: z.string().catch(''),
    applicantEmail: z.string().optional().catch(undefined),
    applicantName: z.string().optional().catch(undefined),
    applicantPhone: z.string().optional().catch(undefined),
    message: z.string().optional().catch(undefined),
    approvalLine: z.array(z.object({ title: z.string().catch('') })).optional().catch(undefined),
    hideApprovalLine: z.boolean().optional().catch(undefined),
    status: orgStatusSchema.catch('pending'),
    inviteCode: z.string().optional().catch(undefined),
    /**
     * 초대코드 발급 시각 — 서버(functions/src/utils/inviteCode.ts)만 쓴다.
     * 초대코드에는 만료 정책이 없어 한 번 나간 코드가 무기한 유효하므로, 관리자가 코드의
     * 나이를 보고 스스로 재발급을 판단할 수 있게 남긴다. 2026-08-23 이전에 발급된 코드에는
     * 이 값이 없다(backfill 하지 않았다 — 실제 발급 시각을 알 수 없다).
     */
    inviteCodeIssuedAt: timestampSchema.optional().catch(undefined),
    uniqueNumber: z.string().optional().catch(undefined),
    uniqueNumberImageUrl: z.string().optional().catch(undefined),
    /**
     * 증빙서류 사본이 보존기간 경과로 파기된 시각(cleanupCertificateImages).
     * 이게 있으면 화면에서 "서류를 안 낸 신청"과 "보존기간이 지나 지운 신청"을
     * 구분할 수 있다 — 없으면 운영자가 파기된 건을 미제출로 오해한다.
     */
    certificateImageDeletedAt: timestampSchema.optional().catch(undefined),
    aiVerified: z.boolean().optional().catch(undefined),
    aiVerifyDetail: z.object({
        documentType: z.string().optional().catch(undefined),
        uniqueNumber: z.string().optional().catch(undefined),
        extractedName: z.string().optional().catch(undefined),
        nameMatch: z.boolean().optional().catch(undefined),
        address: z.string().optional().catch(undefined),
        /** 자동 승인 조건 — 비영리 서류로 판별됐는지. 화면의 미충족 사유 표시에 쓰인다. */
        nonProfit: z.boolean().optional().catch(undefined),
        /** 자동 승인 조건 — 고유번호가 10자리이고 검증번호(마지막 자리)가 맞는지. */
        uniqueNumberValid: z.boolean().optional().catch(undefined),
        /** 자동 승인 조건 — 같은 고유번호의 pending/approved 기관이 이미 있는지. */
        duplicateUniqueNumber: z.boolean().optional().catch(undefined),
        // rejected·reason(자동거절 기능 잔재)은 2026-07-29 제거했다 — 기능은 2026-06 에 삭제됐고,
        // 프로덕션 organizations 6건 중 해당 필드를 가진 문서가 0건임을 확인했다.
        // 자동 거절은 하지 않는 설계이므로 되살리지 말 것(미충족 시 pending 유지 → 수동 검토).
    }).optional().catch(undefined),
    /**
     * AI 분석이 **실행됐지만 실패**한 경우의 흔적. 이게 없으면 신청 관리 화면에서
     * "아직 안 돌림"과 "돌렸는데 실패함"이 구분되지 않아 장애가 조용히 묻힌다.
     * 성공하면 서버는 필드를 삭제하고, 클라이언트 재분석은 null 로 덮어쓴다.
     */
    aiVerifyError: z.object({
        message: z.string().optional().catch(undefined),
        at: timestampSchema.optional().catch(undefined),
    }).nullable().optional().catch(undefined),
    createdAt: timestampSchema.optional().catch(undefined),
    approvedAt: timestampSchema.optional().catch(undefined),
    rejectedAt: timestampSchema.optional().catch(undefined),
    /** 거절 사유(운영자 입력). 반려 안내 알림톡 #{반려사유} 와 디스코드 알림이 이 값을 읽는다. */
    rejectionReason: z.string().optional().catch(undefined),
    deletedAt: timestampSchema.nullable().optional().catch(null),
    withdrawnAt: timestampSchema.nullable().optional().catch(null),
    withdrawalReason: z.string().optional().catch(undefined),
    withdrawalReasonDetail: z.string().optional().catch(undefined),
    withdrawnBy: z.string().optional().catch(undefined),
    firstEmployeeRegisteredAt: timestampSchema.optional().catch(undefined),
    timeToFirstEmployeeDays: z.number().optional().catch(undefined),
    beneficiaryGroups: z.array(z.string()).optional().catch(undefined),
    groupHistory: z.array(z.object({
        yearMonth: z.string().catch(''),
        groups: z.array(z.string()).catch([]),
    })).optional().catch(undefined),
    /**
     * 운영 순서 가이드(대시보드 안내)의 **기관 공유** 상태.
     *
     * 이용자 등록·반편성은 기관이 일괄로 하는 일이라 진행 상황도 기관 단위다. 예전에는
     * 닫기·완료 표시가 브라우저 localStorage 에 있어서 담당자마다 따로 놀았고, 기관 구분도
     * 없어 슈퍼관리자가 한 기관에서 닫으면 다른 기관에서도 안 떴다.
     *
     * 값은 'YYYY-MM' — 그 달 동안만 숨긴다. 월이 바뀌면 그 달 준비를 다시 안내한다.
     */
    workflowGuide: z.object({
        /** 이 달에 기관이 안내를 닫았다 */
        dismissedYearMonth: z.string().optional().catch(undefined),
        /** 이 달 핵심 단계(1~4)가 모두 끝났다 — 다음 진입부터 신호 조회를 건너뛴다 */
        completedYearMonth: z.string().optional().catch(undefined),
    }).optional().catch(undefined),
    departments: z.array(z.string()).optional().catch(undefined),
    excludeWeekends: z.boolean().optional().catch(undefined),
    excludeHolidays: z.boolean().optional().catch(undefined),
    dailyPlanTemplate: z.array(dailyPlanTemplateItemSchema).optional().catch(undefined),
    cityHoursDefault: z.coerce.number().optional().catch(undefined),
    employeeMenuPermissions: z.record(z.string(), z.enum(['read', 'write'])).optional().catch(undefined),
    /**
     * 기관 직인(도장) 이미지. 활동계획·기록지 출력 푸터의 '(인)' 자리에 합성한다.
     * Storage URL이 아니라 data URI(PNG)로 저장한다 — 과거 출력이 html2canvas 캡처였을 때
     * Storage 이미지가 버킷 CORS 미설정 시 캔버스를 오염시켜 직인이 누락됐다. 네이티브 인쇄로
     * 전환된 지금도 외부 이미지 로드 실패 없이 즉시 렌더되도록 data URI 를 유지한다(투명 배경 보존 위해 PNG).
     */
    // 빈 문자열("")은 직인 삭제 상태의 정상 값이므로 허용한다(handleSealDelete가 ""로 저장).
    // 빈 문자열을 막으면 삭제 후 로드 시 검증 실패→.catch(undefined) 예외 경로에 의존하게 된다.
    sealImageDataUrl: z.string().regex(/^$|^data:image\/(png|jpeg|jpg|gif);base64,/, "올바른 이미지 data URI 형식이 아닙니다.").optional().catch(undefined),
});

export type OrganizationSchemaType = z.infer<typeof organizationSchema>;
