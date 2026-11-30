/**
 * 활동기록지·활동계획 관리의 당월 데이터를 백그라운드로 미리 받아
 * 메모리 스냅샷(SWR)을 데워두는 프리페치.
 *
 * 관리자가 대시보드에 들어와 있는 동안 실행되어, 이후 해당 메뉴의 세션 첫 진입이
 * 스냅샷 히트로 즉시 렌더링되게 한다. 대시보드 자체 로딩과 경합하지 않도록
 * 유휴 시점으로 미루고, 세션당 (기관×월) 1회만 시도한다.
 */
import { format } from 'date-fns';
import { fetchMonthlyOrgData, peekMonthlyOrgData } from './firestore/monthlyOrgData';
import type { MonthlyOrgDataOptions } from './firestore/monthlyOrgData';
import { isTransientReadError } from './firestore/transientReadError';
import { auth } from './firebase';
import { logger } from './logger';

/** 활동기록지 페칭 블록 구성 — useMonthlyDataFetch 가 이 상수를 그대로 사용한다(어긋나면 peek 미스로 프리페치가 무효) */
export const MONTHLY_REPORT_FETCH_OPTIONS: MonthlyOrgDataOptions = {
  plans: true,
  records: true,
  beneficiaries: true,
  classMatchings: true,
  programs: true,
  members: true,
  publicHolidays: true,
  organization: true,
  templates: true,
  monthlyActivities: true,
  cityHours: true,
  vouchers: true,
};

/**
 * 활동계획 관리(useActivityPlanManager) peek 에 추가로 필요한 블록.
 * 휴일 맵은 'holidays:custom'/'holidays:public' 별도 키라 customHolidays 만 따로 받는다.
 * (대용량 블록은 위 REPORT_OPTIONS 호출이 이미 스냅샷에 채워둔다)
 */
const PLAN_EXTRA_OPTIONS: MonthlyOrgDataOptions = { customHolidays: true };

const attempted = new Set<string>();

/** 테스트 전용: 시도 기록 초기화 */
export function clearPrefetchAttempts(): void {
  attempted.clear();
}

export function schedulePrefetchMonthlyData(orgId: string): void {
  const yearMonth = format(new Date(), 'yyyy-MM');
  const key = `${orgId}|${yearMonth}`;
  if (attempted.has(key)) return;
  attempted.add(key);

  /**
   * 예약해 둔 프리페치는 **로그인 세션보다 오래 산다.**
   *
   * 대시보드에서 2.5초 뒤 유휴 시점으로 미뤄 두는데, 그 사이 로그아웃하거나 로그인
   * 화면으로 나가면 인증 없이 실행돼 Firestore 가 전부 거부한다. 실제로 /login 콘솔에
   * `Missing or insufficient permissions` 6건 + listOrgMembers 401 이 무더기로 찍혔다.
   * 기능에는 지장이 없지만(다음 진입에서 재시도) Sentry 에 permission-denied 잡음이
   * 쌓여 진짜 권한 문제를 가린다.
   */
  const signedIn = () => !!auth.currentUser;

  const run = async () => {
    // 로그아웃 상태면 조용히 접는다 — 다음 로그인 세션에서 다시 예약된다
    if (!signedIn()) { attempted.delete(key); return; }
    try {
      // 이미 해당 메뉴를 다녀와 스냅샷이 차 있으면 네트워크를 쓰지 않는다
      if (!peekMonthlyOrgData(orgId, yearMonth, MONTHLY_REPORT_FETCH_OPTIONS)) {
        await fetchMonthlyOrgData(orgId, yearMonth, MONTHLY_REPORT_FETCH_OPTIONS);
      }
      // 첫 블록을 받는 동안 로그아웃했을 수 있다
      if (!signedIn()) { attempted.delete(key); return; }
      if (!peekMonthlyOrgData(orgId, yearMonth, PLAN_EXTRA_OPTIONS)) {
        await fetchMonthlyOrgData(orgId, yearMonth, PLAN_EXTRA_OPTIONS);
      }
    } catch (err) {
      // 프리페치 실패는 치명적이지 않다 — 다음 대시보드 진입에서 재시도할 수 있게 되돌린다
      attempted.delete(key);
      // 로그아웃하며 끊긴 조회는 오류가 아니라 예상된 취소다 — 로그를 남기지 않는다
      if (!signedIn()) return;
      // 로그인 중이어도 토큰 갱신 공백·네트워크 끊김은 다음 진입에서 풀린다. 실제 메뉴 로딩이
      // 자기 실패를 따로 보고하므로 여기서는 콘솔에만 남긴다 (2026-11-30 절전 복귀 사례)
      if (isTransientReadError(err)) {
        console.debug('[prefetch] 월 데이터 프리페치 일시 실패 — 다음 진입에서 재시도:', err);
        return;
      }
      logger.warn('[prefetch] 월 데이터 프리페치 실패:', err);
    }
  };

  // 대시보드 자체 데이터 로딩과 경합하지 않도록 잠시 뒤 유휴 시점에 실행
  const idle = typeof requestIdleCallback === 'function'
    ? requestIdleCallback
    : (cb: () => void) => setTimeout(cb, 1000);
  setTimeout(() => idle(() => { void run(); }), 2500);
}
