/**
 * useOrgApplications — 기관 신청 관리 페이지의 상태/데이터 로딩/핸들러 로직
 * OrgApplicationList 컴포넌트는 이 훅을 소비하여 프레젠테이션만 담당한다.
 */
import { useState, useEffect } from 'react';
import { getPendingOrganizations, getRejectedOrganizations, rejectOrganization, deleteOrganization, createNotification, updateOrganization, approveOrganization, getOrganizationMembersByRole } from '../lib/firestore';
import { sendApprovalEmail } from '../lib/emailService';
import { ocrDocumentVerify } from '../lib/ocr';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import type { Organization } from '../types';
import { logger } from '../lib/logger';

export default function useOrgApplications(onCountChange?: () => void) {
    const [tab, setTab] = useState<'pending' | 'rejected'>('pending');
    const [applications, setApplications] = useState<Organization[]>([]);
    const [rejectedApps, setRejectedApps] = useState<Organization[]>([]);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState<Record<string, string | null>>({});
    const [selectedApp, setSelectedApp] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const { showToast } = useToast();
    const { confirm } = useConfirm();

    const fetchData = async () => {
        try {
            const [pending, rejected] = await Promise.all([
                getPendingOrganizations(),
                getRejectedOrganizations()
            ]);
            setApplications(pending as Organization[]);
            setRejectedApps(rejected as Organization[]);
            onCountChange?.();
        } catch (err) {
            logger.error('데이터 조회 실패:', err);
        } finally {
            setLoading(false);
        }
    };

    // 최초 1회 데이터 조회
    useEffect(() => {
        fetchData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleApprove = async (app: Organization) => {
        setActionLoading(prev => ({ ...prev, [app.id]: 'approve' }));
        try {
            // 승인과 초대코드 발급은 서버가 한 트랜잭션으로 처리한다 — 코드를 클라이언트가
            // 만들면 예측 가능하고(Math.random) 중복 검사도 없어, 그 코드로 남의 기관 데이터가
            // 열리거나 직원이 엉뚱한 기관으로 가입한다. 아래 부수효과(알림·이메일·알림톡)는
            // 서버가 하지 않으므로 여기서 이어서 처리한다.
            const inviteCode = await approveOrganization(app.id);

            const admins = await getOrganizationMembersByRole(app.id, 'admin');
            for (const admin of admins) {
                const { updateUser } = await import('../lib/firestore');
                await updateUser(admin.id, { organizationStatus: 'approved' });

                await createNotification({
                    targetUid: admin.id,
                    type: 'approval',
                    title: '기관 승인 완료',
                    message: `${app.name} 기관이 승인되었습니다. 초대 코드: ${inviteCode}`,
                    organizationId: app.id,
                });
            }

            // 이메일 발송 (실패해도 승인은 유지)
            try {

                if (app.applicantEmail) {
                    await sendApprovalEmail(app.applicantEmail, app.name, inviteCode, app.applicantName);

                } else {
                    console.warn('⚠️ 신청자 이메일이 없어서 이메일을 보낼 수 없습니다');
                    showToast('신청자 이메일 정보가 없어서 승인 이메일을 보내지 못했습니다.', 'warning');
                }
            } catch (emailErr) {
                console.warn('승인 이메일 발송 실패 (승인은 완료됨):', emailErr);
                showToast(`승인은 완료되었지만, 이메일 발송에 실패했습니다.\n초대코드: ${inviteCode}`, 'warning');
            }

            // 알림톡 발송 (실패해도 승인은 유지)
            try {
                if (app.applicantPhone) {
                    const { getFunctions, httpsCallable } = await import('firebase/functions');
                    const functions = getFunctions(undefined, 'asia-northeast3');
                    const sendAlimtalk = httpsCallable(functions, 'sendManualApprovalAlimtalk');
                    await sendAlimtalk({ orgId: app.id });

                } else {
                    console.warn('⚠️ 신청자 전화번호가 없어서 알림톡을 보낼 수 없습니다');
                }
            } catch (alimtalkErr) {
                console.warn('알림톡 발송 실패 (승인은 완료됨):', alimtalkErr);
            }

            // 상태 업데이트
            setApplications(prev => prev.filter(a => a.id !== app.id));
            onCountChange?.();

        } catch (err) {
            logger.error('승인 실패:', err);
        } finally {
            setActionLoading(prev => ({ ...prev, [app.id]: null }));
        }
    };

    const handleReject = async (app: Organization) => {
        // 사유는 반려 안내 알림톡 #{반려사유} 로 신청자에게 그대로 전달된다 — 반드시 받는다.
        // (빈 값이면 알리고가 변수 미치환으로 거부하고, 신청자는 이유도 모른 채 반려만 통보받는다)
        const input = await confirm({
            title: `${app.name} 기관 신청 거절`,
            message: '반려 사유를 입력해 주세요. 입력한 내용이 신청자에게 알림톡으로 그대로 발송됩니다.',
            type: 'input',
            inputLabel: '반려 사유',
            inputPlaceholder: '예) 제출한 증빙서류의 기관명이 신청 기관명과 일치하지 않습니다.',
            confirmText: '거절하고 안내 발송',
            confirmColor: 'danger',
        });
        if (typeof input !== 'string') return; // 취소
        const reason = input.trim();
        if (!reason) {
            showToast('반려 사유를 입력해야 거절할 수 있습니다.', 'warning');
            return;
        }

        setActionLoading(prev => ({ ...prev, [app.id]: 'reject' }));
        try {
            await rejectOrganization(app.id, reason);

            const admins = await getOrganizationMembersByRole(app.id, 'admin');
            for (const admin of admins) {
                await createNotification({
                    targetUid: admin.id,
                    type: 'rejection',
                    title: '기관 승인 거절',
                    message: `${app.name} 기관 신청이 거절되었습니다.`,
                    organizationId: app.id,
                });
            }

            // 반려 안내 알림톡 (실패해도 거절은 유지 — 승인 흐름과 동일한 원칙).
            // 서버가 문서의 rejectionReason 을 읽어 발송하므로 사유를 다시 넘기지 않는다.
            try {
                if (app.applicantPhone) {
                    const { getFunctions, httpsCallable } = await import('firebase/functions');
                    const functions = getFunctions(undefined, 'asia-northeast3');
                    const sendRejection = httpsCallable(functions, 'sendManualRejectionAlimtalk');
                    const res = await sendRejection({ orgId: app.id });
                    const data = res.data as { success?: boolean; message?: string };
                    if (!data?.success) {
                        showToast(`거절은 완료됐지만 반려 안내 발송에 실패했습니다.\n${data?.message ?? ''}`, 'warning');
                    }
                } else {
                    showToast('거절은 완료됐지만 신청자 전화번호가 없어 반려 안내를 보내지 못했습니다.', 'warning');
                }
            } catch (alimtalkErr) {
                logger.error('반려 알림톡 발송 실패 (거절은 완료됨):', alimtalkErr);
                showToast('거절은 완료됐지만 반려 안내 알림톡 발송에 실패했습니다.', 'warning');
            }

            // 로컬 상태 업데이트
            setApplications(prev => prev.filter(a => a.id !== app.id));
            setRejectedApps(prev => [{ ...app, status: 'rejected', rejectionReason: reason }, ...prev]);
            onCountChange?.();

        } catch (err) {
            logger.error('거절 실패:', err);
            showToast('거절 처리에 실패했습니다.', 'error');
        } finally {
            setActionLoading(prev => ({ ...prev, [app.id]: null }));
        }
    };

    const handleDelete = async (app: Organization) => {
        if (!await confirm({ message: `${app.name} 기관의 신청 기록을 완전히 삭제하시겠습니까?`, confirmColor: 'danger' })) return;

        setActionLoading(prev => ({ ...prev, [app.id]: 'delete' }));
        try {
            await deleteOrganization(app.id);

            setRejectedApps(prev => prev.filter(a => a.id !== app.id));
        } catch (err) {
            logger.error('삭제 실패:', err);
        } finally {
            setActionLoading(prev => ({ ...prev, [app.id]: null }));
        }
    };

    // 거절된 신청을 대기중으로 되돌리기
    const handleMoveToPending = async (app: Organization) => {
        if (!await confirm({ message: `${app.name} 기관의 신청을 대기 중 상태로 되돌리시겠습니까?` })) return;

        setActionLoading(prev => ({ ...prev, [app.id]: 'moveToPending' }));
        try {
            await updateOrganization(app.id, {
                status: 'pending',
                rejectedAt: null,
            } as Record<string, unknown>);
            showToast(`${app.name} 기관이 대기 중으로 이동되었습니다.`, 'success');
            setRejectedApps(prev => prev.filter(a => a.id !== app.id));
            setApplications(prev => [{ ...app, status: 'pending' }, ...prev]);
            onCountChange?.();
        } catch (err) {
            logger.error('대기중 이동 실패:', err);
        showToast('대기중으로 이동하는데 실패했습니다.', 'error');
        } finally {
            setActionLoading(prev => ({ ...prev, [app.id]: null }));
        }
    };

    // AI 재분석
    const handleAiReanalyze = async (app: Organization) => {
        if (!app.uniqueNumberImageUrl) {
            showToast('고유번호증 사본이 없어 AI 분석을 할 수 없습니다.', 'warning');
            return;
        }
        setActionLoading(prev => ({ ...prev, [app.id]: 'ai' }));
        try {
            const ocrResult = await ocrDocumentVerify(app.uniqueNumberImageUrl!, app.name) as Record<string, unknown>;
            await updateOrganization(app.id, {
                aiVerified: ocrResult.aiVerified || false,
                aiVerifyDetail: {
                    documentType: ocrResult.documentType,
                    uniqueNumber: ocrResult.uniqueNumber,
                    extractedName: ocrResult.extractedName,
                    nameMatch: ocrResult.nameMatch,
                    address: ocrResult.address,
                    // 자동 승인 조건 4가지를 모두 저장해야 화면이 미충족 사유를 그대로 읽어 보여줄 수 있다.
                    nonProfit: ocrResult.nonProfit ?? false,
                    duplicateUniqueNumber: ocrResult.duplicateUniqueNumber ?? false,
                },
                uniqueNumber: ocrResult.uniqueNumber || '',
                address: ocrResult.address || '',
                // 자동 분석이 남긴 실패 흔적은 이번 성공으로 무효 — 경고 배지가 남지 않게 지운다.
                aiVerifyError: null,
            } as Record<string, unknown>);

            const updatedApp = {
                ...app,
                aiVerified: ocrResult.aiVerified as boolean || false,
                aiVerifyDetail: {
                    documentType: ocrResult.documentType as string,
                    uniqueNumber: ocrResult.uniqueNumber as string,
                    extractedName: ocrResult.extractedName as string,
                    nameMatch: ocrResult.nameMatch as boolean,
                    address: ocrResult.address as string,
                    nonProfit: (ocrResult.nonProfit as boolean) ?? false,
                    duplicateUniqueNumber: (ocrResult.duplicateUniqueNumber as boolean) ?? false,
                },
                uniqueNumber: (ocrResult.uniqueNumber as string) || '',
                address: (ocrResult.address as string) || '',
                aiVerifyError: null,
            };
            setApplications(prev => prev.map(a => a.id === app.id ? updatedApp : a));
            setRejectedApps(prev => prev.map(a => a.id === app.id ? updatedApp : a));

        } catch (err) {
            logger.error('AI 재분석 실패:', err);
        showToast('AI 문서 분석에 실패했습니다. 이미지가 선명한지 확인 후 다시 시도해주세요.', 'error');
        } finally {
            setActionLoading(prev => ({ ...prev, [app.id]: null }));
        }
    };

    const rawList = tab === 'pending' ? applications : rejectedApps;
    const currentList = rawList.filter(app => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
            app.name?.toLowerCase().includes(q) ||
            app.applicantName?.toLowerCase().includes(q) ||
            app.applicantEmail?.toLowerCase().includes(q) ||
            app.applicantPhone?.includes(q) ||
            app.uniqueNumber?.toLowerCase().includes(q) ||
            app.address?.toLowerCase().includes(q)
        );
    });

    return {
        tab,
        setTab,
        applications,
        rejectedApps,
        loading,
        actionLoading,
        selectedApp,
        setSelectedApp,
        searchQuery,
        setSearchQuery,
        handleApprove,
        handleReject,
        handleDelete,
        handleMoveToPending,
        handleAiReanalyze,
        currentList,
    };
}
