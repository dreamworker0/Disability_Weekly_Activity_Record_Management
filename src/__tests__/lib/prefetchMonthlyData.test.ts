import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../lib/firestore/monthlyOrgData', () => ({
  fetchMonthlyOrgData: vi.fn(),
  peekMonthlyOrgData: vi.fn(),
}));

// 프리페치는 예약 후 2.5초 뒤에 도는데 그 사이 로그아웃할 수 있다 — 인증 상태를 조작한다.
// vi.mock 은 호이스팅되므로 참조하는 값도 vi.hoisted 로 함께 끌어올린다.
const { mockAuth, mockWarn } = vi.hoisted(() => ({
  mockAuth: { currentUser: null as unknown },
  mockWarn: vi.fn(),
}));
vi.mock('../../lib/firebase', () => ({ auth: mockAuth }));
vi.mock('../../lib/logger', () => ({
  logger: { warn: (...a: unknown[]) => mockWarn(...a), error: vi.fn(), info: vi.fn() },
}));

import { schedulePrefetchMonthlyData, clearPrefetchAttempts, MONTHLY_REPORT_FETCH_OPTIONS } from '../../lib/prefetchMonthlyData';
import { fetchMonthlyOrgData, peekMonthlyOrgData } from '../../lib/firestore/monthlyOrgData';

const ORG = 'org-1';

/** 지연 타이머(setTimeout + idle 폴백)를 모두 소진하고 비동기 큐를 비운다 */
async function flushPrefetch() {
  await vi.advanceTimersByTimeAsync(5000);
}

describe('schedulePrefetchMonthlyData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPrefetchAttempts();
    vi.useFakeTimers();
    vi.mocked(peekMonthlyOrgData).mockReturnValue(null);
    vi.mocked(fetchMonthlyOrgData).mockResolvedValue({});
    mockAuth.currentUser = { uid: 'u1' };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('유휴 시점에 활동기록지 블록 + customHolidays 블록을 데워둔다', async () => {
    schedulePrefetchMonthlyData(ORG);
    expect(fetchMonthlyOrgData).not.toHaveBeenCalled(); // 즉시 실행하지 않는다 (대시보드 로딩과 경합 방지)

    await flushPrefetch();

    expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchMonthlyOrgData).mock.calls[0][2]).toEqual(MONTHLY_REPORT_FETCH_OPTIONS);
    expect(vi.mocked(fetchMonthlyOrgData).mock.calls[1][2]).toEqual({ customHolidays: true });
  });

  it('같은 기관×월은 세션당 1회만 시도한다', async () => {
    schedulePrefetchMonthlyData(ORG);
    schedulePrefetchMonthlyData(ORG);
    await flushPrefetch();
    expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(2);

    schedulePrefetchMonthlyData(ORG);
    await flushPrefetch();
    expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(2);
  });

  it('스냅샷이 이미 차 있으면 네트워크를 쓰지 않는다', async () => {
    vi.mocked(peekMonthlyOrgData).mockReturnValue({});
    schedulePrefetchMonthlyData(ORG);
    await flushPrefetch();
    expect(fetchMonthlyOrgData).not.toHaveBeenCalled();
  });

  it('실패하면 다음 호출에서 재시도할 수 있다', async () => {
    vi.mocked(fetchMonthlyOrgData).mockRejectedValueOnce(new Error('network'));
    schedulePrefetchMonthlyData(ORG);
    await flushPrefetch();
    expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(1);

    schedulePrefetchMonthlyData(ORG);
    await flushPrefetch();
    // 재시도: 실패한 1회 + 재시도분 2회
    expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(3);
  });

  /**
   * 예약된 프리페치는 로그인 세션보다 오래 산다. 로그아웃 뒤 실행되면 Firestore 가 전부
   * 거부해 /login 콘솔·Sentry 에 permission-denied 가 무더기로 쌓였다.
   */
  describe('로그아웃 뒤 뒤늦게 실행될 때', () => {
    it('인증이 없으면 아무 것도 조회하지 않는다', async () => {
      schedulePrefetchMonthlyData(ORG);
      mockAuth.currentUser = null;          // 예약 후 로그아웃

      await flushPrefetch();

      expect(fetchMonthlyOrgData).not.toHaveBeenCalled();
      expect(mockWarn).not.toHaveBeenCalled();   // 예상된 취소라 잡음을 남기지 않는다
    });

    it('건너뛴 뒤 다시 로그인하면 재시도한다', async () => {
      schedulePrefetchMonthlyData(ORG);
      mockAuth.currentUser = null;
      await flushPrefetch();
      expect(fetchMonthlyOrgData).not.toHaveBeenCalled();

      mockAuth.currentUser = { uid: 'u1' };
      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();
      expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(2);
    });

    it('첫 블록을 받는 중에 로그아웃하면 두 번째 블록은 받지 않는다', async () => {
      vi.mocked(fetchMonthlyOrgData).mockImplementationOnce(async () => {
        mockAuth.currentUser = null;
        return {};
      });

      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();

      expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(1);
    });

    it('로그아웃으로 끊긴 실패는 경고로 남기지 않는다', async () => {
      vi.mocked(fetchMonthlyOrgData).mockImplementationOnce(async () => {
        mockAuth.currentUser = null;
        throw new Error('Missing or insufficient permissions.');
      });

      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();

      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('로그인 상태에서의 실패는 종전대로 경고를 남긴다', async () => {
      vi.mocked(fetchMonthlyOrgData).mockRejectedValueOnce(new Error('network'));

      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();

      expect(mockWarn).toHaveBeenCalledWith('[prefetch] 월 데이터 프리페치 실패:', expect.any(Error));
    });
  });

  /**
   * 2026-11-30: 절전에서 깨어난 기기가 토큰을 갱신하는 몇 초 사이 프리페치가 permission-denied 를
   * 받아 Sentry 이슈가 생겼다. 실제 메뉴 로딩이 자기 실패를 보고하므로 프리페치는 조용히 접는다.
   */
  describe('로그인 상태의 일시적 실패', () => {
    it.each(['permission-denied', 'unauthenticated', 'unavailable'])('%s 는 Sentry 경고 없이 다음 진입으로 미룬다', async (code) => {
      vi.mocked(fetchMonthlyOrgData).mockRejectedValueOnce(Object.assign(new Error('x'), { code }));
      const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();

      expect(mockWarn).not.toHaveBeenCalled();
      expect(debugSpy).toHaveBeenCalled();
      debugSpy.mockRestore();

      // 시도 기록이 되돌려져 다음 진입에서 다시 받는다
      schedulePrefetchMonthlyData(ORG);
      await flushPrefetch();
      expect(fetchMonthlyOrgData).toHaveBeenCalledTimes(3);
    });
  });
});
