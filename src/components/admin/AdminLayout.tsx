import React, { useState, Suspense, startTransition, useEffect, useMemo } from 'react';
import { Routes, Route, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { useAuth } from '../../hooks/useAuth';
import { logout } from '../../lib/auth';
import { SA_TEST_ROLE_KEY } from '../../config/sessionKeys';
import NotificationBell from '../common/NotificationBell';
import WhatsNewButton from '../common/WhatsNewButton';
import AdminNotice from './AdminNotice';
import { useTheme } from '../../hooks/useTheme';
import useBackButton from '../../hooks/useBackButton';
import ErrorBoundary from '../common/ErrorBoundary';
import { ADMIN_MENU_REGISTRY, ADMIN_MENU_GROUPS, findMenuByPath, type AdminMenuDef } from '../../config/adminMenuRegistry';
import useEmployeeMenuPermissions from '../../hooks/useEmployeeMenuPermissions';
import { ChevronDown, ChevronRight, Eye } from 'lucide-react';

const AdminDashboard = lazyWithRetry(() => import('./AdminDashboard'));
const EmployeeManager = lazyWithRetry(() => import('./EmployeeManager'));
const Settings = lazyWithRetry(() => import('./Settings'));
const AnalyticsDashboard = lazyWithRetry(() => import('./AnalyticsDashboard'));
const BeneficiaryManager = lazyWithRetry(() => import('./BeneficiaryManager'));
const ActivityPlanManager = lazyWithRetry(() => import('./ActivityPlanManager'));
const ActivityRecordManager = lazyWithRetry(() => import('./ActivityRecordManager'));

const ProgramManager = lazyWithRetry(() => import('./ProgramManager'));
const ClassMatchingManager = lazyWithRetry(() => import('./ClassMatchingManager'));
const MonthlyActivityReport = lazyWithRetry(() => import('./MonthlyActivityReport'));
const DailyPlanTemplateManager = lazyWithRetry(() => import('./DailyPlanTemplateManager'));
const VoucherUploadTab = lazyWithRetry(() => import('./VoucherUploadTab'));
const LogManager = lazyWithRetry(() => import('./LogManager'));
const PaymentPage = lazyWithRetry(() => import('../payment/PaymentPage'));
const PaymentHistoryPage = lazyWithRetry(() => import('../payment/PaymentHistoryPage'));

interface NavItemProps {
  to: string;
  icon: React.ReactNode;
  label: string;
  badge?: number | null;
  readOnly?: boolean;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>, to: string) => void;
}

function NavItem({ to, icon, label, badge, readOnly, onClick }: NavItemProps) {
  return (
    <NavLink
      to={to}
      onClick={(e) => onClick?.(e, to)}
      className={({ isActive }) => `sidebar-link ${isActive ? 'sidebar-link-active' : ''}`}
    >
      {icon}
      <span>{label}</span>
      {readOnly && (
        <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400">읽기</span>
      )}
      {badge != null && (
        <span className={`ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-xs font-semibold rounded-full ${badge > 0 ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300' : 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400'}`}>
          {badge}
        </span>
      )}
    </NavLink>
  );
}

export default function AdminLayout() {
  const { user, userData, isSuperAdmin } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('admin_sidebar_collapsed');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleGroup = (groupLabel: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupLabel]: !prev[groupLabel] };
      localStorage.setItem('admin_sidebar_collapsed', JSON.stringify(next));
      return next;
    });
  };
  const navigate = useNavigate();
  const location = useLocation();
  const { isDark, toggleTheme } = useTheme();
  useBackButton();
  const { allowedMenus, getPermission, loading: permLoading } = useEmployeeMenuPermissions();
  const isEmployeeViewer = userData?.role === 'employee' && !isSuperAdmin;

  // 직원이 위임 권한 없거나, 허용되지 않은 경로로 직접 접근 시 리다이렉트
  useEffect(() => {
    if (!isEmployeeViewer || permLoading) return;
    if (allowedMenus.length === 0) {
      navigate('/employee', { replace: true });
      return;
    }
    // 경계 없는 startsWith 로 판정하면 `/admin/beneficiaries-v2` 같은 미래 경로가
    // beneficiaries 위임만으로 통과한다. 메뉴 판정은 findMenuByPath 한 곳으로 모은다.
    const current = findMenuByPath(location.pathname);
    const inAllowedMenu = !!current && allowedMenus.some((m: AdminMenuDef) => m.key === current.key);
    if (!inAllowedMenu) {
      navigate(allowedMenus[0].to, { replace: true });
    }
  }, [isEmployeeViewer, permLoading, allowedMenus, location.pathname, navigate]);

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, to: string) => {
    if (location.pathname === to) { e.preventDefault(); return; }
    e.preventDefault();
    startTransition(() => { navigate(to); });
    setSidebarOpen(false);
  };

  // 메뉴를 업무 흐름 그룹으로 묶는다. 직원(위임) 뷰는 허용된 항목만 남기고 빈 그룹은 제거한다.
  const menuGroups = useMemo(() => {
    const source: AdminMenuDef[] = isEmployeeViewer ? allowedMenus : ADMIN_MENU_REGISTRY;
    const byKey = new Map(source.map((m) => [m.key, m]));
    const toItem = (m: AdminMenuDef) => ({
      to: m.to,
      label: m.label,
      icon: m.icon,
      readOnly: isEmployeeViewer && getPermission(m.key) === 'read',
    });

    const groups = ADMIN_MENU_GROUPS.map((g) => ({
      label: g.label,
      items: g.keys.map((k) => byKey.get(k)).filter((m): m is AdminMenuDef => !!m).map(toItem),
    })).filter((g) => g.items.length > 0);

    // 어느 그룹에도 속하지 않은 항목(향후 신규 메뉴 등)은 마지막 '기타'로 모은다.
    const grouped = new Set(ADMIN_MENU_GROUPS.flatMap((g) => g.keys));
    const leftovers = source.filter((m) => !grouped.has(m.key)).map(toItem);
    if (leftovers.length > 0) groups.push({ label: '기타', items: leftovers });

    return groups;
  }, [isEmployeeViewer, allowedMenus, getPermission]);

  // 지금 보고 있는 화면이 '읽기 전용'으로 위임된 메뉴인지.
  // 사이드바의 작은 '읽기' 배지만으로는, 입력을 다 하고 저장을 눌러서야 막힌 걸 알게 된다.
  // 화면 상단에서 미리 알려 헛일을 없앤다. (컨트롤 자체를 막는 것은 별건 — 진입점 게이팅)
  const readOnlyMenuLabel = useMemo(() => {
    if (!isEmployeeViewer) return null;
    const current = findMenuByPath(location.pathname);
    if (!current || getPermission(current.key) !== 'read') return null;
    // 조회 전용 화면(대시보드·통계)에는 입력할 것이 없다 — 경고를 띄우면 근거 없는 알림이 된다.
    if (current.viewOnly) return null;
    return current.label;
  }, [isEmployeeViewer, location.pathname, getPermission]);


  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-950 flex">
      {/* 본문 바로가기 — 사이드바/헤더 링크를 지나지 않고 본문으로 (WCAG 2.4.1) */}
      <a href="#main-content" className="skip-link">본문으로 바로가기</a>
      {sidebarOpen && (
        <button type="button" aria-label="사이드바 닫기" className="fixed inset-0 bg-black/30 z-40 lg:hidden cursor-default" onClick={() => setSidebarOpen(false)} />
      )}
      <aside className={`fixed lg:sticky lg:top-0 inset-y-0 left-0 z-50 w-64 h-screen bg-white dark:bg-surface-900 border-r border-surface-100 dark:border-surface-700 transform transition-transform duration-300 ease-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} flex flex-col print:hidden`}>
        <div className="p-4 border-b border-surface-100 dark:border-surface-700" role="banner">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary-100 dark:bg-primary-900/40 rounded-xl flex items-center justify-center text-xl">♿</div>
            <div className="min-w-0">
              <p className="font-semibold text-surface-900 dark:text-surface-100 text-sm truncate">장애인주간활동</p>
              <p className="text-xs text-surface-500 dark:text-surface-400 truncate">{user?.displayName || user?.email}</p>
            </div>
          </div>
        </div>
        <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="관리자 메뉴">
          {menuGroups.map((group) => {
            const isCollapsed = !!collapsedGroups[group.label];
            return (
              <div key={group.label} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.label)}
                  aria-expanded={!isCollapsed}
                  aria-label={`${group.label} 메뉴 접기/펼치기`}
                  className="w-full flex items-center justify-between px-3 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 transition-colors"
                >
                  <span>{group.label}</span>
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 text-surface-500 dark:text-surface-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-surface-500 dark:text-surface-400" />
                  )}
                </button>
                {!isCollapsed && group.items.map((item) => (
                  <NavItem key={item.to} {...item} onClick={handleNavClick} />
                ))}
              </div>
            );
          })}
        </nav>
        <div className="p-3 border-t border-surface-100 dark:border-surface-700 space-y-1">
          <div className="flex items-center justify-between px-3 py-2 rounded-lg">
            <div className="flex items-center gap-3">
              {isDark ? (
                <svg className="w-5 h-5 text-amber-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.72 9.72 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 3 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 0 0 9.002-5.998Z" /></svg>
              ) : (
                <svg className="w-5 h-5 text-amber-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" /></svg>
              )}
              <span className="text-sm text-surface-600 dark:text-surface-300">{isDark ? '다크 모드' : '라이트 모드'}</span>
            </div>
            <button onClick={toggleTheme} className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-300 focus:outline-none ${isDark ? 'bg-primary-600' : 'bg-surface-200'}`}>
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-300 ${isDark ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>
          <button onClick={logout} className="sidebar-link w-full text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9" /></svg>
            <span>로그아웃</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0" role="main">
        <header className="sticky top-0 z-30 bg-white dark:bg-surface-900 border-b border-surface-100 dark:border-surface-700 px-4 lg:px-6 h-14 flex items-center justify-between safe-top print:hidden">
          <button onClick={() => setSidebarOpen(true)} className="btn-icon lg:hidden">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" /></svg>
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            {isSuperAdmin && (
              <button onClick={() => { startTransition(() => { localStorage.removeItem(SA_TEST_ROLE_KEY); window.location.href = '/super-admin'; }); }} className="text-xs bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-2.5 py-1 rounded-lg font-medium">
                ⚡ 슈퍼관리자
              </button>
            )}
            <button onClick={() => { if (isSuperAdmin) { localStorage.setItem(SA_TEST_ROLE_KEY, 'employee'); window.location.href = '/employee'; } else { startTransition(() => navigate('/employee')); } }} className="btn-icon text-surface-500 dark:text-surface-400" title="직원 화면 전환">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" /></svg>
            </button>
            <WhatsNewButton />
            <AdminNotice />
            <NotificationBell />
          </div>
        </header>
        <div id="main-content" tabIndex={-1} className="flex-1 p-4 lg:p-6 overflow-y-auto print:p-0 print:overflow-visible">
          {/*
            role=status(live region)는 마운트 이후 '변경된' 내용만 읽히는 것이 일반적이라,
            처음부터 떠 있는 이 배너는 스크린리더가 건너뛸 수 있다. 내용이 바뀌지 않는
            지속 안내이므로 이름 있는 랜드마크(region)로 두어 목록에서 찾아갈 수 있게 한다.
          */}
          {readOnlyMenuLabel && (
            <div
              role="region"
              aria-label="읽기 전용 안내"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 dark:border-amber-800/40 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 print:hidden"
            >
              <Eye className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <p className="text-sm text-amber-800 dark:text-amber-300">
                <strong>읽기 전용</strong> — <span className="font-medium">{readOnlyMenuLabel}</span> 메뉴는 조회 권한만 받았습니다.
                입력·수정한 내용은 <strong>저장되지 않습니다.</strong>
                <span className="text-amber-700/80 dark:text-amber-400/80"> 변경이 필요하면 기관 관리자에게 쓰기 권한을 요청해 주세요.</span>
              </p>
            </div>
          )}
          <ErrorBoundary
            fallback={(error, resetError) => (
              <div className="flex flex-col items-center justify-center py-20 text-center">
                <div className="text-4xl mb-4">😥</div>
                <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-2">화면을 불러오지 못했습니다.</h2>
                <p className="text-sm text-surface-500 dark:text-surface-400 mb-4">{error.message || '일시적인 문제가 발생했습니다.'}</p>
                <button onClick={resetError} className="px-4 py-2 bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300 rounded-lg hover:bg-primary-200 dark:hover:bg-primary-900/60 transition-colors text-sm font-medium">
                  다시 시도
                </button>
              </div>
            )}
          >
            <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="w-8 h-8 spinner" /></div>}>
              <Routes>
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="beneficiaries" element={<BeneficiaryManager />} />
                <Route path="class-matching" element={<ClassMatchingManager />} />
                <Route path="employees" element={<EmployeeManager />} />
                <Route path="programs" element={<ProgramManager />} />
                <Route path="daily-plan-templates" element={<DailyPlanTemplateManager />} />
                <Route path="activity-plans" element={<ActivityPlanManager />} />
                <Route path="activity-records" element={<ActivityRecordManager />} />
                <Route path="vouchers" element={<VoucherUploadTab />} />
                <Route path="monthly-activity-report" element={<MonthlyActivityReport />} />
                <Route path="payment" element={<PaymentHistoryPage />} />
                <Route path="payment/checkout" element={<PaymentPage />} />
                <Route path="analytics" element={<AnalyticsDashboard />} />
                <Route path="logs" element={<LogManager />} />
                <Route path="settings" element={<Settings />} />
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="*" element={
                  <div className="flex flex-col items-center justify-center py-20">
                    <h2 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-2">페이지를 찾을 수 없습니다</h2>
                    <p className="text-surface-500 dark:text-surface-400">요청하신 주소가 올바르지 않거나 변경되었습니다.</p>
                  </div>
                } />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
