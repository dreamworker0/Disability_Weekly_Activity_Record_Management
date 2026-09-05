# ADR-0016: 접근 회수는 claims 삭제 + refresh token 폐기 + Auth disable 세 가지를 함께 한다

- **상태**: Accepted
- **날짜**: 2026-07 (구현), 2026-09-05 (기록)

## 맥락

`firestore.rules` 는 **Custom Claims 만 본다** — `request.auth.token.role` 과
`request.auth.token.orgId`. 이건 의도된 설계다: 규칙 안에서 `get()` 으로 users 문서를 읽으면
모든 요청에 문서 읽기가 한 번씩 붙어 비용과 지연이 커진다.

그 대가로 **`users.status` 는 권한이 아니다.** 규칙은 그 필드를 검사하지 않는다.

여기서 오해하기 쉬운 결론이 나온다: "직원을 비활성화하려면 `status: 'disabled'` 로 바꾸면
된다." 그렇게만 하면 **그 사용자는 기존 토큰으로 계속 접근한다.** ID 토큰은 1시간 유효하고,
refresh token 이 살아 있으면 그 뒤로도 무기한 새 ID 토큰을 받는다. 화면에서는 차단된 것처럼
보이는데(AuthGuard 가 status 를 본다) **데이터 접근은 그대로 열려 있다.**

## 결정

접근 회수는 **세 가지를 함께** 한다. 하나라도 빠지면 회수가 아니다.

| 단계 | 없으면 |
|---|---|
| **Custom Claims 삭제** (`role`·`orgId` 를 비운다) | rules 가 계속 통과시킨다 |
| **refresh token 폐기** (`revokeRefreshTokens`) | 현재 세션이 새 ID 토큰을 계속 받아 간다 |
| **Auth 계정 disable** | 다시 로그인해 새 세션을 만들 수 있다 |

구현은 `functions/src/utils/authRevocation.ts` 의 `revokeUserAccess(uid, { disable: true })`
한 곳으로 모았다. 호출 경로:

- `disableUser` 콜러블 — 관리자가 누르는 **빠른 경로**
- `setCustomClaims` 트리거 — `users.status` 가 회수 상태로 바뀌면 서버가 마저 수행한다
- `reconcileRevokedAccess` 스케줄러(매일 03:20) — 위 둘이 실패한 건을 대조해 메운다

### 정본은 `users.status` 이고, 콜러블은 빠른 경로일 뿐이다

`src/hooks/useEmployeeManager.ts` 는 콜러블을 먼저 부르지만 **실패해도 계속 진행해서**
`users.status` 를 쓴다. 그 쓰기가 트리거를 깨우고, 트리거가 실패해도 야간 대조가 받는다.
그래서 관리자에게 "다시 시도하세요" 라고 요구하지 않는다 — 잠금이 몇 초 늦어질 수 있다는
것만 알린다.

이 설계 때문에 **`firestore.rules` 의 admin 분기에 `statusFieldsUnchanged()` 를 걸 수 없다.**
그걸 걸면 직원 관리의 휴직·퇴사·비활성화가 전부 깨진다.

## 결과

- 회수가 **여러 겹**이라 어느 한 경로가 실패해도 최종적으로 닫힌다.
- 반대로 **복구도 대칭이어야 한다** — `reactivateUser`(기관 admin) 와 `restoreUser`(superAdmin)
  가 Auth re-enable + claims 복원을 함께 한다. 화면에서 상태만 되돌리면 계정이 잠긴 채 남는다.

## 남은 작업 / 주의

- **`status` 를 권한처럼 쓰지 말 것.** 새 규칙을 쓸 때 "비활성 사용자는 못 하게" 를
  `resource.data.status` 로 표현하려는 유혹이 있는데, 그건 claims 기반 설계를 깨고
  규칙에 문서 읽기를 되살린다. 회수는 위 세 단계로 한다.
- **admin 은 superAdmin 계정을 건드릴 수 없다** — `addSuperAdmin` 이 기존 기관 멤버를
  제자리 승격하므로 superAdmin 도 `organizationId` 를 갖는다. 2026-09-05 이전에는 이 가드가
  없어 기관 admin 이 같은 기관 superAdmin 의 접근을 회수할 수 있었다(rules 의 admin 분기 +
  `disableUser` 양쪽). 지금은 `tests/firestore-rules/users.test.ts` 와
  `functions/src/__tests__/disableUserPrivilegeGuard.test.ts` 가 고정한다.
- 회수 경로를 바꿀 때는 `functions/src/__tests__/ensureAccessRevoked.test.ts` ·
  `setCustomClaimsWiring.test.ts` 를 함께 본다. 이 배선의 고장 방식은 "조용한 통과" 다.

## 관련

- `functions/src/utils/authRevocation.ts` · `functions/src/utils/customClaims.ts`
- `functions/src/triggers/setCustomClaims.ts` · `functions/src/scheduler/reconcileRevokedAccess.ts`
- [role-based-access](../../.agent/rules/role-based-access.md) · [firestore-rules](../../.agent/rules/firestore-rules.md)
