import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

/**
 * 활동기록 작성 핵심 플로우 통합 테스트.
 *
 * E2E activity-flow(인증 후 활동기록 작성)는 앱이 에뮬레이터 연결 코드를 갖추기 전까지
 * 브라우저 레벨로 자동화할 수 없어, 대신 기록 생성/수정 로직을 담은 훅을
 * Firestore mock 위에서 검증한다. 핵심 의도는 "기록이 status: 'completed' 로 저장되는가",
 * 그리고 "온라인 동시편집 충돌 시 기관 범위(orgId)로 최신본을 재조회하는가" 이다.
 */

const mockAddActivityRecord = vi.fn();
const mockUpdateActivityRecord = vi.fn();
const mockGetActivityRecordById = vi.fn();

vi.mock('../../lib/firestore/activityRecords', () => {
  // 훅이 `err instanceof ActivityRecordConflictError` 로 분기하므로
  // mock 도 동일하게 instanceof 가능한 클래스를 노출해야 한다.
  class ActivityRecordConflictError extends Error {}
  return {
    addActivityRecord: (...args: any[]) => mockAddActivityRecord(...args),
    updateActivityRecord: (...args: any[]) => mockUpdateActivityRecord(...args),
    getActivityRecordById: (...args: any[]) => mockGetActivityRecordById(...args),
    ActivityRecordConflictError,
  };
});

const mockGetPrograms = vi.fn();
vi.mock('../../lib/firestore/programs', () => ({
  getPrograms: (...args: any[]) => mockGetPrograms(...args),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
// 앱에 <Toaster/>가 없어 react-hot-toast 는 무음이다 — 공용 토스트 진입점(lib/notify)을 목한다
vi.mock('../../lib/notify', () => ({
  toast: {
    success: (...args: any[]) => mockToastSuccess(...args),
    error: (...args: any[]) => mockToastError(...args),
  },
}));

vi.mock('../../lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { useActivityRecordModal } from '../../hooks/useActivityRecordModal';
import { ActivityRecordConflictError } from '../../lib/firestore/activityRecords';
import type { ActivityRecord } from '../../types/activityRecord';

const ORG = 'org1';
const USER = 'u1';
const DATE = '2026-06-01';

function makeProps(overrides: Partial<Parameters<typeof useActivityRecordModal>[0]> = {}) {
  return {
    isOpen: true,
    selectedDate: DATE,
    selectedClient: 'c1',
    clientGroup: 'A반',
    plans: [],
    records: [] as ActivityRecord[],
    setRecords: vi.fn(),
    beneficiaries: [{ id: 'c1', name: '홍길동', orgId: ORG }] as unknown as Parameters<typeof useActivityRecordModal>[0]['beneficiaries'],
    employees: [],
    organizationId: ORG,
    userId: USER,
    ...overrides,
  };
}

describe('useActivityRecordModal — 활동기록 작성 플로우', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPrograms.mockResolvedValue([]);
    mockAddActivityRecord.mockResolvedValue('new-doc-id');
    mockUpdateActivityRecord.mockResolvedValue('2026-06-01T10:00:00.000Z');
    mockGetActivityRecordById.mockResolvedValue(null);
  });

  it('handleSaveAll: 빈 슬롯에 대해 status="completed" 기록을 일괄 생성한다', async () => {
    const setRecords = vi.fn();
    const { result } = renderHook(() => useActivityRecordModal(makeProps({ setRecords })));

    await act(async () => {
      await result.current.handleSaveAll();
    });

    // 기본 6개 슬롯(REQUIRED_SLOTS)에 대해 신규 기록 생성
    expect(mockAddActivityRecord).toHaveBeenCalledTimes(6);
    for (const call of mockAddActivityRecord.mock.calls) {
      const [orgId, userId, data] = call;
      expect(orgId).toBe(ORG);
      expect(userId).toBe(USER);
      expect(data.status).toBe('completed');
      expect(data.date).toBe(DATE);
      expect(data.beneficiaryId).toBe('c1');
    }
    expect(setRecords).toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalled();
  });

  it('handleAddOrUpdate: 신규 기록을 status="completed" 로 추가한다', async () => {
    const { result } = renderHook(() => useActivityRecordModal(makeProps()));

    await act(async () => {
      await result.current.handleAddOrUpdate(undefined, undefined, '오전', 'supportContent', '산책 및 신변처리 지원');
    });

    expect(mockAddActivityRecord).toHaveBeenCalledTimes(1);
    const [orgId, userId, data] = mockAddActivityRecord.mock.calls[0];
    expect(orgId).toBe(ORG);
    expect(userId).toBe(USER);
    expect(data.status).toBe('completed');
    expect(data.supportContent).toBe('산책 및 신변처리 지원');
    expect(data.timeSlot).toBe('오전');
  });

  it('handleAddOrUpdate: 기존 기록 수정 시 updatedAt 토큰과 함께 status="completed" 로 갱신한다', async () => {
    const existing = {
      id: 'r1',
      orgId: ORG,
      beneficiaryId: 'c1',
      date: DATE,
      timeSlot: '오전',
      status: 'pending_review',
      updatedAt: '2026-06-01T09:00:00.000Z',
    } as unknown as ActivityRecord;

    const { result } = renderHook(() =>
      useActivityRecordModal(makeProps({ records: [existing] })),
    );

    await act(async () => {
      await result.current.handleAddOrUpdate(existing, undefined, '오전', 'supportContent', '수정된 내용');
    });

    expect(mockUpdateActivityRecord).toHaveBeenCalledTimes(1);
    const [id, patch, token] = mockUpdateActivityRecord.mock.calls[0];
    expect(id).toBe('r1');
    expect(patch.supportContent).toBe('수정된 내용');
    expect(patch.status).toBe('completed');
    // 온라인 동시편집 가드용 updatedAt 토큰 전달
    expect(token).toBe('2026-06-01T09:00:00.000Z');
    expect(mockAddActivityRecord).not.toHaveBeenCalled();
  });

  it('handleAddOrUpdate(programCategory): 분류표에 없는 프로그램이면 저장하지 않고 분류 지정 모달을 연다', async () => {
    const { result } = renderHook(() => useActivityRecordModal(makeProps()));

    await act(async () => {
      await result.current.handleAddOrUpdate(undefined, undefined, '오전', 'programCategory', '바리스타');
    });

    // 즉시 저장하지 않는다 — 대분류/중분류 지정 후 콜백으로 저장
    expect(mockAddActivityRecord).not.toHaveBeenCalled();
    expect(result.current.newProgramModalOpen).toBe(true);
    expect(result.current.pendingNewPrograms).toEqual([
      { subCategory: '바리스타', mainCategory: '기타', midCategory: '' },
    ]);
    expect(typeof result.current.submitCallback).toBe('function');

    // 모달 저장 콜백을 실행하면 실제 기록이 생성된다
    await act(async () => {
      await result.current.submitCallback!();
    });
    expect(mockAddActivityRecord).toHaveBeenCalledTimes(1);
    const [, , data] = mockAddActivityRecord.mock.calls[0];
    expect(data.programCategory).toBe('바리스타');
    expect(data.timeSlot).toBe('오전');
    expect(data.status).toBe('completed');
  });

  it('handleAddOrUpdate(programCategory): 이미 분류표에 있는 프로그램이면 모달 없이 즉시 저장한다', async () => {
    mockGetPrograms.mockResolvedValue([
      { id: 'p1', orgId: ORG, subCategory: '공원산책', midCategory: '', mainCategory: '외부', isActive: true, createdAt: '' },
    ]);
    const { result } = renderHook(() => useActivityRecordModal(makeProps()));

    // 프로그램 목록이 로드될 때까지 대기
    await waitFor(() => expect(result.current.programs.length).toBe(1));

    await act(async () => {
      await result.current.handleAddOrUpdate(undefined, undefined, '오전', 'programCategory', '공원산책');
    });

    expect(result.current.newProgramModalOpen).toBe(false);
    expect(mockAddActivityRecord).toHaveBeenCalledTimes(1);
    const [, , data] = mockAddActivityRecord.mock.calls[0];
    expect(data.programCategory).toBe('공원산책');
  });

  it('handleAddOrUpdate(startTime): 불완전한 시간 값은 저장하지 않는다', async () => {
    const existing = {
      id: 'r1',
      orgId: ORG,
      beneficiaryId: 'c1',
      date: DATE,
      timeSlot: '오전',
      status: 'completed',
      startTime: '11:50',
      updatedAt: '2026-06-01T09:00:00.000Z',
    } as unknown as ActivityRecord;

    const { result } = renderHook(() =>
      useActivityRecordModal(makeProps({ records: [existing] })),
    );

    // <input type="time"> 이 타이핑 중간에 넘기는 값들 — 저장되면 기존 시간이 지워진다
    for (const bad of ['', '1', '1:5', '25:00', '11:70']) {
      await act(async () => {
        await result.current.handleAddOrUpdate(existing, undefined, '오전', 'startTime', bad);
      });
    }
    expect(mockUpdateActivityRecord).not.toHaveBeenCalled();
    expect(mockAddActivityRecord).not.toHaveBeenCalled();

    // 완전한 값은 정상 저장
    await act(async () => {
      await result.current.handleAddOrUpdate(existing, undefined, '오전', 'startTime', '13:20');
    });
    expect(mockUpdateActivityRecord).toHaveBeenCalledTimes(1);
    const [, patch] = mockUpdateActivityRecord.mock.calls[0];
    expect(patch.startTime).toBe('13:20');
    // 시간 수정만으로 status 를 바꾸지 않는다
    expect(patch.status).toBe('completed');
  });

  it('handleAddOrUpdate: 동시편집 충돌 시 기관 범위(orgId)로 최신본을 재조회한다', async () => {
    const existing = {
      id: 'r1',
      orgId: ORG,
      beneficiaryId: 'c1',
      date: DATE,
      timeSlot: '오전',
      status: 'completed',
      updatedAt: '2026-06-01T09:00:00.000Z',
    } as unknown as ActivityRecord;

    mockUpdateActivityRecord.mockRejectedValueOnce(new ActivityRecordConflictError('conflict'));

    const { result } = renderHook(() =>
      useActivityRecordModal(makeProps({ records: [existing] })),
    );

    await act(async () => {
      await result.current.handleAddOrUpdate(existing, undefined, '오전', 'supportContent', '나중에 쓴 값');
    });

    await waitFor(() => {
      expect(mockGetActivityRecordById).toHaveBeenCalledTimes(1);
    });
    // 새 시그니처: (orgId, id) — 교차조직 방어 포함
    expect(mockGetActivityRecordById).toHaveBeenCalledWith(ORG, 'r1');
    // 충돌은 무음 덮어쓰기 금지 → 사용자에게 안내 토스트
    expect(mockToastError).toHaveBeenCalled();
  });
  /**
   * 2026-09-13 CI 를 깨뜨린 결함의 회귀 방지.
   *
   * `handleSaveAll` 끝에 편집 상태를 되돌리는 150ms 타이머가 정리 없이 걸려 있었다.
   * 화면(또는 테스트)이 그 안에 사라지면 타이머는 살아남아 **없어진 트리에 setState** 를
   * 건다. CI 로그가 정확히 그 모양이었다 — 테스트 1,393건이 전부 통과한 **뒤에**:
   *
   * ```
   * ReferenceError: window is not defined
   *  ❯ dispatchSetState (react-dom)
   *  ❯ Timeout._onTimeout src/hooks/useActivityRecordModal.ts:416
   * ```
   *
   * 타이머 발화와 정리 사이의 경쟁이라 간헐적으로만 터졌고, master 푸시가 곧 배포인
   * 이 저장소에서는 배포 파이프라인이 무작위로 빨강이 된다는 뜻이었다.
   *
   * ⚠️ 판정은 **훅이 건 그 150ms 타이머**로 한정한다. 예전에는 `vi.getTimerCount() === 0`
   * (환경 전체의 가짜 타이머 수)으로 봤는데, 러너가 느리면 React·testing-library 가 건
   * 타이머까지 세져서 이 테스트 자체가 간헐적으로 실패했다(2026-10-03 master CI —
   * "expected 2 to be 0", 훅 코드는 정상). 회귀 방지 테스트가 같은 종류의 무작위 빨강을
   * 만들면 안 된다.
   */
  it('언마운트하면 저장 후 건 타이머가 취소된다 (사라진 트리에 setState 하지 않는다)', async () => {
    vi.useFakeTimers();
    // 가짜 타이머를 깐 **뒤에** 감싸야 훅이 부르는 가짜 setTimeout/clearTimeout 을 본다.
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    try {
      const { result, unmount } = renderHook(() => useActivityRecordModal(makeProps()));

      await act(async () => {
        await result.current.handleSaveAll();
      });

      // 저장이 끝나면 편집 상태를 되돌리는 150ms 타이머가 걸려 있다.
      const editResetTimers = setSpy.mock.calls
        .map((call, i) => ({ ms: call[1], id: setSpy.mock.results[i]?.value }))
        .filter((t) => t.ms === 150)
        .map((t) => t.id);
      expect(editResetTimers).toHaveLength(1);

      unmount();

      // 언마운트가 그 타이머를 거둬 가야 한다. 남아 있으면 아래 advance 에서 발화하고,
      // 실제 CI 에서는 jsdom 정리 뒤에 발화해 `window is not defined` 로 터졌다.
      expect(clearSpy.mock.calls.map((call) => call[0])).toContain(editResetTimers[0]);
      act(() => { vi.advanceTimersByTime(1000); });
    } finally {
      setSpy.mockRestore();
      clearSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
