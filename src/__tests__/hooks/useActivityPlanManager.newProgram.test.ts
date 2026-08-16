import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

/**
 * 활동계획 화면의 '새로운 프로그램 분류 지정' 후속 처리.
 *
 * 프로그램 목록은 마운트 시 한 번만 읽는 static 데이터라, 모달이 분류표에 프로그램을
 * 추가한 뒤 다시 읽지 않으면 방금 등록한 프로그램이 계속 '신규'로 잡힌다.
 * (오전송영을 등록한 뒤 점심을 입력하니 오전송영을 또 등록하라는 모달이 뜨던 문제)
 */

const mockFetchMonthlyOrgData = vi.fn();
const mockGetPrograms = vi.fn();

vi.mock('../../lib/firestore/monthlyOrgData', () => ({
  fetchMonthlyOrgData: (...args: any[]) => mockFetchMonthlyOrgData(...args),
  peekMonthlyOrgData: () => null,
  invalidateMonthlyOrgDataSnapshot: vi.fn(),
}));
vi.mock('../../lib/firestore/programs', () => ({
  getPrograms: (...args: any[]) => mockGetPrograms(...args),
}));
vi.mock('../../lib/firestore/activityPlans', () => ({
  addActivityPlan: vi.fn(),
  updateActivityPlan: vi.fn(),
  deleteActivityPlan: vi.fn(),
  replaceGroupActivityPlansBatch: vi.fn(),
  upsertCommonSlotActivityPlansBatch: vi.fn(),
  getActivityPlansByDate: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../lib/firestore/dailyPlanTemplates', () => ({
  getDailyPlanTemplates: vi.fn().mockResolvedValue([]),
  subscribeDailyPlanTemplateCacheInvalidation: () => () => {},
}));
vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ userData: { organizationId: 'org1', name: '관리자', uid: 'u1' } }),
}));
vi.mock('../../lib/notify', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { useActivityPlanManager } from '../../hooks/useActivityPlanManager';

const program = (subCategory: string) => ({
  id: `p-${subCategory}`,
  orgId: 'org1',
  mainCategory: '기타',
  midCategory: '',
  subCategory,
  isActive: true,
});

describe('useActivityPlanManager — 새 프로그램 등록 후 목록 갱신', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchMonthlyOrgData.mockResolvedValue({
      beneficiaries: [],
      organization: { id: 'org1', beneficiaryGroups: ['A반'] },
      templates: [],
      members: [],
      programs: [],          // 최초 로드 시 분류표 비어 있음
      plans: [],
      classMatchings: [],
      monthlyActivities: [],
      holidays: {},
      scheduleSettings: [],
    });
    mockGetPrograms.mockResolvedValue([program('오전송영')]);
  });

  it('모달이 프로그램을 추가하면 분류표를 다시 읽어 목록에 반영한다', async () => {
    const { result } = renderHook(() => useActivityPlanManager());
    await waitFor(() => expect(mockFetchMonthlyOrgData).toHaveBeenCalled());
    expect(result.current.programs).toEqual([]);

    await act(async () => { result.current.handleNewProgramSuccess(); });

    await waitFor(() => expect(result.current.programs).toContain('오전송영'));
    expect(mockGetPrograms).toHaveBeenCalledWith('org1');
  });

  it('재조회가 실패해도 화면을 죽이지 않는다', async () => {
    mockGetPrograms.mockRejectedValue(new Error('unavailable'));
    const { result } = renderHook(() => useActivityPlanManager());
    await waitFor(() => expect(mockFetchMonthlyOrgData).toHaveBeenCalled());

    await act(async () => { result.current.handleNewProgramSuccess(); });

    expect(result.current.programs).toEqual([]);
  });
});
