/**
 * useEmployeeHandover — 퇴사 처리 직후 담당 반 재배정(인수인계) 모달의 상태와 저장.
 * useEmployeeManager 에서 추출한 서브훅. 이번 달 classMatchings 만 다룬다.
 */
import { useState, useCallback } from 'react';
import { getClassMatchings, saveClassMatchings } from '../../lib/firestore/classMatchings';
import type { ClassMatching } from '../../types/classMatching';
import type { User } from '../../types/user';
import { logger } from '../../lib/logger';
import type { RunWithRetry, ShowToast } from './types';

interface EmployeeHandoverDeps {
    orgId?: string | null;
    employees: User[];
    disabledEmployees: User[];
    runWithRetry: RunWithRetry;
    showToast: ShowToast;
}

export function useEmployeeHandover({
    orgId,
    employees,
    disabledEmployees,
    runWithRetry,
    showToast,
}: EmployeeHandoverDeps) {
    const [handoverStaff, setHandoverStaff] = useState<{ id: string; name: string } | null>(null);
    const [handoverMatchings, setHandoverMatchings] = useState<ClassMatching[]>([]);
    const [handoverSaving, setHandoverSaving] = useState(false);

    /** 퇴사로 전환된 직원이 담당하던 이번 달 반이 있으면 재배정 모달을 띄운다. */
    const openHandoverIfAssigned = useCallback(async (empId: string, staffName: string) => {
        if (!orgId) return;
        try {
            const now = new Date();
            const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const matchings = await getClassMatchings(orgId, yearMonth);
            const mine = matchings.filter(m => !!m.group && ((m.staffIds?.includes(empId)) || m.staffId === empId));
            if (mine.length > 0) {
                setHandoverStaff({ id: empId, name: staffName });
                setHandoverMatchings(mine);
            }
        } catch (err) {
            logger.error('퇴사자 담당 반 조회 실패:', err);
        }
    }, [orgId]);

    // 재배정 모달 닫기
    const closeHandover = useCallback(() => {
        setHandoverStaff(null);
        setHandoverMatchings([]);
    }, []);

    // 반별 후임 담당자 일괄 저장 (이번 달 매칭만)
    const handleHandoverSave = useCallback(async (selectionByGroup: Record<string, string[]>) => {
        if (!orgId || !handoverStaff) return;
        setHandoverSaving(true);
        try {
            await runWithRetry('handover-reassign', async () => {
                const updated = handoverMatchings
                    .filter(m => m.group && selectionByGroup[m.group] !== undefined)
                    .map(m => {
                        const ids = selectionByGroup[m.group];
                        return { ...m, staffIds: ids, staffId: ids[0] || '' };
                    });
                if (updated.length > 0) {
                    await saveClassMatchings(orgId, updated);
                }
                showToast('담당 반이 재배정되었습니다.', 'success');
                setHandoverStaff(null);
                setHandoverMatchings([]);
            }, { errorMessage: '재배정에 실패했습니다.' });
        } finally {
            // 예외(네트워크 등)가 나도 모달이 영구 '저장 중' 상태로 잠기지 않게 항상 해제
            setHandoverSaving(false);
        }
    }, [orgId, handoverStaff, handoverMatchings, runWithRetry, showToast]);

    // 재배정 후보 = 재직 직원(퇴사자 본인 제외). 이름 해석용 전체 = 활성+비활성 멤버.
    const handoverCandidates = employees.filter(
        e => e.id !== handoverStaff?.id && (e.status ?? 'active') === 'active'
    );
    const handoverAllStaffs = [...employees, ...disabledEmployees];

    return {
        handoverStaff, handoverMatchings, handoverSaving,
        handoverCandidates, handoverAllStaffs,
        openHandoverIfAssigned, closeHandover, handleHandoverSave,
    };
}
