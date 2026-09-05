---
name: handle-firebase-auth-stability
description: Firebase 좀비 세션 방지, 403 에러 시 강제 로그아웃 금지 및 인증 상태 관리 가이드 — 토큰 갱신은 src/lib/tokenRefresh.ts 유틸을 경유한다
---

# Firebase 인증 안정성 (Auth Stability) 가이드

이 가이드는 프로젝트 내에서 발생하는 Firebase 인증 관련 무한 리다이렉트(Zombie Session) 및 권한 에러를 안정적으로 처리하기 위한 코딩 패턴을 정의합니다. [AI_RULES.md](../../../AI_RULES.md) Rule 2(안전한 인증 에러 처리)의 실행 가이드입니다.

## 핵심 원칙

1. **강제 로그아웃 금지**: `permission-denied` (403) 에러가 발생했다고 해서 클라이언트 단에서 즉시 로그아웃(`signOut()`) 시키거나 로그인 페이지로 리다이렉트하지 않습니다.
2. **명시적 에러 표시**: 권한 오류 발생 시 Toast 등 UI로 사용자에게 상황을 알리고, 사용자가 직접 새로고침이나 재로그인 액션을 취하도록 유도합니다.
3. **토큰 리프레시 재시도**: 에러 발생 시 강제 토큰 갱신을 먼저 수행합니다. 단, **`getIdToken(true)`를 직접 호출하지 말고** 아래 표준 유틸을 사용합니다.

## 표준 진입점: `src/lib/tokenRefresh.ts`

토큰 강제 갱신의 **유일한 공식 경로**입니다. `src/` 전체에서 `getIdToken(true)` 호출 지점은 이 파일뿐이며, 새 코드도 이 유틸을 import해야 합니다 (직접 호출하면 네트워크 오류 재시도·중복 호출 방지를 우회하게 됨).

```typescript
import { refreshToken, refreshTokenSilently } from '../lib/tokenRefresh';
```

| 함수 | 시그니처 | 동작 |
|------|---------|------|
| `refreshToken` | `(user: User, maxRetries = 3) => Promise<void>` | 강제 갱신. 네트워크 에러(`auth/network-request-failed` 등)만 지수 백오프로 재시도(1s → 2s → 4s, 최대 5s). 비네트워크 에러(`auth/user-disabled` 등)는 즉시 전파. 진행 중인 갱신이 있으면 그 Promise를 재사용(중복 호출 방지). |
| `refreshTokenSilently` | `(user: User) => Promise<void>` | `refreshToken`을 감싸되 실패를 `console.warn`으로만 남기고 삼킴. 초기 로드·Claims 변경 감지 후 "최선 노력" 갱신 등 fire-and-forget 용도. |

실제 사용처 (패턴 참고용):

- `src/hooks/auth/useUserSync.ts` — 인증 상태 동기화 중 permission 에러 시 갱신 후 재시도
- `src/hooks/auth/useVisibilityTokenRefresh.ts` — 탭 재활성화 시 조용한 갱신
- `src/hooks/useAdminDashboardData.ts` — 데이터 로드 실패 시 갱신 후 재시도
- `src/components/auth/InviteCodePage.tsx` — 초대코드 처리 후 Claims 반영 갱신

### 기본 사용 패턴

```typescript
import { auth } from '../lib/firebase';
import { refreshToken } from '../lib/tokenRefresh';

// 갱신 실패 여부에 따라 분기해야 할 때
if (auth.currentUser) {
    try {
        await refreshToken(auth.currentUser);
        // 갱신 성공 → 실패했던 요청을 다시 시도
    } catch {
        // 갱신마저 실패 → 사용자에게 재로그인 액션 안내 (자동 signOut 금지)
    }
}
```

## 에러 핸들러 훅을 새로 만들 때의 패턴 (예시)

> ⚠️ 아래 `useHandleAuthError`는 **현재 코드베이스에 존재하지 않는 예시 코드**입니다.
> 권한 에러를 공통 처리하는 훅이 필요해지면 이렇게 `tokenRefresh` 유틸을 **감싸서** 만듭니다 —
> `getIdToken(true)`를 다시 구현하는 평행 경로를 만들지 마세요.

```typescript
import { auth } from '../lib/firebase';
import { refreshToken } from '../lib/tokenRefresh';
import { useToast } from './useToast';

export const useHandleAuthError = () => {
  const { showToast } = useToast();

  return async (error: unknown) => {
    const err = error as { code?: string; message?: string };
    const isPermissionDenied =
      err?.code === 'permission-denied' ||
      err?.message?.includes('Missing or insufficient permissions');

    if (!isPermissionDenied) {
      showToast('오류가 발생했습니다.', 'error');
      return;
    }

    console.error('Permission denied error detected:', error);

    if (auth.currentUser) {
      try {
        await refreshToken(auth.currentUser); // 표준 유틸 — 재시도·중복 방지 내장
        showToast('인증 정보가 갱신되었습니다. 다시 시도해 주세요.', 'info');
      } catch (tokenError) {
        console.error('토큰 갱신 실패:', tokenError);
        showToast('세션이 만료되었습니다. 다시 로그인해 주세요.', 'error');
      }
    } else {
      showToast('로그인이 필요한 서비스입니다.', 'info');
    }
  };
};
```

### onSnapshot 에러 콜백에 연결하기

```typescript
// ⛔ 잘못된 패턴 — useEffect 내부에서 훅 직접 호출 (React Hook 규칙 위반)
// useEffect(() => {
//   const handleError = useHandleAuthError();  // ❌ 훅 안에서 훅 호출 불가
// }, []);

// ✅ 올바른 패턴 — 컴포넌트 레벨에서 훅을 먼저 생성한 후 useEffect 안에서 사용
function ActivityList({ orgId }: { orgId: string }) {
  const handleError = useHandleAuthError(); // 컴포넌트 레벨에서 호출

  useEffect(() => {
    const q = query(/* ... */);
    const unsubscribe = onSnapshot(q,
      (snapshot) => {
        // 데이터 처리 로직...
      },
      (error) => {
        // 임의 리다이렉트를 지양하고 에러 핸들러에 위임
        handleError(error);
      }
    );
    return () => unsubscribe();
  }, [orgId, handleError]); // handleError를 의존성 배열에 포함
}
```

## 에이전트 지침

- 데이터 패칭 코드를 작성하거나 수정할 때, **절대 에러 블록 내에서 `window.location.href = '/login'` 등 강제 이동 로직을 삽입하지 마세요.**
- 인증 및 권한 에러는 상태(state)로 관리하여 컴포넌트가 적절한 Fallback UI를 렌더링하도록 작성하세요.
- 토큰 갱신 코드를 새로 작성해야 한다면 먼저 `src/lib/tokenRefresh.ts`를 읽고 그 유틸을 사용하세요. `getIdToken(true)` 직접 호출을 추가하는 diff는 잘못된 것입니다.

## callable 호출은 `callWithTokenRefresh` 로 (2026-09-02)

`src/lib/callable.ts` 의 `callWithTokenRefresh(name, data, options?)` 는 `httpsCallable` 을 감싸,
로그인 상태에서 `functions/unauthenticated` 가 오면 `refreshToken` 으로 갱신한 뒤 **한 번만** 다시 부른다.

- **왜**: Auth SDK 는 토큰 만료를 기기 시계로 판정한다. 시계가 뒤로 밀린 기기(또는 잠자기에서 깬 탭)는
  서버 기준으로 만료된 토큰을 유효하다고 믿고 보내고, 서버는 `auth/id-token-expired` 로 거부한다.
  Firestore 는 스트림이 끊기면 스스로 갱신·재연결하지만 callable 은 한 번 거부되면 끝이다.
  실사례: 직원 '오늘' 화면의 `listOrgMembers` 가 `FirebaseError: Unauthenticated` 로 Sentry 에 올라왔다.
- **적용 범위**: 프런트의 callable 호출은 **전부** 이 유틸을 지난다(2026-09-02 일괄 전환).
  `src/lib/callable.ts` 와 `src/lib/firebase.ts` 밖에서 `httpsCallable` 을 직접 부르는 코드는 없어야 하며,
  `grep -rn httpsCallable src` 가 그 두 파일만 내놓는지로 확인한다. 새 callable 호출도 이 유틸을 쓴다.
- **발송·결제 호출부**: "발송 요청 자동 재시도 금지"([cloud-functions §5](../../rules/cloud-functions.md))와
  충돌하지 않는다 — `unauthenticated` 는 콜러블 게이트웨이가 **핸들러를 부르기 전에** 내는 거부라,
  다시 부를 때 이미 발송·승인된 것이 없다. 알림톡·`confirmPayment` 호출부에 그 근거를 주석으로 남겼다.
- **하지 않는 것**: 로그아웃과 겹친 거부(currentUser 없음)는 재시도하지 않고 원래 오류를 던진다 —
  호출부의 "예상된 취소" 처리(info 로그)를 유지하기 위해서다. 갱신 실패도 원래 오류를 던진다.

## 검증

```bash
npm run type-check && npx vitest run src/__tests__/lib/callable
npm run test:e2e:emulator   # 실제 Auth·rules 로 로그인·역할 리다이렉트 확인
grep -rn "httpsCallable" src   # 유틸 두 파일만 나와야 한다
```

마지막 grep 이 핵심이다 — 새 callable 호출부가 유틸을 우회하면 만료 토큰 재시도가 빠지고,
그 사실이 **정상 동작으로 보인다**(토큰이 살아 있는 동안은 잘 된다).
