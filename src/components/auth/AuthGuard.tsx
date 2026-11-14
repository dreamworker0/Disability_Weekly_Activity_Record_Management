import { ReactNode, useEffect, useMemo } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { SA_TEST_ROLE_KEY } from '../../config/sessionKeys';
import { updateUser } from '../../lib/firestore/users';
import { logout } from '../../lib/auth';
import { logger } from '../../lib/logger';
import { recordAccessDenied, type AccessDenyReason } from '../../lib/auditSession';
import { useAppCheckBlocked } from '../../hooks/useAppCheckBlocked';
import { useConfirm } from '../../hooks/useConfirm';
import { useToast } from '../../hooks/useToast';
import AppCheckBlockedScreen from './AppCheckBlockedScreen';

/** 비활성화/기관 삭제 등 차단 상태 공통 화면 */
export function BlockedScreen({ emoji, title, description, uid, denyReason }: {
  emoji: string;
  title: string;
  description: ReactNode;
  uid: string;
  /** 접속기록에 남길 거부 사유 (법정 기록 — ADR-0006 Phase 3) */
  denyReason: AccessDenyReason;
}) {
  // 인증은 통과했는데 서비스가 막은 접속이다. 반복되면 계정 도용 시도를 의심할 근거가 된다.
  useEffect(() => {
    recordAccessDenied(denyReason);
  }, [denyReason]);

  const { confirm } = useConfirm();
  const { showToast } = useToast();

  // 소속을 끊는 되돌릴 수 없는 동작이다 — 비활성 계정은 관리자가 다시 켜 줄 수도 있으므로
  // 누르자마자 실행하지 않고 결과를 먼저 보여 준다.
  const handleTransferOrg = async () => {
    const ok = await confirm({
      title: '현재 기관에서 나갈까요?',
      message: '기관 소속이 해제되어 이전 기관의 정보에 다시 접근할 수 없습니다. 같은 기관으로 돌아가려면 새 초대 코드가 필요합니다.',
      confirmText: '기관에서 나가기',
      confirmColor: 'danger',
    });
    if (!ok) return;
    try {
      await updateUser(uid, {
        status: 'active',
        organizationId: null,
        role: 'employee',
        disabledAt: null,
      });
    } catch (err) {
      logger.error('기관 이동 실패:', err);
      showToast('기관에서 나가지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.', 'error');
    }
  };
  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-950 flex items-center justify-center p-4">
      <div className="glass-card max-w-md w-full p-8 text-center">
        <div className="text-5xl mb-4" aria-hidden="true">{emoji}</div>
        <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-2">{title}</h1>
        <p className="text-surface-500 dark:text-surface-400 text-sm mb-6">{description}</p>
        <div className="space-y-3">
          <button onClick={handleTransferOrg} className="btn-primary w-full">
            다른 기관으로 가입
          </button>
          <button
            onClick={() => { logout(); }}
            className="btn-ghost w-full text-surface-500"
          >
            로그아웃
          </button>
        </div>
      </div>
    </div>
  );
}

interface AuthGuardProps {
  children: ReactNode;
  requireAuth?: boolean;
  requireGuest?: boolean;
  allowedRoles?: Array<'employee' | 'admin' | 'superAdmin'>;
  requireOrgSetup?: boolean;
}

export function AuthGuard({
  children,
  requireAuth = false,
  requireGuest = false,
  allowedRoles,
  requireOrgSetup = false,
}: AuthGuardProps) {
  const { user, userData, isSuperAdmin, orgDeleted } = useAuth();
  const saTestRole = useMemo(() => (isSuperAdmin ? localStorage.getItem(SA_TEST_ROLE_KEY) : null), [isSuperAdmin]);
  const appCheckBlocked = useAppCheckBlocked();

  // 1. 비로그인 상태 가드 (Guest 전용 라우트 접근 시 대시보드로 이동)
  if (requireGuest && user) {
    let effectiveRole = userData?.role;
    if (isSuperAdmin && saTestRole) {
      if (saTestRole === 'admin') effectiveRole = 'admin';
      else if (saTestRole === 'employee') effectiveRole = 'employee';
    }

    if (effectiveRole === 'superAdmin') return <Navigate to="/super-admin" replace />;
    if (effectiveRole === 'admin') return <Navigate to="/admin" replace />;
    if (effectiveRole === 'employee') return <Navigate to="/employee" replace />;
    return <Navigate to="/invite" replace />;
  }

  // 2. 로그인 필요 가드
  if (requireAuth && !user) {
    return <Navigate to="/login" replace />;
  }

  if (!requireAuth && !user) {
    return <>{children}</>;
  }

  // App Check 가 막혀 사용자 문서를 못 읽은 것은 "신규가입(기관 미소속)"이 아니다.
  // 아래 분기로 흘려보내면 이미 소속된 직원을 /invite 로 보내 초대코드 가입을 다시 시킨다
  // (2026-10-05 실사례 — 배경: lib/appCheckStatus.ts). 원인 안내 화면을 대신 보여 준다.
  if (requireAuth && user && !userData && appCheckBlocked) {
    return <AppCheckBlockedScreen />;
  }

  if (requireAuth && user && !userData) {
    // 유저 데이터 로딩을 아직 못한 것이 아니라 실제로 없는 경우 (신규가입)
    // superAdmin은 기관 소속 없이도 접근 가능하므로 invite로 보내지 않음
    if (isSuperAdmin) {
      return <Navigate to="/super-admin" replace />;
    }
    if (requireOrgSetup) {
      return <Navigate to="/invite" replace />;
    }
  }

  // 3. 차단된 사용자 (disabled · resigned)
  //    'resigned'(퇴사)는 UI 문구부터 "로그인 불가"인데 이 검사에서 빠져 있었다. 차단의 본체는
  //    Auth 계정 disable + claims 회수(disableUser)지만, 그 호출이 실패한 경우 여기가 유일한
  //    가시 방어선이다. 'on_leave'(휴직)는 로그인 가능 상태이므로 포함하지 않는다.
  if (userData?.status === 'disabled' || userData?.status === 'resigned') {
    const resigned = userData.status === 'resigned';
    return (
      <BlockedScreen
        emoji="🔒"
        title={resigned ? '퇴사 처리된 계정입니다' : '계정이 비활성화되었습니다'}
        description={resigned
          ? <>퇴사 처리되어 기관 정보에 접근할 수 없습니다.<br />다른 기관의 초대 코드로 새로 가입할 수 있습니다.</>
          : <>기관 관리자에 의해 계정이 비활성화되었습니다.<br />관리자가 다시 활성화하면 이용하실 수 있습니다.</>}
        uid={user!.uid}
        denyReason="inactive"
      />
    );
  }

  // 4. 기관 삭제됨
  if (orgDeleted) {
    return (
      <BlockedScreen
        emoji="🏢"
        title="기관이 삭제되었습니다"
        description={<>소속 기관이 관리자에 의해 삭제되었습니다.<br />다른 기관의 초대 코드로 새로 가입할 수 있습니다.</>}
        uid={user!.uid}
        denyReason="orgDeleted"
      />
    );
  }

  // 5. 기관 셋업 파악 (기관 소속 전)
  if (requireOrgSetup && userData) {
    if (!userData.organizationId && !isSuperAdmin) {
      return <Navigate to="/invite" replace />;
    }
    if (userData.role === 'admin' && userData.organizationStatus === 'pending') {
      return <Navigate to="/pending" replace />;
    }
  }

  // 6. Role 권한 파악
  if (allowedRoles && userData) {
    // 슈퍼관리자 테스트 모드 적용
    let effectiveRole = userData.role;
    if (isSuperAdmin) {
      if (saTestRole === 'admin') effectiveRole = 'admin';
      else if (saTestRole === 'employee') effectiveRole = 'employee';
      else effectiveRole = 'superAdmin';
    }

    if (!allowedRoles.includes(effectiveRole)) {
      // 권한 없음 → 자신의 대시보드로 리다이렉트
      if (effectiveRole === 'superAdmin') return <Navigate to="/super-admin" replace />;
      if (effectiveRole === 'admin') return <Navigate to="/admin" replace />;
      return <Navigate to="/employee" replace />;
    }
  }

  return <>{children}</>;
}
