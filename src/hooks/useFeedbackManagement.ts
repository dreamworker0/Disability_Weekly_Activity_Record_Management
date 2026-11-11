import { useState, useEffect, useMemo, useCallback } from 'react';
import { getAllFeedbacks, updateFeedback, deleteFeedback, getOrganization } from '../lib/firestore';
import type { Feedback } from '../types';
import { useToast } from './useToast';
import { logger } from '../lib/logger';
import { callWithTokenRefresh } from '../lib/callable';
import { useSafeTimeout } from './useSafeTimeout';
import { logAuditViewByOrg } from '../lib/auditLog';

function getTime(fb: Feedback) {
    if (!fb.createdAt) return 0;
    const ms = new Date(fb.createdAt).getTime();
    return isNaN(ms) ? 0 : ms;
}

export default function useFeedbackManagement() {
    // 언마운트 시 자동 취소되는 타이머 (useSafeTimeout 주석 참고)
    const setSafeTimeout = useSafeTimeout();

    const { showToast } = useToast();
    const [feedbacks, setFeedbacks] = useState<Feedback[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [filter, setFilter] = useState<'all' | 'unread' | 'resolved'>('unread');
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<Feedback | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [orgNames, setOrgNames] = useState<Record<string, string>>({});

    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
    const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
    const [copiedMessage, setCopiedMessage] = useState<string | null>(null);
    const [sendingReply, setSendingReply] = useState<string | null>(null);
    const [replyError, setReplyError] = useState<string | null>(null);
    const [regeneratingDraftId, setRegeneratingDraftId] = useState<string | null>(null);

    useEffect(() => {
        let isMounted = true;
        getAllFeedbacks(300).then((data) => {
            if (!isMounted) return;
            setFeedbacks(data);
            setLoading(false);

            // 접속기록(ADR-0006 T2) — 피드백에는 작성자 이메일·이름과 본문이 있다.
            // 작성자 기관마다 1건씩 그 기관 접속기록에 남겨 기관이 점검할 수 있게 한다.
            logAuditViewByOrg(
                data,
                fb => ({ orgId: fb.organizationId, subjectId: fb.authorUid }),
                { resource: 'feedbacks', screen: 'SuperAdminFeedbacks', queryCond: '피드백 목록(최근 300건)' },
            );

            // 고유 organizationId 수집 → 기관명 조회
            const orgIds = [...new Set(data.map(fb => fb.organizationId).filter(Boolean))] as string[];
            const newIds = orgIds.filter(id => !orgNames[id]);
            if (newIds.length > 0) {
                Promise.all(newIds.map(async id => {
                    const org = await getOrganization(id);
                    return [id, org?.name || id] as [string, string];
                })).then(entries => {
                    if (isMounted) {
                        setOrgNames(prev => ({ ...prev, ... Object.fromEntries(entries) }));
                    }
                }).catch(err => { logger.error('조직명 일괄 불러오기 실패:', err);  });
            }
        }).catch(err => {
            logger.error(err);
            showToast('오류가 발생했습니다.', 'error');
            if (isMounted) setLoading(false);
        });

        return () => { isMounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleToggleResolve = useCallback(async (fb: Feedback) => {
        const newStatus = (fb.status === 'read' || fb.status === 'resolved') ? 'unread' : 'resolved';
        try {
            await updateFeedback(fb.id, { status: newStatus });
            setFeedbacks(prev =>
                prev.map(f => f.id === fb.id ? { ...f, status: newStatus } : f)
            );
        } catch (err) {
            logger.error('상태 변경 실패:', err);
        }
    }, []);

    const handleDelete = useCallback(async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await deleteFeedback(deleteTarget.id);
            setFeedbacks(prev => prev.filter(f => f.id !== deleteTarget.id));
        } catch (err) {
            logger.error('삭제 실패:', err);
        } finally {
            setDeleting(false);
            setDeleteTarget(null);
        }
    }, [deleteTarget]);

    // 필터링
    const filteredRaw = feedbacks.filter(fb => {
        if (filter === 'unread' && (fb.status === 'read' || fb.status === 'resolved')) return false;
        if (filter === 'resolved' && fb.status === 'unread') return false;

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            return (
                fb.userName?.toLowerCase().includes(q) ||
                fb.userEmail?.toLowerCase().includes(q) ||
                fb.message?.toLowerCase().includes(q)
            );
        }
        return true;
    });

    // 정렬/그룹핑
    const groupedFeedbacks = useMemo(() => {
        const groups = new Map<string, { key: string; name: string; email: string; orgName: string; items: Feedback[]; unreadCount: number }>();
        for (const fb of filteredRaw) {
            const key = fb.userEmail || fb.userName || fb.id;
            if (!groups.has(key)) {
                const orgId = fb.organizationId || '';
                groups.set(key, {
                    key,
                    name: fb.userName || '이름 없음',
                    email: fb.userEmail || '',
                    orgName: fb.organizationName || (orgId ? (orgNames[orgId] || '') : ''),
                    items: [],
                    unreadCount: 0,
                });
            }
            const group = groups.get(key)!;
            group.items.push(fb);
            if (fb.status !== 'read' && fb.status !== 'resolved') group.unreadCount++;
        }

        for (const group of groups.values()) {
            group.items.sort((a, b) => getTime(b) - getTime(a));
        }

        return [...groups.values()].sort(
            (a, b) => getTime(b.items[0]) - getTime(a.items[0])
        );
    }, [filteredRaw, orgNames]);

    const toggleGroup = useCallback((key: string) => {
        setExpandedGroups(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    }, []);

    const handleCopyEmail = useCallback(async (e: React.MouseEvent, email: string) => {
        e.stopPropagation();
        try {
            await navigator.clipboard.writeText(email);
            setCopiedEmail(email);
            setSafeTimeout(() => setCopiedEmail(null), 1500);
        } catch (err) {
            logger.error('클립보드 복사 실패:', err);
        }
    }, [setSafeTimeout]);

    const handleCopyMessage = useCallback(async (e: React.MouseEvent, fbId: string, message: string) => {
        e.stopPropagation();
        try {
            await navigator.clipboard.writeText(message);
            setCopiedMessage(fbId);
            setSafeTimeout(() => setCopiedMessage(null), 1500);
        } catch (err) {
            logger.error('본문 복사 실패:', err);
        }
    }, [setSafeTimeout]);

    // AI 초안 강제 재생성
    const handleRegenerateDraft = useCallback(async (feedbackId: string) => {
        setRegeneratingDraftId(feedbackId);
        try {
            const response = await callWithTokenRefresh<
                { feedbackId: string },
                { success: boolean; faqId: string | null; confidence: number; draft: string }
            >('regenerateFeedbackDraft', { feedbackId });
            
            if (response.data && response.data.success) {
                // 로컬 상태 업데이트
                setFeedbacks(prev => prev.map(f => f.id === feedbackId ? {
                    ...f,
                    aiDraft: response.data.draft,
                    aiMatchedFaqId: response.data.faqId,
                    aiMatchedFaqIndex: undefined,
                    aiConfidence: response.data.confidence,
                } : f));
                showToast('AI 초안이 새롭게 작성되었습니다.', 'success');
            } else {
                throw new Error('응답 실패');
            }
        } catch (err) {
            logger.error('AI 초안 재생성 실패:', err);
        showToast('초안을 새로 생성하지 못했습니다. 콘솔 로그를 확인해주세요.', 'error');
        } finally {
            setRegeneratingDraftId(null);
        }
    }, [showToast]);

    // 답변 발송
    const handleSendReply = useCallback(async (feedbackId: string, replyText: string) => {
        setSendingReply(feedbackId);
        setReplyError(null);
        try {
            const res = await callWithTokenRefresh<
                { feedbackId: string; replyText: string },
                { success: boolean; channel?: 'email' | 'app' }
            >('sendFeedbackReply', { feedbackId, replyText });
            // 로컬 상태 즉시 업데이트
            setFeedbacks(prev =>
                prev.map(f => f.id === feedbackId
                    ? { ...f, reply: replyText, status: 'resolved' as const, repliedBy: 'superAdmin' as const }
                    : f
                )
            );
            // 비로그인 공개 문의는 계정이 없어 앱 알림 대신 문의자 이메일로 나간다.
            showToast(
                res.data?.channel === 'email' ? '답변을 문의자 이메일로 보냈습니다.' : '답변이 성공적으로 발송되었습니다.',
                'success',
            );
        } catch (err) {
            logger.error('답변 발송 실패:', err);
            // 서버는 메일이 실패하면 답변을 저장하지 않는다 — 그대로 다시 보내면 된다.
            const message = (err as { message?: string })?.message;
            setReplyError(message && /메일|이메일/.test(message) ? message : '답변 발송에 실패했습니다. 다시 시도해주세요.');
        } finally {
            setSendingReply(null);
        }
    }, [showToast]);

    const totalFiltered = groupedFeedbacks.reduce((s, g) => s + g.items.length, 0);
    const unreadCount = feedbacks.filter(f => f.status !== 'read' && f.status !== 'resolved').length;
    const resolvedCount = feedbacks.filter(f => f.status === 'read' || f.status === 'resolved').length;

    const timelineFeedbacks = useMemo(() => {
        return [...filteredRaw].sort((a, b) => getTime(b) - getTime(a));
    }, [filteredRaw]);

    return {
        loading,
        feedbacks,
        searchQuery,
        setSearchQuery,
        filter,
        setFilter,
        selectedImage,
        setSelectedImage,
        deleteTarget,
        setDeleteTarget,
        deleting,
        orgNames,
        expandedId,
        setExpandedId,
        expandedGroups,
        copiedEmail,
        copiedMessage,
        sendingReply,
        replyError,
        regeneratingDraftId,
        handleToggleResolve,
        handleDelete,
        handleSendReply,
        handleRegenerateDraft,
        groupedFeedbacks,
        timelineFeedbacks,
        toggleGroup,
        handleCopyEmail,
        handleCopyMessage,
        totalFiltered,
        unreadCount,
        resolvedCount,
    };
}
