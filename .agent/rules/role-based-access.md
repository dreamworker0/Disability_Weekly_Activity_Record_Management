# 역할 기반 접근 권한 (RBAC) 검증 원칙

장애인활동지원앱은 시스템 관리자부터 일반 기관직원(활동지원사)까지 섞여 있는 멀티테넌트(Multi-tenant) 성격의 앱입니다. 
보안과 UX 혼동을 막기 위해 모든 개발과 에이전트의 작업 시 다음 원칙을 따르세요.

## 핵심 규칙

### 1. 클라이언트(React) 상 노출 분리
- **시스템 관리자 (Role: `superAdmin`)**: 플랫폼 전체 기관 관리, 승인 대시보드 접근 활성화 등 전체 시스템 권한 UI 렌더링.
- **기관 관리자 (Role: `admin`)**: 소속 기관의 당사자 관리, 직원 매칭, 전체 직원 활동 내역 열람 등의 버튼이 렌더링되어야 합니다.
- **기관 직원 (Role: `employee`)**: 관리자 페이지 진입 버튼, 타 기관 정보, 타 직원의 기록 내역, 기관 설정 변경 탭 등은 보이지 않아야(hidden) 합니다. 자신이 배정된 당사자 목록과 본인의 계획/기록만 접근 가능해야 합니다.
- 컴포넌트 레벨에서는 `useAuth` 훅 등에서 권한 상태를 받아 **조건부 렌더링** (`{isAdmin && <AdminButton />}`) 으로 접근을 막습니다.

### 2. 백엔드(Firestore / Functions) 상 권한 검증 필수
- **프론트에서 버튼을 가렸다고 안전한 것이 아닙니다.** 누군가 API나 브라우저 콘솔에서 우회 요청할 수 있으므로, **Firebase Security Rules**와 **Cloud Functions** 내부 로직에서는 요청자의 Role과 `organizationId`를 반드시 재확인해야 합니다.
- Cloud Function 코드 예시 (2nd gen `onCall` — `request.auth` 사용, v1의 `context.auth` 아님):
  ```typescript
  import { onCall, HttpsError } from "firebase-functions/v2/https";

  export const someAdminAction = onCall({ region: "asia-northeast3" }, async (request) => {
      if (!request.auth) throw new HttpsError("unauthenticated", "인증이 필요합니다.");
      if (request.auth.token.role !== "admin" && request.auth.token.role !== "superAdmin") {
          throw new HttpsError("permission-denied", "관리자만 접근할 수 있습니다.");
      }
      // ...
  });
  ```
  (`role`/`orgId` Custom Claims는 `functions/src/triggers/setCustomClaims.ts`가 users 문서와 동기화한다.)

### 3. 방어적 코딩 (Defensive Coding)
- '권한이 없는 유저'가 해당 권한이 필요한 페이지 진입(직접 URL 타격 등) 시 에러 화면에서 무한 루프에 빠지거나 멈추지 않아야 합니다. 라우터 가드는 `src/components/auth/AuthGuard.tsx`가 담당합니다 — `App.tsx`에서 각 라우트를 `<AuthGuard allowedRoles={[...]}>`로 감싸며, 허용되지 않은 역할은 자신의 역할 대시보드(`/super-admin`·`/admin`·`/employee`)로 `<Navigate replace>` 처리됩니다. 비활성 계정·기관 삭제 등 차단 상태는 `BlockedScreen`으로 안내합니다.
- **라우트 진입 가드의 리다이렉트 ≠ 에러 catch의 리다이렉트** — 두 상황을 구분해야 합니다 ([AI_RULES.md](../../AI_RULES.md) Rule 2):
  - **라우트 진입 가드** (AuthGuard 렌더 시점): 권한 없는 URL 진입을 자기 대시보드로 돌려보내는 것은 정상적인 **내비게이션 제어**이며 허용됩니다.
  - **API/Firestore 에러 catch 블록** (`permission-denied`/401/403): 자동 리다이렉트·`signOut()` **금지**. 먼저 `getIdToken(true)`로 토큰 갱신을 시도하고, 실패하면 Toast로 안내한 뒤 사용자의 명시적 액션을 기다립니다. 상세: [handle-firebase-auth-stability 스킬](../skills/handle-firebase-auth-stability/SKILL.md)
