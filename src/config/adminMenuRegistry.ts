import { createElement } from 'react';
import type { ReactElement } from 'react';

export type AdminMenuKey =
  | 'dashboard'
  | 'employees'
  | 'dailyPlanTemplates'
  | 'beneficiaries'
  | 'classMatching'
  | 'programs'
  | 'activityPlans'
  | 'activityRecords'
  | 'vouchers'
  | 'monthlyActivityReport'
  | 'analytics'
  | 'payment'
  | 'logs'
  | 'settings';

export type EmployeeMenuPermission = 'read' | 'write';

export interface AdminMenuDef {
  key: AdminMenuKey;
  to: string;
  label: string;
  icon: ReactElement;
  /** 직원에게 위임 불가(관리자 전용). 설정·결제·직원관리 등. */
  alwaysAdminOnly?: boolean;
  /**
   * 저장·수정 동작이 아예 없는 **조회 전용 화면**.
   *
   * 읽기 전용 위임 배너를 띄울지 판단하는 데만 쓴다 — 입력할 것이 없는 화면에
   * "입력·수정한 내용은 저장되지 않습니다"를 띄우면 근거 없는 경고가 된다.
   * (2026-07-30 실측: 현실의 read 위임은 대시보드·통계뿐이었다)
   *
   * ⚠️ 해당 화면에 쓰기 동작이 생기면 이 플래그를 **지워야 한다** — 안 지우면
   * 읽기 위임 직원이 경고 없이 저장을 시도하게 된다.
   */
  viewOnly?: boolean;
}

const icon = (path: ReactElement) =>
  createElement(
    'svg',
    { className: 'w-5 h-5', fill: 'none', viewBox: '0 0 24 24', strokeWidth: 1.5, stroke: 'currentColor' },
    path
  );

export const ADMIN_MENU_REGISTRY: AdminMenuDef[] = [
  {
    key: 'dashboard',
    to: '/admin/dashboard',
    label: '대시보드',
    viewOnly: true,
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25a2.25 2.25 0 0 1-2.25-2.25v-2.25Z' })),
  },
  {
    key: 'employees',
    to: '/admin/employees',
    label: '직원/제공인력',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z' })),
    alwaysAdminOnly: true,
  },
  {
    key: 'dailyPlanTemplates',
    to: '/admin/daily-plan-templates',
    label: '하루 계획틀',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' })),
  },
  {
    key: 'beneficiaries',
    to: '/admin/beneficiaries',
    label: '이용자 관리',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z' })),
  },
  {
    key: 'classMatching',
    to: '/admin/class-matching',
    label: '반별 매칭',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z' })),
  },
  {
    key: 'programs',
    to: '/admin/programs',
    label: '프로그램 분류표',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM3.75 12h.007v.008H3.75V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm-.375 5.25h.007v.008H3.75v-.008Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z' })),
  },
  {
    key: 'activityPlans',
    to: '/admin/activity-plans',
    label: '활동계획 관리',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5' })),
  },
  {
    key: 'activityRecords',
    to: '/admin/activity-records',
    label: '활동기록 관리',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z' })),
  },
  {
    key: 'vouchers',
    to: '/admin/vouchers',
    label: '바우처 결제 관리',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M2.25 18.75a60.07 60.07 0 0 1 15.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 0 1 3 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 0 0-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 0 1-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 0 0 3 15h-.75M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm3 0h.008v.008H18V10.5Zm-12 0h.008v.008H6V10.5Z' })),
  },
  {
    key: 'monthlyActivityReport',
    to: '/admin/monthly-activity-report',
    label: '활동 기록지',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0 1 10.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0 .229 2.523a1.125 1.125 0 0 1-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0 0 21 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 0 0-1.913-.247M6.34 18H5.25A2.25 2.25 0 0 1 3 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 0 1 1.913-.247m10.5 0a48.536 48.536 0 0 0-10.5 0v-2.818c0-.597.537-1.08 1.137-1.13 2.392-.198 4.82-.198 7.213 0 .6.05 1.137.533 1.137 1.13v2.818Z' })),
  },
  {
    key: 'analytics',
    to: '/admin/analytics',
    label: '통계',
    viewOnly: true,
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z' })),
  },
  {
    key: 'payment',
    to: '/admin/payment',
    label: '결제',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5z' })),
    alwaysAdminOnly: true,
  },
  {
    key: 'logs',
    to: '/admin/logs',
    label: '기록 관리',
    // 접속기록은 법정 보관 대상이고 그 자체가 개인정보다 — 보안 규칙도 기관 admin·superAdmin
    // 에게만 읽기를 허용한다. 직원 위임 대상이 될 수 없다.
    alwaysAdminOnly: true,
    // ⚠️ viewOnly 를 붙이지 않는다 — 접속기록 점검 결과를 저장하는 쓰기 동작이 있다.
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z' })),
  },
  {
    key: 'settings',
    to: '/admin/settings',
    label: '설정',
    icon: icon(createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z' })),
    alwaysAdminOnly: true,
  },
];

/**
 * 현재 경로에 해당하는 메뉴를 찾는다 (없으면 undefined).
 *
 * 두 가지를 지킨다:
 * 1. **경로 구분자 경계에서만 매칭** — 단순 `startsWith` 는 `/admin/beneficiaries-v2` 같은
 *    미래 경로를 `beneficiaries` 메뉴로 오판한다. 정확히 같거나 `/` 로 이어질 때만 매칭한다.
 * 2. **더 긴 `to` 를 먼저 비교** — 한 메뉴 경로가 다른 메뉴 경로의 상위일 때
 *    (`/admin/a` 와 `/admin/a/b`) 더 구체적인 쪽이 이겨야 한다.
 */
export function findMenuByPath(pathname: string): AdminMenuDef | undefined {
  return [...ADMIN_MENU_REGISTRY]
    .sort((a, b) => b.to.length - a.to.length)
    .find((m) => pathname === m.to || pathname.startsWith(`${m.to}/`));
}

export const ADMIN_MENU_BY_KEY: Record<AdminMenuKey, AdminMenuDef> =
  ADMIN_MENU_REGISTRY.reduce((acc, m) => {
    acc[m.key] = m;
    return acc;
  }, {} as Record<AdminMenuKey, AdminMenuDef>);

/** 사이드바 메뉴 그룹 — 업무 흐름 순서대로 묶는다 (현황 → 기초 설정 → 활동 기록 → 정산 → 설정). */
export interface AdminMenuGroup {
  label: string;
  keys: AdminMenuKey[];
}

export const ADMIN_MENU_GROUPS: AdminMenuGroup[] = [
  { label: '현황', keys: ['dashboard', 'analytics'] },
  // 하루 계획틀은 이용자 관리 바로 아래 — 이용자를 등록한 뒤 그 이용자에게 연결할
  // 시간표를 만드는 순서라, 반별 매칭보다 이용자 관리에 붙는 편이 실제 작업 흐름에 맞다.
  { label: '기초 설정', keys: ['beneficiaries', 'dailyPlanTemplates', 'classMatching', 'programs', 'employees'] },
  { label: '활동 기록', keys: ['activityPlans', 'activityRecords', 'monthlyActivityReport'] },
  { label: '바우처·정산', keys: ['vouchers'] },
  { label: '설정', keys: ['settings', 'logs', 'payment'] },
];
