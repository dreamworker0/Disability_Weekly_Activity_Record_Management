/**
 * orgApprovalBlockers — 기관 자동 승인이 막힌 사유를 사람이 읽을 문장으로 변환한다.
 *
 * 서버(autoApproveOrgApplication)의 자동 승인 조건은 AND 4가지다:
 *   1. 서류상 기관명 = 신청 기관명 (nameMatch)
 *   2. 고유번호/사업자등록번호 추출됨 + 검증번호가 맞음 (uniqueNumberValid)
 *   3. 비영리 서류로 판별됨 (nonProfit)
 *   4. 같은 고유번호의 pending/approved 기관이 없음 (duplicateUniqueNumber)
 *
 * 하나라도 불충족이면 자동 거절이 아니라 pending 유지 → superAdmin 수동 검토다.
 * 화면은 "무엇이 걸렸는지"를 글로 보여줘야 한다 — 점 색깔로 유추하게 두면 운영자가
 * 서류를 다시 받아야 하는지, 그냥 승인해도 되는지 판단할 수 없다.
 */
import type { Organization } from '../types';

export interface OrgApprovalBlocker {
    /** React key + 테스트 식별자 */
    key: 'nameMismatch' | 'noUniqueNumber' | 'invalidUniqueNumber' | 'notNonProfit' | 'duplicateUniqueNumber' | 'unknown';
    /** 운영자에게 보여줄 사유 한 줄 */
    label: string;
    /** 근거가 되는 실제 값 (있을 때만) */
    detail?: string;
}

/**
 * 저장된 AI 검증 결과에서 자동 승인 미충족 사유를 뽑는다.
 * 이미 자동 승인된(aiVerified) 건은 빈 배열.
 */
export function getAutoApprovalBlockers(app: Organization): OrgApprovalBlocker[] {
    const detail = app.aiVerifyDetail;
    if (!detail) return [];

    const blockers: OrgApprovalBlocker[] = [];

    if (detail.nameMatch === false) {
        blockers.push({
            key: 'nameMismatch',
            label: '서류상 기관명이 신청 기관명과 다릅니다.',
            detail: `서류: ${detail.extractedName || '읽지 못함'} / 신청: ${app.name}`,
        });
    }

    if (!detail.uniqueNumber) {
        blockers.push({
            key: 'noUniqueNumber',
            label: '서류에서 고유번호(또는 사업자등록번호)를 읽지 못했습니다.',
        });
    }

    // 번호는 읽었는데 있을 수 없는 번호 — OCR 오독이거나 서류가 위조됐을 수 있다.
    // 이 값도 검증번호 확인 이전에 분석된 문서에는 없으므로 false 일 때만 사유로 올린다.
    if (detail.uniqueNumber && detail.uniqueNumberValid === false) {
        blockers.push({
            key: 'invalidUniqueNumber',
            label: '읽은 고유번호가 올바른 번호가 아닙니다(검증번호 불일치). 서류 원본의 번호를 직접 확인해 주세요.',
            detail: `읽은 번호: ${detail.uniqueNumber}`,
        });
    }

    // nonProfit·duplicateUniqueNumber 는 이 기능 이전에 분석된 문서에는 없다.
    // 값이 없으면 "모른다"이지 "통과"가 아니므로, 단정할 수 있을 때만 사유로 올린다.
    if (detail.nonProfit === false) {
        blockers.push({
            key: 'notNonProfit',
            label: '비영리 기관 서류로 판별되지 않았습니다.',
            detail: detail.documentType ? `문서 유형: ${detail.documentType}` : undefined,
        });
    }

    if (detail.duplicateUniqueNumber === true) {
        blockers.push({
            key: 'duplicateUniqueNumber',
            label: '같은 고유번호로 이미 등록되었거나 신청 중인 기관이 있습니다.',
            detail: detail.uniqueNumber ? `고유번호: ${detail.uniqueNumber}` : undefined,
        });
    }

    // 자동 승인은 안 됐는데 짚어낼 사유가 없다 = 사유를 저장하지 않던 시절의 문서.
    // 빈 목록을 보여주면 "사유 없음 = 문제 없음"으로 오해되므로 재분석을 유도한다.
    if (blockers.length === 0 && !app.aiVerified) {
        blockers.push({
            key: 'unknown',
            label: '이전 버전에서 분석된 건이라 미충족 사유가 기록되어 있지 않습니다. 재분석해 주세요.',
        });
    }

    return blockers;
}
