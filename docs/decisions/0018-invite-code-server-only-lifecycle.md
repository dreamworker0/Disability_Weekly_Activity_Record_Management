# ADR-0018: 초대코드는 서버만 만들고, 가입이 권한을 주지 않는다

- **상태**: Accepted
- **날짜**: 2026-08-23 (구현), 2026-09-05 (기록)

## 맥락

초대코드는 이 서비스에서 **가장 강한 단일 자격증명**이다. 코드를 아는 사람은 그 기관의
멤버가 되고, 멤버는 그 기관의 이용자 민감정보(장애유형·활동 내용)에 접근한다.
비밀번호가 아니라 6자리 문자열이고, 기관 안에서 여러 사람에게 공유된다.

그런데 그 생애주기가 클라이언트에 있었고, 세 갈래로 무너졌다.

### 1. 값을 클라이언트가 만들었다 — `Math.random()`

`generateInviteCode()` 가 `Math.random()` 으로 코드를 만들었다. CSPRNG 가 아니라 출력 몇 개로
V8 내부 상태를 복원할 수 있다. Cloud Functions 인스턴스는 재사용되므로 **다른 기관에 발급될
코드를 예측**할 수 있었다.

### 2. 중복 검사가 없었다

같은 코드가 두 기관에 발급될 수 있었다. `joinOrganization` 의 조회는
`where inviteCode == code, status == approved, limit(1)` 이라 **어느 기관이 잡힐지 보장이 없다.**
공격자 없이도 직원이 남의 기관으로 가입했다.

### 3. 기관 admin 이 값을 정할 수 있었다 — 초대코드 스쿼팅

클라이언트가 `updateDoc(org, { inviteCode })` 를 할 수 있었다. 남의 기관 코드와 **같은 값**으로
자기 기관을 덮어쓰면, 그 기관에 가입하려는 직원을 자기 테넌트로 끌어올 수 있다. 그 직원이
등록하는 이용자 민감정보가 공격자 테넌트에 쌓이고, 피해 기관에는 "직원 가입이 안 된다" 로만
보인다.

### 그리고 — 가입이 admin 을 만들어 줬다

`joinOrganization` 이 `hasAdmin ? 'employee' : 'admin'` 이었다. 기관의 유일한 admin 이 탈퇴하면
`onUserDelete` 가 role·organizationId 를 비워 "멤버는 있는데 admin 은 없는" 상태가 된다.
코드를 아는 사람이 자기 users 문서를 `{ organizationId: null, role: 'employee' }` 로 바꿨다가
(rules 가 '기관 나가기' 로 허용한다) 재가입하면 **admin 이 됐다.** 전직 직원·외부인도 동일.

## 결정

### 발급은 서버 한 곳

`functions/src/utils/inviteCode.ts`:

- `generateInviteCodeCandidate` — `crypto.randomInt`(CSPRNG). 길이 6, 혼동 문자 제외 알파벳.
- `allocateInviteCode` — **트랜잭션 안에서** 중복을 확인하고 할당한다.

호출 경로는 셋뿐이다: `approveOrganization`(수동 승인) · `autoApproveOrgApplication`(자동 승인,
[ADR-0015](0015-org-auto-approval-strict-criteria.md)) · `regenerateInviteCode`(재발급).
**클라이언트에는 생성 함수가 더 이상 없다.**

발급 시 `inviteCodeFields()` 로 `inviteCode` 와 `inviteCodeIssuedAt` 을 **항상 함께** 쓴다 —
코드만 갱신되고 시각이 옛 값으로 남으면 직원 관리 화면이 코드 나이를 잘못 알려 준다.
두 필드 모두 `firestore.rules` 에서 테넌트 쓰기가 막혀 있다.

### 가입은 권한을 주지 않는다 — 조건은 "멤버 0명" 하나

`joinOrganization` 이 admin 을 주는 조건은 `membersSnap.empty` 다. 멤버가 0명인 기관의
**첫 가입자**만 admin 이 된다. 가입이 한 번 일어나면 되돌릴 수 없으므로 승격 창이 닫힌다.

**admin 이 없어진 기관이 스스로 복구하지 못하는 것은 의도된 것이다.** superAdmin 이 role 을
지정해 복구하고, 그 가입은 WARNING + Sentry 경고로 남는다.

## 결과

- 코드 예측·중복·스쿼팅 세 경로가 모두 닫혔다.
- 직원 → 관리자 권한 상승 경로가 없어졌다.
- 대가: admin 이 없어진 기관은 플랫폼 개입이 필요하다. 이건 감수한 트레이드오프다 —
  자동 복구를 허용하면 그게 곧 권한 상승 경로가 된다.

## 남은 작업 / 주의

- 이 결정은 [do-not-reintroduce.md](../../.agent/rules/do-not-reintroduce.md) **R13·R14·R15** 로
  박제되어 있다. 경계는 테스트가 고정한다:
  - `functions/src/__tests__/inviteCode.test.ts` — 길이·알파벳·CSPRNG 경로(`Math.random` 스텁)
  - `functions/src/__tests__/joinOrganizationRoleElection.test.ts` — 승격 조건(실제 핸들러 호출, CI 포함)
  - `tests/firestore-rules/organizations.test.ts` — admin 의 `inviteCode` 쓰기 차단
- ⚠️ `joinOrganization.emulator.test.ts` 는 로직을 복제한 **미러**이고 CI 에서 돌지 않는다.
  조건을 바꾸면 **양쪽을 같이** 고쳐야 한다.
- "초대코드를 기관이 직접 정하게 해 달라"(외우기 쉬운 코드 등)는 요청은 이 ADR 의 3번을
  다시 여는 것이다. 필요하면 **서버가 검증하는 별도 별칭** 으로 설계하고, 유일성을
  트랜잭션으로 보장한다.

## 관련

- `functions/src/utils/inviteCode.ts` · `functions/src/api/joinOrganization.ts`
- [role-based-access §2.1](../../.agent/rules/role-based-access.md)
- [ADR-0016](0016-access-revocation-requires-claims-and-token.md) — 반대편(회수)
