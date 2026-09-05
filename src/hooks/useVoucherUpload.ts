import { useState, useEffect, useMemo, useCallback } from 'react';
import { db } from '../lib/firebase';
import { collection, writeBatch, doc, query, where, getDocs, getCountFromServer } from 'firebase/firestore';
import { VoucherRow } from '../utils/voucherParserUtils';
import { toast } from '../lib/notify';
import { useAuth } from './useAuth';
import { logger } from '../lib/logger';
import { localCache } from '../lib/localCache';
import { deleteVoucherPaymentsByIds, getVoucherPaymentsByYearMonth } from '../lib/firestore/voucherPayments';
import type { VoucherPayment } from '../types/voucherPayment';
import { z } from 'zod';

// 전체 기간 통계에 필요한 두 필드만 검증한다. 형태가 어긋난 문서는 이름 없는 1건으로 세어 건수는 유지한다.
const voucherStatRowSchema = z.object({
    approvedAt: z.string().optional().catch(undefined),
    beneficiaryName: z.string().catch(''),
});

/**
 * 업로드 화면이 다루는 저장된 바우처 1건.
 *
 * 예전에는 `VoucherRow`(엑셀 파서 중간 구조)를 확장한 **별도 타입**이었고, 조회도
 * `getDocs` + `as` 캐스트였다(AI_RULES Rule 1 위반 · ADR-0003 의 "직접 쿼리 경로").
 * 지금은 도메인 정본 타입을 그대로 쓴다 — 조회는 `getVoucherPaymentsByYearMonth` 가
 * Zod `safeParse` 로 검증해 돌려준다.
 */
export type SavedVoucher = VoucherPayment;

export interface AllTimeStats {
    startDate: string;
    endDate: string;
    totalCount: number;
    uniqueBeneficiaries: number;
    loading: boolean;
}

/** 지난 24개월 목록 (yyyy-MM 형식) */
export function getMonthOptions(): string[] {
    const opts: string[] = [];
    const now = new Date();
    for (let i = 0; i < 24; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        opts.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return opts;
}

export function formatYearMonth(ym: string) {
    if (!ym) return '';
    const [y, m] = ym.split('-');
    return `${y}년 ${m}월`;
}


export function useVoucherUpload() {
    const { userData } = useAuth();
    const orgId = userData?.organizationId || '';

    const monthOptions = useMemo(() => getMonthOptions(), []);
    const [selectedMonth, setSelectedMonth] = useState(monthOptions[0]);
    
    const [savedList, setSavedList] = useState<SavedVoucher[]>([]);
    const [loadingSaved, setLoadingSaved] = useState(false);
    const [totalBeneficiariesCount, setTotalBeneficiariesCount] = useState(0);

    const [allTimeStats, setAllTimeStats] = useState<AllTimeStats>({
        startDate: '-', endDate: '-', totalCount: 0, uniqueBeneficiaries: 0, loading: false
    });
    // 전체 누적 통계 갱신 트리거 — 업로드/삭제 시에만 증가시켜 재조회한다.
    // (월 변경 시에는 savedList 가 바뀌어도 전체 통계는 그대로이므로 재스캔하지 않는다)
    const [allTimeStatsVersion, setAllTimeStatsVersion] = useState(0);
    const refreshAllTimeStats = useCallback(() => {
        if (orgId) localCache.invalidate(`voucherAllTimeStats_${orgId}`);
        setAllTimeStatsVersion(v => v + 1);
    }, [orgId]);

    const [uploading, setUploading] = useState(false);
    const [deleting, setDeleting] = useState(false);

    // 검색 필터 상태
    const [searchName, setSearchName] = useState('');
    const [currentPage, setCurrentPage] = useState(1);

    // 개별 삭제용 선택 상태 — 화면에 보이지 않는 행을 실수로 지우는 일이 없도록
    // 조회 월/검색어가 바뀌면 선택을 비운다.
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

    // 필터 조건 변경 시 1페이지로 리셋
    useEffect(() => {
        setCurrentPage(1);
        setSelectedIds(new Set());
    }, [searchName, selectedMonth]);

    // 대상자 총 수 가져오기
    useEffect(() => {
        if (!orgId) return;
        const fetchBeneficiariesCount = async () => {
            try {
                const coll = collection(db, 'beneficiaries');
                const q = query(coll, where('orgId', '==', orgId), where('isActive', '==', true));
                const snapshot = await getCountFromServer(q);
                setTotalBeneficiariesCount(snapshot.data().count);
            } catch (err) {
                logger.error('[VoucherUpload] 대상자 수 조회 실패', err);
        toast.error('[VoucherUpload] 대상자 수 조회 실패');}
        };
        fetchBeneficiariesCount();
    }, [orgId]);

    // 저장된 바우처 조회
    const fetchSaved = useCallback(async (ym: string) => {
        if (!orgId) return;
        setLoadingSaved(true);
        setSavedList([]);
        try {
            // 도메인 CRUD 경유 — Zod safeParse 로 검증된 값이 온다(ADR-0003 의 공식 경로).
            const rawList = await getVoucherPaymentsByYearMonth(orgId, ym);
            rawList.sort((a, b) => a.seq - b.seq);

            setSavedList(rawList);
        } catch (err) {
            logger.error('[VoucherUpload] 조회 실패:', err);
        } finally {
            setLoadingSaved(false);
        }
    }, [orgId]);

    useEffect(() => {
        if (orgId) fetchSaved(selectedMonth);
    }, [orgId, selectedMonth, fetchSaved]);

    // 전체 누적 통계 데이터 가져오기
    // 기관의 voucherPayments 전체(수천 건)를 스캔하므로 localCache 로 세션 내 재스캔을 막는다.
    // 업로드/삭제 시 refreshAllTimeStats 가 캐시를 무효화하고 재조회한다.
    useEffect(() => {
        if (!orgId) return;
        const fetchAllTimeStats = async () => {
            setAllTimeStats(prev => ({ ...prev, loading: true }));
            try {
                const stats = await localCache.getOrFetch(
                    `voucherAllTimeStats_${orgId}`,
                    async () => {
                        const s = await getDocs(query(collection(db, 'voucherPayments'), where('orgId', '==', orgId)));
                        const docs = s.docs.map(d => {
                            const parsed = voucherStatRowSchema.safeParse(d.data());
                            return parsed.success ? parsed.data : { approvedAt: undefined, beneficiaryName: '' };
                        });

                        if (docs.length === 0) {
                            return { startDate: '-', endDate: '-', totalCount: 0, uniqueBeneficiaries: 0 };
                        }

                        const dates = docs.map(d => d.approvedAt).filter((d): d is string => Boolean(d)).sort();
                        const uniqueNames = new Set(docs.map(d => d.beneficiaryName).filter(Boolean));

                        return {
                            startDate: dates.length > 0 ? dates[0] : '-',
                            endDate: dates.length > 0 ? dates[dates.length - 1] : '-',
                            totalCount: docs.length,
                            uniqueBeneficiaries: uniqueNames.size,
                        };
                    },
                    6 * 60 * 60 * 1000
                );
                setAllTimeStats({ ...stats, loading: false });
            } catch (err) {
                logger.error('[VoucherUpload] 전체 통계 조회 실패:', err);
        setAllTimeStats(prev => ({ ...prev, loading: false }));
            }
        };
        fetchAllTimeStats();
    }, [orgId, allTimeStatsVersion]); // 최초 1회 + 업로드/삭제(refreshAllTimeStats)시에만 재조회

    // 고유 대상자명 (자동완성용)
    const uniqueBeneficiaryNames = useMemo(() => {
        const names = Array.from(new Set(savedList.map(v => v.beneficiaryName)));
        return names.sort((a, b) => a.localeCompare(b));
    }, [savedList]);

    // 필터링된 목록
    const filteredList = useMemo(() => {
        if (!searchName.trim()) return savedList;
        return savedList.filter(v =>
            v.beneficiaryName.includes(searchName.trim())
        );
    }, [savedList, searchName]);

    // 선택 토글 — 개별 행
    const toggleSelect = useCallback((id: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    // 선택 토글 — 현재 검색 결과 전체(이용자명으로 걸러낸 뒤 한 번에 고르는 용도)
    const toggleSelectAllFiltered = useCallback(() => {
        setSelectedIds(prev => {
            const allSelected = filteredList.length > 0 && filteredList.every(v => prev.has(v.id));
            if (allSelected) return new Set();
            return new Set(filteredList.map(v => v.id));
        });
    }, [filteredList]);

    const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

    // 지정한 결제 건만 삭제 — 잘못 올라간 건만 지우고 다시 등록할 수 있게 한다.
    // 목록의 개별 삭제(1건)와 선택 삭제(N건)가 같은 경로를 쓴다.
    const executeDeleteIds = useCallback(async (ids: string[]) => {
        if (!orgId || ids.length === 0) return;
        setDeleting(true);
        try {
            const deleted = await deleteVoucherPaymentsByIds(ids);
            toast.success(`결제 내역 ${deleted}건을 삭제했습니다. 필요하면 수정된 내역을 다시 업로드해주세요.`);
            // 지운 건은 선택에서도 빼둔다 — 남은 선택은 그대로 유지한다.
            setSelectedIds(prev => {
                const next = new Set(prev);
                ids.forEach(id => next.delete(id));
                return next;
            });
            fetchSaved(selectedMonth);
            refreshAllTimeStats();
        } catch (err) {
            logger.error('[VoucherUpload] 선택 삭제 실패:', err);
            toast.error('삭제 중 오류가 발생했습니다.');
        } finally {
            setDeleting(false);
        }
    }, [orgId, fetchSaved, selectedMonth, refreshAllTimeStats]);

    const executeDeleteSelected = useCallback(
        () => executeDeleteIds(Array.from(selectedIds)),
        [executeDeleteIds, selectedIds]
    );

    // 해당 월 일괄 삭제
    const executeDeleteMonth = async () => {
        if (!orgId || savedList.length === 0) return;
        setDeleting(true);
        try {
            const BATCH_SIZE = 250;
            const totalChunks = Math.ceil(savedList.length / BATCH_SIZE);
            for (let i = 0; i < savedList.length; i += BATCH_SIZE) {
                const chunk = savedList.slice(i, i + BATCH_SIZE);
                const batch = writeBatch(db);
                chunk.forEach(row => {
                    const ref = doc(db, 'voucherPayments', row.id);
                    batch.delete(ref);
                });
                logger.info(`[Batch] Committing delete chunk ${Math.floor(i / BATCH_SIZE) + 1}/${totalChunks}...`);
                await batch.commit();
            }
            toast.success('삭제 완료되었습니다. 이제 수정된 방식으로 다시 업로드해주세요.');
            fetchSaved(selectedMonth);
            refreshAllTimeStats();
        } catch (err) {
            logger.error('[VoucherUpload] 전체 삭제 실패:', err);
        toast.error('삭제 중 오류가 발생했습니다.');
        } finally {
            setDeleting(false);
        }
    };

    return {
        orgId,
        userData,
        monthOptions,
        selectedMonth,
        setSelectedMonth,
        searchName,
        setSearchName,
        currentPage,
        setCurrentPage,
        savedList,
        filteredList,
        loadingSaved,
        allTimeStats,
        totalBeneficiariesCount,
        uniqueBeneficiaryNames,
        uploading,
        setUploading,
        deleting,
        selectedIds,
        toggleSelect,
        toggleSelectAllFiltered,
        clearSelection,
        executeDeleteIds,
        executeDeleteSelected,
        executeDeleteMonth,
        fetchSaved,
        refreshAllTimeStats
    };
}
