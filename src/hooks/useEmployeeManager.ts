/**
 * useEmployeeManager — 직원 관리 상태 + CRUD 로직
 * EmployeeManager에서 추출된 커스텀 훅
 */
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import useRetry from './useRetry';
import {
    getOrganizationMembers, getOrganization, regenerateInviteCode, updateUser, updateOrganization,
    getPreRegistered, addPreRegistered, deletePreRegistered, addEmployeeStatusLog,
} from '../lib/firestore';
import type { PreRegistered } from '../lib/firestore/preRegistered';
import { getClassMatchings, saveClassMatchings } from '../lib/firestore/classMatchings';
import type { ClassMatching } from '../types/classMatching';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { User, UserRole } from '../types/user';
import type { Organization } from '../types/organization';
import { captureError } from '../lib/sentry';
import { toast } from 'react-hot-toast';
import { logger } from '../lib/logger';

export type MemberStatus = 'active' | 'pending' | 'disabled' | 'on_leave' | 'resigned';
export interface UnifiedMember {
    id: string;
    name: string;
    email: string;
    role?: string;
    memberStatus: MemberStatus;
    original: User;
}

export default function useEmployeeManager() {
    const { userData } = useAuth();
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const { runWithRetry } = useRetry();
    const [employees, setEmployees] = useState<User[]>([]);
    const [disabledEmployees, setDisabledEmployees] = useState<User[]>([]);
    const [preRegisteredEmployees, setPreRegisteredEmployees] = useState<PreRegistered[]>([]);
    const [organization, setOrganization] = useState<Organization | null>(null);
    const [loading, setLoading] = useState(true);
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
            toast.error('직원 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
            captureError(err, { context: 'useEmployeeManager.fetchData', orgId });
        } finally {
            setLoading(false);
        }
    }, [orgId]);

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
            setTimeout(() => setCopiedType('none'), 2000);
        } catch {
            const textArea = document.createElement('textarea');
            textArea.value = textToCopy;
            document.body.appendChild(textArea);
            textArea.select();
            document.execCommand('copy');
            document.body.removeChild(textArea);
            setCopiedType(type);
            setTimeout(() => setCopiedType('none'), 2000);
        }
    }, [organization]);

    const handleRegenerateCode = useCallback(async () => {
        if (!await confirm({ message: '초대 코드를 재발급하시겠습니까?\n기존 코드는 더 이상 사용할 수 없습니다.', confirmColor: 'warning' })) return;
        setRegenerating(true);
        await runWithRetry('regen-code', async () => {
            const newCode = await regenerateInviteCode(orgId!);
            setOrganization(prev => prev ? ({ ...prev, inviteCode: newCode }) : null);
        }, { errorMessage: '코드 재발급에 실패했습니다.' });
        setRegenerating(false);
    }, [confirm, runWithRetry, orgId]);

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

            // 퇴사 또는 비활성 시 Auth 차단 연동
            if ((editForm.status === 'resigned' || editForm.status === 'disabled') && emp.status !== editForm.status) {
                try {
                    const { getFunctions, httpsCallable } = await import('firebase/functions');
                    const functions = getFunctions(undefined, 'asia-northeast3');
                    const callable = httpsCallable(functions, 'disableUser');
                    await callable({ uid: empId });
                } catch (err) {
                    logger.error("Auth 비활성화 실패:", err);
                }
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
            showToast('직원 정보가 수정되었습니다.', 'success');
        }, { errorMessage: '수정에 실패했습니다.' });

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
    }, [employees, disabledEmployees, editForm, userData, showToast, runWithRetry, orgId, fetchData]);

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
        
        await runWithRetry(`disable-emp-${emp.id}`, async () => {
            const { getFunctions, httpsCallable } = await import('firebase/functions');
            const functions = getFunctions(undefined, 'asia-northeast3');
            const callable = httpsCallable(functions, 'disableUser');
            await callable({ uid: emp.id });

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
    }, [userData, showToast, confirm, runWithRetry, orgId, fetchData]);

    const handleRestoreEmployee = useCallback(async (emp: User) => {
        if (!await confirm({ message: `${emp.name || emp.email} 직원을 다시 활성화하시겠습니까?` })) return;
        await runWithRetry(`restore-emp-${emp.id}`, async () => {
            // Auth 차단 해제 연동
            try {
                const { getFunctions, httpsCallable } = await import('firebase/functions');
                const functions = getFunctions(undefined, 'asia-northeast3');
                const callable = httpsCallable(functions, 'restoreUser');
                await callable({ uid: emp.id });
            } catch (err) {
                logger.error("Auth 복구 실패:", err);
                throw new Error("사용자 인증 복구에 실패했습니다.", { cause: err });
            }

            // DB 상태 초기화
            await updateUser(emp.id, {
                status: 'active',
                disabledAt: null,
                resignedAt: null,
                onLeaveAt: null,
                leaveReason: ''
            });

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

    const handleAddDepartment = async (newDept: string) => {
        if (!orgId || !organization) return;
        const deptName = newDept.trim();
        if (!deptName) return;

        if (organization.departments?.includes(deptName)) {
            showToast('이미 존재하는 부서입니다.', 'warning');
            return;
        }

        const nextDepartments = [...(organization.departments || []), deptName];
        await runWithRetry('add-dept', async () => {
            await updateOrganization(orgId, { departments: nextDepartments });
            setOrganization({ ...organization, departments: nextDepartments });
            showToast('부서가 추가되었습니다.', 'success');
        }, { errorMessage: '부서 추가에 실패했습니다.' });
    };

    const handleDeleteDepartment = async (deptName: string) => {
        if (!orgId || !organization) return;
        const name = deptName.trim();
        if (!name) return;

        const hasMember = [...employees, ...disabledEmployees].some(emp => emp.department === name);
        if (hasMember) {
            showToast(`'${name}' 부서에 소속된 직원이 있어 삭제할 수 없습니다.`, 'error');
            return;
        }

        if (!await confirm({ message: `'${name}' 부서를 삭제하시겠습니까?`, confirmColor: 'danger' })) return;

        const nextDepartments = (organization.departments || []).filter(d => d !== name);
        await runWithRetry('del-dept', async () => {
            await updateOrganization(orgId, { departments: nextDepartments });
            setOrganization({ ...organization, departments: nextDepartments });
            showToast('부서가 삭제되었습니다.', 'success');
        }, { errorMessage: '부서 삭제에 실패했습니다.' });
    };

    const handleEditDepartment = async (oldName: string, newName: string) => {
        if (!orgId || !organization) return;
        const trimmedOld = oldName.trim();
        const trimmedNew = newName.trim();
        if (!trimmedOld || !trimmedNew || trimmedOld === trimmedNew) return;

        if (organization.departments?.includes(trimmedNew)) {
            showToast('이미 존재하는 부서입니다.', 'warning');
            return;
        }

        const nextDepartments = (organization.departments || []).map(d => d === trimmedOld ? trimmedNew : d);
        await runWithRetry('edit-dept', async () => {
            const batch = writeBatch(db);
            
            // 1. 소속된 직원들의 부서명도 함께 업데이트
            const usersToUpdate = [...employees, ...disabledEmployees].filter(emp => emp.department === trimmedOld);
            usersToUpdate.forEach(user => {
                const userRef = doc(db, 'users', user.id);
                batch.update(userRef, { department: trimmedNew });
            });
            
            await batch.commit();

            // 2. 기관 정보 업데이트
            await updateOrganization(orgId, { departments: nextDepartments });
            setOrganization({ ...organization, departments: nextDepartments });
            showToast('부서명이 수정되었습니다.', 'success');
            await fetchData();
        }, { errorMessage: '부서명 수정에 실패했습니다.' });
    };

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
