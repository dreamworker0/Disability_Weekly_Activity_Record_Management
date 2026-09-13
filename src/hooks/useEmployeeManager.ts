/**
 * useEmployeeManager — 직원 관리 상태 + CRUD 로직
 * EmployeeManager에서 추출된 커스텀 훅
 */
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';
import { useAuditView } from './useAuditView';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import useRetry from './useRetry';
import {
    getOrganizationMembers, getOrganization, regenerateInviteCode, updateUser,
    getPreRegistered, addPreRegistered, deletePreRegistered, addEmployeeStatusLog,
} from '../lib/firestore';
import type { PreRegistered } from '../lib/firestore/preRegistered';
import { getClassMatchings, saveClassMatchings } from '../lib/firestore/classMatchings';
import type { ClassMatching } from '../types/classMatching';
import { serverTimestamp } from 'firebase/firestore';
import type { User, UserRole } from '../types/user';
import type { Organization } from '../types/organization';
import { captureError } from '../lib/sentry';
import { logger } from '../lib/logger';
import { useDepartmentManager } from './employeeManager/useDepartmentManager';
import { callWithTokenRefresh } from '../lib/callable';
import { useSafeTimeout } from './useSafeTimeout';
import { buildInviteCodeRotationPrompt } from '../lib/inviteCodeRotation';

export type MemberStatus = 'active' | 'pending' | 'disabled' | 'on_leave' | 'resigned';
export interface UnifiedMember {
    id: string;
    name: string;
    email: string;
    role?: string;
    memberStatus: MemberStatus;
    original: User;
}

/**
 * 계정 차단/해제 콜러블 호출.
 * Auth 회수·복구(claims 초기화, refresh token 폐기, 계정 disable/enable)는 Admin SDK 만
 * 할 수 있다. 클라이언트가 users 문서의 status 만 바꾸는 것은 표시를 바꾸는 것일 뿐이다.
 */
async function callAccountFn(name: 'disableUser' | 'reactivateUser', uid: string) {
    await callWithTokenRefresh(name, { uid });
}

export default function useEmployeeManager() {
    // 언마운트 시 자동 취소되는 타이머 (useSafeTimeout 주석 참고)
    const setSafeTimeout = useSafeTimeout();

    const { userData } = useAuth();
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const { runWithRetry } = useRetry();
    const [employees, setEmployees] = useState<User[]>([]);
    const [disabledEmployees, setDisabledEmployees] = useState<User[]>([]);
    const [preRegisteredEmployees, setPreRegisteredEmployees] = useState<PreRegistered[]>([]);
    const [organization, setOrganization] = useState<Organization | null>(null);
    const [loading, setLoading] = useState(true);

    // 접속기록 — 직원 명단(이메일·연락처)도 개인정보다. 정보주체는 직원 자신이다.
    useAuditView({
        resource: 'users',
        screen: 'EmployeeManager',
        subjectIds: employees.map(e => e.id),
        queryCond: '기관 직원 전체',
        enabled: !loading && employees.length > 0,
    });

    const [showAddForm, setShowAddForm] = useState(false);
    const [newEmployee, setNewEmployee] = useState({ name: '', email: '' });
    const [copiedType, setCopiedType] = useState<'none' | 'link' | 'code'>('none');
    const [regenerating, setRegenerating] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editForm, setEditForm] = useState<{ name: string; email: string; position: string; department: string; providerId: string; role?: UserRole; status?: MemberStatus; leaveReason?: string }>({ name: '', email: '', position: '', department: '', providerId: '', status: 'active', leaveReason: '' });
    const [searchQuery, setSearchQuery] = useState('');

    // 퇴사 처리 직후 담당 반 재배정(인수인계) 모달
    const [handoverStaff, setHandoverStaff] = useState<{ id: string; name: string } | null>(null);
    const [handoverMatchings, setHandoverMatchings] = useState<ClassMatching[]>([]);
    const [handoverSaving, setHandoverSaving] = useState(false);

    const orgId = userData?.organizationId;

    const fetchData = useCallback(async () => {
        if (!orgId) return;
        setLoading(true);
        try {
            const [members, org, preRegistered] = await Promise.all([
                getOrganizationMembers(orgId),
                getOrganization(orgId),
                getPreRegistered(orgId),
            ]);
            const nonSuperAdmins = members.filter((m) => m.role !== 'superAdmin');
            const activeMembers = nonSuperAdmins.filter((m) => m.status !== 'disabled' && m.status !== 'resigned');
            const disabledMembers = nonSuperAdmins.filter((m) => m.status === 'disabled' || m.status === 'resigned');
            setEmployees(
                activeMembers.sort((a, b) => {
                    if (a.role === 'admin' && b.role !== 'admin') return -1;
                    if (a.role !== 'admin' && b.role === 'admin') return 1;
                    return (a.name || '').localeCompare(b.name || '');
                }) as User[]
            );
            setDisabledEmployees(
                disabledMembers.sort((a, b) => (a.name || '').localeCompare(b.name || '')) as User[]
            );
            setPreRegisteredEmployees(preRegistered);
            setOrganization(org as Organization | null);
        } catch (err) {
            logger.error('데이터 로드 실패:', err);
            showToast('직원 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.', 'error');
            captureError(err, { context: 'useEmployeeManager.fetchData', orgId });
        } finally {
            setLoading(false);
        }
        // showToast 는 zustand 스토어 액션으로 참조가 고정돼 있어 재조회를 유발하지 않는다
    }, [orgId, showToast]);

    /* eslint-disable react-hooks/exhaustive-deps */
    useEffect(() => { fetchData(); }, [orgId]);
    /* eslint-enable react-hooks/exhaustive-deps */

    const handleAddEmployee = useCallback(async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!newEmployee.name.trim()) return;
        await runWithRetry('add-emp', async () => {
            await addPreRegistered(orgId!, newEmployee);
            setNewEmployee({ name: '', email: '' });
            setShowAddForm(false);
            await fetchData();
        }, { errorMessage: '직원 추가에 실패했습니다.' });
    }, [newEmployee, orgId, runWithRetry, fetchData]);

    const handleCopyInviteCode = useCallback(async (type: 'link' | 'code' = 'link') => {
        if (!organization?.inviteCode) return;
        const textToCopy = type === 'link' 
            ? `https://disability-record-app.web.app?code=${organization.inviteCode}`
            : organization.inviteCode;
            
        try {
            await navigator.clipboard.writeText(textToCopy);
            setCopiedType(type);
            setSafeTimeout(() => setCopiedType('none'), 2000);
        } catch {
            const textArea = document.createElement('textarea');
            textArea.value = textToCopy;
            document.body.appendChild(textArea);
            textArea.select();
            document.execCommand('copy');
            document.body.removeChild(textArea);
            setCopiedType(type);
            setSafeTimeout(() => setCopiedType('none'), 2000);
        }
    }, [organization, setSafeTimeout]);

    const handleRegenerateCode = useCallback(async () => {
        if (!await confirm({ message: '초대 코드를 재발급하시겠습니까?\n기존 코드는 더 이상 사용할 수 없습니다.', confirmColor: 'warning' })) return;
        setRegenerating(true);
        await runWithRetry('regen-code', async () => {
            const { inviteCode, issuedAt } = await regenerateInviteCode(orgId!);
            setOrganization(prev => prev ? ({ ...prev, inviteCode, inviteCodeIssuedAt: issuedAt }) : null);
        }, { errorMessage: '코드 재발급에 실패했습니다.' });
        setRegenerating(false);
    }, [confirm, runWithRetry, orgId]);

    /**
     * 직원 접근을 차단한 **직후** 초대코드 재발급을 권한다.
     *
     * 차단은 그 사람의 계정만 잠근다. 그가 아는 초대코드는 만료가 없어 그대로 유효하고,
     * 새 계정으로 다시 가입하면 이용자 민감정보를 읽는다. 근거와 문구는
     * `lib/inviteCodeRotation.ts`.
     *
     * **차단 경로가 두 곳(편집 폼·목록 버튼)이라 반드시 양쪽에서 부른다.** 한쪽만 걸면
     * 다른 쪽으로 내보낸 직원에게는 아무 안내도 가지 않는다.
     * 고정 테스트: `src/__tests__/hooks/useEmployeeManager.inviteCodeRotation.test.tsx`.
     */
    const promptInviteCodeRotation = useCallback(async (memberLabel: string) => {
        if (!orgId) return;
        if (!await confirm(buildInviteCodeRotationPrompt(memberLabel))) return;

        await runWithRetry('regen-code-on-block', async () => {
            const { inviteCode, issuedAt } = await regenerateInviteCode(orgId);
            setOrganization(prev => prev ? ({ ...prev, inviteCode, inviteCodeIssuedAt: issuedAt }) : null);
            showToast('초대 코드를 재발급했습니다. 남은 직원에게 새 코드를 알려 주세요.', 'success');
        }, { errorMessage: '코드 재발급에 실패했습니다.' });
    }, [confirm, runWithRetry, orgId, showToast]);

    const handleEditEmployee = useCallback((emp: User) => {
        setEditingId(emp.id);
        setEditForm({ 
            name: emp.name || '', 
            email: emp.email || '',
            position: emp.position || '',
            department: emp.department || '',
            providerId: emp.providerId || '',
            role: emp.role,
            status: (emp.status as MemberStatus) || 'active',
            leaveReason: emp.leaveReason || ''
        });
    }, [setEditingId, setEditForm]);

    const handleSaveEdit = useCallback(async (empId: string) => {
        const emp = employees.find(e => e.id === empId) || disabledEmployees.find(e => e.id === empId);
        if (!emp) return;

        if (editForm.role && editForm.role !== emp.role) {
            if (emp.id === userData?.uid) {
                showToast('자신의 역할은 변경할 수 없습니다.', 'warning');
                return;
            }
            if (editForm.role === 'employee' && emp.role === 'admin') {
                const adminCount = employees.filter(e => e.role === 'admin').length;
                if (adminCount <= 1) {
                    showToast('관리자는 최소 1명이 있어야 합니다.', 'warning');
                    return;
                }
            }
        }

        const isNewlyResigned = editForm.status === 'resigned' && emp.status !== 'resigned';

        // 재직 상태 전환의 본체는 Auth 회수/복구(claims·refresh token·계정 disable)다.
        // 서버 호출 실패를 예전처럼 조용히 삼키면 화면과 실제 권한이 어긋난 채 남는다.
        //
        // 두 방향의 처리가 다르다 — 실패했을 때 '상태를 그래도 기록하는 것'의 안전성이 반대다.
        const blocked = (s?: MemberStatus) => s === 'resigned' || s === 'disabled';
        // 이미 차단된 직원을 다시 저장하는 경우까지 묻지 않는다 — 새로 차단된 전환만.
        const isNewlyBlocked = blocked(editForm.status) && !blocked(emp.status as MemberStatus);
        let revokeIncomplete = false;
        // runWithRetry 는 실패를 잡아 undefined 를 돌려줄 뿐 다시 던지지 않는다. 저장이
        // 실패했는데도 아래로 흘러가면, 차단되지 않은 직원을 두고 초대코드만 무효화하는
        // 최악의 조합이 된다(그 사람은 계속 들어오고, 남은 직원의 온보딩만 끊긴다).
        // 목록의 비활성화 버튼 경로와 같은 방식으로 성공 여부를 안에서 표시한다.
        let savedOk = false;

        if (blocked(editForm.status) && emp.status !== editForm.status) {
            // 차단 방향: 실패해도 상태는 기록한다. 콜러블은 **빠른 경로**일 뿐이고, 회수의 정본은
            // users.status 다 — 상태 쓰기가 setCustomClaims 트리거를 깨워 claims 초기화·refresh
            // token 폐기·계정 disable 을 서버가 마저 수행한다. 그마저 실패해도 매일 03:20 의
            // reconcileRevokedAccess 가 대조해 메운다. 그래서 관리자가 다시 처리할 필요는 없다.
            try {
                await callAccountFn('disableUser', empId);
            } catch (err) {
                revokeIncomplete = true;
                logger.error("Auth 비활성화 실패 — 서버 경로로 이어서 처리됨:", err);
                captureError(err, { context: 'useEmployeeManager:disableUser', empId });
            }
        } else if (editForm.status === 'active' && blocked(emp.status as MemberStatus)) {
            // 목록의 '재활성화' 버튼과 같은 서버 경로를 탄다. 편집 폼에서 '재직 중'으로 되돌리는
            // 것만으로는 Auth 계정 disable 이 풀리지 않아 화면만 재직 중이 된다.
            try {
                await callAccountFn('reactivateUser', empId);
            } catch (err) {
                logger.error("Auth 복구 실패:", err);
                captureError(err, { context: 'useEmployeeManager:reactivateUser', empId });
                showToast('계정 차단 해제에 실패해 재직 상태를 변경하지 않았습니다. 잠시 후 다시 시도해 주세요.', 'error');
                return;
            }
        }

        await runWithRetry(`save-edit-${empId}`, async () => {
            const updates: Record<string, unknown> = {
                name: editForm.name.trim(),
                position: editForm.position.trim(),
                department: editForm.department.trim(),
                providerId: editForm.providerId.trim(),
                status: editForm.status || 'active',
                ...(editForm.role ? { role: editForm.role } : {})
            };

            if (editForm.status === 'on_leave') {
                updates.leaveReason = editForm.leaveReason?.trim() || '';
                updates.onLeaveAt = serverTimestamp();
            } else if (editForm.status === 'resigned') {
                updates.resignedAt = serverTimestamp();
            } else if (editForm.status === 'active') {
                updates.onLeaveAt = null;
                updates.resignedAt = null;
            }

            await updateUser(empId, updates);

            // 상태 변경 시 감사 로그 기록
            if (emp.status !== editForm.status) {
                await addEmployeeStatusLog(orgId!, {
                    employeeId: emp.id,
                    employeeName: editForm.name.trim() || emp.name || '',
                    employeeEmail: emp.email || '',
                    previousStatus: emp.status || 'active',
                    newStatus: editForm.status || 'active',
                    changedByUid: userData?.uid || '',
                    changedByName: userData?.name || '',
                    changedByEmail: userData?.email || '',
                    reason: editForm.status === 'on_leave' ? editForm.leaveReason?.trim() || '' : '',
                });
            }

            setEditingId(null);
            await fetchData();
            // 빠른 경로가 실패했으면 잠금이 몇 초 늦어질 수 있다는 것만 알린다.
            // 재처리를 요구하지 않는다 — 서버(트리거·일일 대조)가 회수를 마무리한다.
            if (revokeIncomplete) {
                showToast(
                    '재직 상태를 저장했습니다. 계정 잠금은 서버에서 이어서 처리됩니다.',
                    'info',
                );
            } else {
                showToast('직원 정보가 수정되었습니다.', 'success');
            }
            savedOk = true;
        }, { errorMessage: '수정에 실패했습니다.' });

        // 차단으로 전환됐다면 초대코드 재발급을 권한다 — 계정만 잠갔을 뿐 코드는 살아 있다.
        // 재배정 모달보다 먼저 묻는다: 모달 위에 확인창을 겹치면 무엇에 답하는지 알기 어렵다.
        if (isNewlyBlocked && savedOk) {
            await promptInviteCodeRotation(emp.name || emp.email || '');
        }

        // 퇴사로 전환된 직원이 담당하던 이번 달 반이 있으면 재배정 모달을 띄운다.
        if (isNewlyResigned && orgId) {
            try {
                const now = new Date();
                const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
                const matchings = await getClassMatchings(orgId, yearMonth);
                const mine = matchings.filter(m => !!m.group && ((m.staffIds?.includes(empId)) || m.staffId === empId));
                if (mine.length > 0) {
                    setHandoverStaff({ id: empId, name: emp.name || emp.email || '' });
                    setHandoverMatchings(mine);
                }
            } catch (err) {
                logger.error('퇴사자 담당 반 조회 실패:', err);
            }
        }
    }, [employees, disabledEmployees, editForm, userData, showToast, runWithRetry, orgId, fetchData, promptInviteCodeRotation]);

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

    const handleDeleteEmployee = useCallback(async (emp: User) => {
        // 자기 자신 삭제 금지
        if (emp.id === userData?.uid) {
            showToast('자기 자신은 비활성화할 수 없습니다.', 'warning');
            return;
        }
        if (!await confirm({ message: `${emp.name || emp.email} 직원을 비활성화하시겠습니까?\n\n비활성 직원은 앱 이용이 차단됩니다.`, confirmColor: 'danger' })) return;
        
        // 실제로 차단이 끝났을 때만 재발급을 권한다. runWithRetry 는 실패를 삼키므로
        // 성공 여부를 안에서 표시한다 — 실패했는데 코드를 갈면 아직 접근 가능한 사람은
        // 그대로 두고 남은 직원의 온보딩만 끊는 꼴이 된다.
        let blockedNow = false;

        await runWithRetry(`disable-emp-${emp.id}`, async () => {
            await callWithTokenRefresh('disableUser', { uid: emp.id });

            // 감사 로그 기록
            await addEmployeeStatusLog(orgId!, {
                employeeId: emp.id,
                employeeName: emp.name || '',
                employeeEmail: emp.email || '',
                previousStatus: emp.status || 'active',
                newStatus: 'disabled',
                changedByUid: userData?.uid || '',
                changedByName: userData?.name || '',
                changedByEmail: userData?.email || '',
                reason: '직원 비활성화 처리',
            });

            showToast('직원이 비활성화되었습니다.', 'success');
            blockedNow = true;
            await fetchData();
        }, {
            errorMessage: '비활성화에 실패했습니다.',
            onError: (err: unknown) => {
                const message = err instanceof Error ? err.message : null;
                if (message && !message.toLowerCase().includes('network')) {
                    showToast(message, 'error');
                    return true;
                }
            }
        });

        // 편집 폼 경로와 **같은 안내**를 여기서도 한다. 차단 경로가 둘인데 한쪽만 걸면
        // 이 버튼으로 내보낸 직원에게는 아무 안내도 가지 않는다.
        if (blockedNow) {
            await promptInviteCodeRotation(emp.name || emp.email || '');
        }
    }, [userData, showToast, confirm, runWithRetry, orgId, fetchData, promptInviteCodeRotation]);

    const handleRestoreEmployee = useCallback(async (emp: User) => {
        if (!await confirm({ message: `${emp.name || emp.email} 직원을 다시 활성화하시겠습니까?` })) return;
        await runWithRetry(`restore-emp-${emp.id}`, async () => {
            // Auth 차단 해제 + Claims 복원 + DB status:active 복구 (disableUser 의 역동작 — admin 호출 가능)
            // status/생명주기 필드 초기화까지 서버(reactivateUser)에서 원자적으로 처리하므로
            // 클라이언트에서 별도 updateUser 하지 않는다(불일치 방지).
            try {
                await callAccountFn('reactivateUser', emp.id);
            } catch (err) {
                logger.error("Auth 복구 실패:", err);
                throw new Error("사용자 인증 복구에 실패했습니다.", { cause: err });
            }

            // 감사 로그 기록
            await addEmployeeStatusLog(orgId!, {
                employeeId: emp.id,
                employeeName: emp.name || '',
                employeeEmail: emp.email || '',
                previousStatus: emp.status || 'disabled',
                newStatus: 'active',
                changedByUid: userData?.uid || '',
                changedByName: userData?.name || '',
                changedByEmail: userData?.email || '',
                reason: '직원 재활성화 처리',
            });

            showToast('직원이 활성화되었습니다.', 'success');
            await fetchData();
        }, { errorMessage: '활성화에 실패했습니다.' });
    }, [confirm, runWithRetry, orgId, fetchData, userData, showToast]);

    const handleChangeRole = useCallback(async (emp: User, newRole: UserRole) => {
        // 자기 자신 역할 변경 금지
        if (emp.id === userData?.uid) {
            showToast('자신의 역할은 변경할 수 없습니다.', 'warning');
            await fetchData(); // select 원래 값으로 복원
            return;
        }
        // 마지막 admin 강등 금지
        if (newRole === 'employee' && emp.role === 'admin') {
            const adminCount = employees.filter(e => e.role === 'admin').length;
            if (adminCount <= 1) {
                showToast('관리자는 최소 1명이 있어야 합니다.', 'warning');
                await fetchData(); // select 원래 값으로 복원
                return;
            }
        }
        await runWithRetry(`change-role-${emp.id}`, async () => {
            await updateUser(emp.id, { role: newRole });
            await fetchData();
        }, { errorMessage: '역할 변경에 실패했습니다.' });
    }, [userData, showToast, employees, runWithRetry, fetchData]);

    const handleDeletePreRegistered = useCallback(async (preRegId: string) => {
        if (!orgId) return;
        if (!await confirm({ message: '사전 등록을 취소하시겠습니까?', confirmColor: 'warning' })) return;
        await runWithRetry(`del-prereg-${preRegId}`, async () => {
            await deletePreRegistered(orgId, preRegId);
            showToast('사전 등록이 취소되었습니다.', 'success');
            await fetchData();
        }, { errorMessage: '삭제에 실패했습니다.' });
    }, [orgId, confirm, runWithRetry, showToast, fetchData]);

    const filteredEmployees = employees.filter(emp => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return emp.name?.toLowerCase().includes(q) || emp.email?.toLowerCase().includes(q);
    });

    const admins = employees.filter(e => e.role === 'admin');
    const regularEmployees = employees.filter(e => e.role === 'employee');

    // ── 통합 목록: 활성 + 가입대기 + 비활성 ──
    const unifiedList: UnifiedMember[] = [
        // 1) 활성 및 휴직 직원
        ...employees.map(emp => ({
            id: emp.id,
            name: emp.name || '',
            email: emp.email || '',
            role: emp.role,
            memberStatus: (emp.status as MemberStatus) || 'active',
            original: emp,
        })),
        // 2) 가입 대기
        ...preRegisteredEmployees.map(pre => ({
            id: pre.id,
            name: pre.name || '',
            email: pre.email || '',
            role: undefined,
            memberStatus: 'pending' as MemberStatus,
            original: pre as User,
        })),
        // 3) 비활성/퇴사 직원
        ...disabledEmployees.map(emp => ({
            id: emp.id,
            name: emp.name || '',
            email: emp.email || '',
            role: emp.role,
            memberStatus: (emp.status as MemberStatus) || 'disabled',
            original: emp,
        })),
    ];

    // 통합 검색
    const filteredUnifiedList = unifiedList.filter(m => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
    });

    // 상태별 통계
    const stats = {
        total: employees.length + preRegisteredEmployees.length + disabledEmployees.length,
        active: employees.length,
        pending: preRegisteredEmployees.length,
        disabled: disabledEmployees.length,
        admins: admins.length,
        regularEmployees: regularEmployees.length,
    };

    // 부서(organization.departments) CRUD 는 서브훅으로 분리 — 직원 생명주기와 무관한 관심사.
    const { handleAddDepartment, handleDeleteDepartment, handleEditDepartment } = useDepartmentManager({
        orgId, organization, setOrganization, employees, disabledEmployees,
        runWithRetry, showToast, confirm, fetchData,
    });

    // 재배정 후보 = 재직 직원(퇴사자 본인 제외). 이름 해석용 전체 = 활성+비활성 멤버.
    const handoverCandidates = employees.filter(
        e => e.id !== handoverStaff?.id && (e.status ?? 'active') === 'active'
    );
    const handoverAllStaffs = [...employees, ...disabledEmployees];

    return {
        employees, disabledEmployees, preRegisteredEmployees, organization, loading,
        showAddForm, setShowAddForm,
        newEmployee, setNewEmployee,
        copiedType, regenerating,
        editingId, setEditingId, editForm, setEditForm,
        searchQuery, setSearchQuery,
        filteredEmployees, admins, regularEmployees,
        unifiedList, filteredUnifiedList, stats,
        handleAddEmployee, handleCopyInviteCode, handleRegenerateCode,
        handleEditEmployee, handleSaveEdit, handleDeleteEmployee, handleChangeRole,
        handleDeletePreRegistered, handleRestoreEmployee,
        handleAddDepartment, handleDeleteDepartment, handleEditDepartment,
        // 퇴사 시 담당 반 재배정
        handoverStaff, handoverMatchings, handoverSaving,
        handoverCandidates, handoverAllStaffs,
        closeHandover, handleHandoverSave,
    };
}
