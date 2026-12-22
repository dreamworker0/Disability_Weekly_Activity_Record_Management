/** 이력 없는 당사자를 고칠 때, 모든 저장 경로가 변경 전 값을 등록월 이력으로 남기는지 고정한다. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ updateBeneficiary: vi.fn(), getBeneficiaries: vi.fn() }));
const authValue = { userData: { organizationId: 'org-1' } };

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => authValue }));
vi.mock('../../hooks/useAuditView', () => ({ useAuditView: vi.fn() }));
vi.mock('../../lib/firestore/beneficiaries', () => ({
  getBeneficiaries: h.getBeneficiaries,
  updateBeneficiary: h.updateBeneficiary,
  addBeneficiary: vi.fn(),
  deleteBeneficiary: vi.fn(),
  deleteBeneficiaryHistoryEntry: vi.fn(),
}));
vi.mock('../../lib/firestore/beneficiaryDeletionGuard', () => ({
  BeneficiaryHasReferencesError: class extends Error {},
  BeneficiaryDeletionCheckFailedError: class extends Error {},
}));
vi.mock('../../lib/firestore', () => ({ getOrganization: vi.fn().mockResolvedValue(null) }));
vi.mock('../../lib/firestore/cityHoursSettings', () => ({ getCityHoursSettings: vi.fn().mockResolvedValue([]) }));
vi.mock('../../lib/firestore/cityGroupTypeSettings', () => ({ getCityGroupTypeSettings: vi.fn().mockResolvedValue([]) }));
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useBeneficiaryManager } from '../../hooks/useBeneficiaryManager';
import type { Beneficiary } from '../../types/beneficiary';

const ben: Beneficiary = {
  id: 'b1', orgId: 'org-1', name: '홍길동', birthDate: '1990-01-01', gender: '남',
  allottedHours: 132, cityHours: null, disabilityType: '지적', isActive: true,
  registrationDate: '2024-03-02', createdAt: '2024-03-02T00:00:00Z', updatedAt: '', history: [],
};
const submit = { preventDefault: vi.fn(), stopPropagation: vi.fn() };

async function setup() {
  const view = renderHook(() => useBeneficiaryManager());
  await waitFor(() => expect(view.result.current.beneficiaries).toHaveLength(1));
  return view.result;
}

function expectBaselineKept() {
  expect(h.updateBeneficiary).toHaveBeenCalledTimes(1);
  const [id, data] = h.updateBeneficiary.mock.calls[0];
  expect(id).toBe('b1');
  expect(data.history).toHaveLength(2);
  expect(data.history[0]).toMatchObject({ appliedYearMonth: '2024-03', allottedHours: 132, isActive: true });
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.getBeneficiaries.mockResolvedValue([ben]);
  h.updateBeneficiary.mockResolvedValue(undefined);
});

describe('이력 없는 당사자 저장', () => {
  it('추가 정보에서 배정시간을 바꿔도 변경 전 값을 남긴다', async () => {
    const result = await setup();
    act(() => result.current.handleEditAdditional(ben));
    act(() => result.current.setAdditionalFormData({ ...result.current.additionalFormData, allottedHours: 176 }));
    await act(() => result.current.handleSaveAdditional(submit as unknown as React.FormEvent));
    expect(expectBaselineKept().history[1]).toMatchObject({ allottedHours: 176 });
  });

  it('전체 수정 폼에서 배정시간을 바꿔도 변경 전 값을 남긴다', async () => {
    const result = await setup();
    act(() => result.current.handleEditBeneficiary(ben));
    act(() => result.current.setFormData({ ...result.current.formData, allottedHours: 176 }));
    await act(() => result.current.handleSave(submit as unknown as React.FormEvent));
    expect(expectBaselineKept().history[1]).toMatchObject({ allottedHours: 176 });
  });

  it('종결 처리해도 이용하던 달의 상태를 남긴다', async () => {
    const result = await setup();
    await act(() => result.current.handleToggleActive(ben, submit as unknown as React.MouseEvent));
    expect(expectBaselineKept().history[1]).toMatchObject({ isActive: false });
  });
});
