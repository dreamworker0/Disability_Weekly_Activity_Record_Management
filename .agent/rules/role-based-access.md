# 역할 기반 접근 권한 (RBAC) 검증 원칙

장애인활동지원앱은 시스템 관리자부터 일반 기관직원(활동지원사)까지 섞여 있는 멀티테넌트(Multi-tenant) 성격의 앱입니다. 
보안과 UX 혼동을 막기 위해 모든 개발과 에이전트의 작업 시 다음 원칙을 따르세요.

## 핵심 규칙

### 1. 클라이언트(React) 상 노출 분리
- **시스템 관리자 (Role: `superAdmin`)**: 플랫폼 전체 기관 관리, 승인 대시보드 접근 활성화 등 전체 시스템 권한 UI 렌더링.
- **기관 관리자 (Role: `admin`)**: 소속 기관의 당사자 관리, 직원 매칭, 전체 직원 활동 내역 열람 등의 버튼이 렌더링되어야 합니다.
- **기관 직원 (Role: `employee`)**: 관리자 페이지 진입 버튼, 타 기관 정보, 타 직원의 기록 내역, 기관 설정 변경 탭 등은 보이지 않아야(hidden) 합니다. 화면에는 자신이 배정된 당사자와 본인의 계획/기록만 보여줍니다 — 다만 **이것은 화면 범위이고, 데이터 계층의 격리 단위는 기관입니다**(§1.3).
- 컴포넌트 레벨에서는 `useAuth` 훅 등에서 권한 상태를 받아 **조건부 렌더링** (`{isAdmin && <AdminButton />}`) 으로 접근을 막습니다.

#### 1.1 직원 메뉴 위임(`employeeMenuPermissions`)의 `read` — 알려진 미완 지점

기관 admin은 직원에게 관리자 메뉴를 `'read'` 또는 `'write'` 로 위임할 수 있고(`useEmployeeMenuPermissions`),
위임받은 직원은 실제로 `/admin/*` 라우트에 진입한다. 그런데 **`read` 로 위임된 화면도 편집 UI가
그대로 렌더된다** — 위임 가능 화면 11개에 변경 컨트롤이 약 200곳이라 일괄 게이팅이 되어 있지 않다.

- 현재 방어: `AdminLayout` 이 화면 상단에 **읽기 전용 배너**를 띄워 *작업 전에* 알린다
  (`findMenuByPath` 로 현재 메뉴 판정). 저장 자체는 `firestore.rules` 가 막는다 —
  **안전성 문제는 아니고 UX 문제**다(입력을 다 한 뒤 permission-denied 를 만나는 헛일).
  단 `viewOnly` 로 표시된 조회 전용 화면(대시보드·통계)에는 띄우지 않는다 — 입력할 것이
  없는 화면에 "저장되지 않습니다"는 근거 없는 경고다. 그 화면에 쓰기가 생기면 플래그를 지운다.
- **2026-07-30 실측 결과, 컨트롤 비활성화는 착수하지 않았다.** 운영 6개 기관 중 `read` 위임은
  1곳(대시보드·통계)뿐이고, 편집 화면이 위임된 곳은 전부 `write` 였다 — 즉 게이팅해도
  혜택받는 사용자가 없다. 재측정: `npx tsx scripts/diagnose-readonly-delegation.ts`.
- 나중에 필요해지면 **진입점(추가·저장·삭제 버튼)만** 막으면 된다. 모달 내부 컨트롤은
  진입점이 막히면 도달하지 않으므로 200곳을 전부 손댈 필요가 없다.
  예: `ClassMatchingManager` → 상세 패널의 수정(연필) 버튼을 `getPermission('beneficiaries') === 'write'`
  로 게이팅(그 문서의 쓰기 권한 기준이 rules 와 동일해야 한다).

#### 1.2 `users` 컬렉션은 직원이 못 읽는다 — 멤버 목록은 `getOrgMemberDirectory`

`firestore.rules` 의 `match /users/{userId}` 읽기는 **본인 · 같은 기관 admin · superAdmin** 뿐이다
(2026-06-26 보안 조치 — 활동지원사가 동료 전원의 이메일·전화를 SDK 로 열람할 수 있었다).

그런데 위 1.1처럼 **직원도 위임을 받아 `/admin/*` 화면에 들어온다**. 그 화면들은 담당자 이름·선택
목록이 있어야 동작하므로, users 전체 조회(`getOrganizationMembers`)를 그대로 호출하면 직원 세션에서
`permission-denied` 가 나고 — 그 하나가 화면 전체 페칭(`Promise.all`)을 무너뜨려 **빈 화면 + 토스트**가
된다. 실제로 활동계획·활동기록·반별 매칭 화면이 이 상태로 기관에 나갔다(2026-08 제보).

- **멤버 목록이 필요하면 `getOrgMemberDirectory(orgId)` 를 쓴다** (`src/lib/firestore/users.ts`).
  토큰 claims 의 role 을 보고 admin/superAdmin 은 users 직접 조회, 그 외는 `listOrgMembers`
  callable 로 **연락처를 뺀 로스터**(id·uid·name·role·status·disabledAt)를 받는다.
  `fetchMonthlyOrgData({ members: true })` 는 이미 이 경로를 탄다.
- **`getOrganizationMembers` 직접 호출은 `alwaysAdminOnly` 화면에서만** — 직원 관리·접속기록 등
  위임 불가 메뉴다(`adminMenuRegistry`). 위임 가능한 메뉴에서 쓰면 위 장애가 재현된다.
- `listOrgMembers` 응답에 **email·phone·fcmToken 을 추가하지 않는다** — 그 필드를 빼는 것이
  이 함수의 존재 이유다. 회귀 방지 테스트: `functions/src/__tests__/listOrgMembers.test.ts`.
- 규칙을 넓히는 방향(직원에게 users read 허용)은 위 보안 조치를 되돌리는 것이므로 택하지 않는다.
- **같은 정보가 다른 컬렉션에 복사돼 있으면 거기도 같이 막는다.** `organizations/{orgId}/employeeStatusLogs`
  에 대상 직원·처리자 이메일과 퇴사·휴직 사유가 들어 있는데 read 가 `isOrgMember` 라 위 조치의
  우회 경로였다(2026-10-17 감사) → `isOrgAdmin || isSuperAdmin` 으로 좁혔다. `preRegistered` 도 같은 이유로 admin 전용이다.

#### 1.3 이용자 데이터의 격리 단위는 **기관**이다 — 직원별 배정이 아니다 (결정, 2026-08-14)

`firestore.rules` 에서 `beneficiaries`·`activityRecords`·`activityPlans`·
`beneficiaryMonthlyActivities`·`groups`·`classMatchings` 의 read 는 모두 `isOrgMember(orgId)` 다.
즉 **활동지원사도 기관 전체 이용자를 읽을 수 있다** — 배정 여부와 무관하다. 화면이 배정된
이용자만 보여주는 것은 UI 범위이고, 콘솔에서 SDK 로 직접 조회하면 기관 전체가 나온다.

이건 누락이 아니라 **의도된 설계**다. 보안 감사(2026-08-14)에서 §1 문구와 rules 가 어긋난다는
지적이 나와 여기서 확정한다.

- **왜 기관 단위인가** — 이 업무의 배정은 월 단위로 바뀌고(반별 매칭 `classMatchings` 는
  `yearMonth` 스코프), 대체근무·교대·휴직 대체가 상시 발생한다. 오늘 남의 반을 대신 들어간
  지원사가 그 이용자의 특이사항·복약 정보를 못 읽으면 현장에서 서비스가 멈춘다.
  employee 화면(`ActivityPlanTab`·`ActivityRecordTab`)이 `getBeneficiaries(orgId)` 로
  기관 전체 목록을 받는 것도 이 때문이다.
- **사후 통제로 받는다** — 열람·다운로드·인쇄는 접속기록(`accessLogs`)에 남고 기관 admin 이
  점검한다(ADR-0006 · `docs/decisions/0006-personal-data-audit-logging.md`).
  사전 차단 대신 **누가 무엇을 열었는지 남기는 쪽**을 택했다.
- **§1.2(`users`)와 다른 이유** — 동료의 이메일·전화는 활동지원사의 업무에 아예 필요 없어서
  좁혔다. 이용자 정보는 그 반대로 **업무 대상 그 자체**다. 두 판단은 같은 원칙(최소권한)의
  다른 적용이지 모순이 아니다.

**되돌리려면(배정 기반으로 좁히려면) 이만큼이 필요하다** — rules 한 줄로 안 된다.
`classMatchings`(월별 반↔담당인력) → `groups`(반↔이용자) 는 다중 홉이고 월 스코프라
규칙에서 직접 못 탄다. 이용자 문서에 담당자 UID 를 비정규화하고, 매칭·반 편성 변경마다
동기화하는 트리거와 기존 데이터 백필 마이그레이션이 함께 있어야 하며, 위 employee 화면 2곳도
고쳐야 한다. 월 중 담당 변경·대체근무에서 화면이 비는 회귀가 쉽게 난다.
**그래서 지금 좁히지 않는다.** 좁히자는 요구가 생기면 이 문단이 착수 범위다.

#### 1.4 superAdmin 은 기관 업무 데이터를 **읽지 않는다** (결정, 2026-10-17)

`beneficiaries`(+`hourHistories`)·`beneficiaryMonthlyActivities`·`groups`·`classMatchings`·`programs`·
`activityPlans`·`activityRecords`·`voucherPayments`·`substituteStaff` 의 read 에는 `isSuperAdmin()` 이 없다.

- **왜** — superAdmin 화면(기관 관리·대시보드·피드백·운영자 관리)은 이 데이터를 조회하지 않는다.
  읽기를 열어 두면 플랫폼 운영자 토큰 하나로 전 기관 이용자의 장애유형·특이사항·활동 서술을 SDK 로
  읽을 수 있고, 그 조회는 어느 기관의 접속기록에도 남지 않는다. 기능이 쓰지 않는 권한은 닫는다.
- **테스트 모드는 그대로다** — `addSuperAdmin` 이 기관 멤버를 제자리 승격하므로 superAdmin claims 에
  자기 `orgId` 가 있고, `isOrgMember` 로 **자기 기관** 데이터는 계속 읽힌다. 다른 기관은 안 된다.
- **서버·백업·스크립트는 무관하다** — Admin SDK 는 규칙을 우회한다. 장애 대응으로 기관 데이터를 봐야
  하면 `scripts/` 의 Admin SDK 경로를 쓴다(앱 화면으로는 볼 수 없다).
- **쓰기의 `isSuperAdmin()`(`canWriteMenu` 포함)은 이번 결정 범위가 아니다** — 그대로 남아 있다.
- 기관 설정 서브컬렉션(`scheduleSettings`·`customHolidays` 등)·`billingSnapshots`·`users`·`notifications`·
  `feedbacks` 는 운영 화면이 쓰므로 superAdmin read 를 유지한다. 그 화면의 열람은 접속기록에 남긴다
  (ADR-0006 T2).
- 고정: `tests/firestore-rules/superAdminBusinessRead.test.ts`. 새 업무 컬렉션을 추가할 때도
  read 에 `isSuperAdmin()` 을 넣지 않는다([firestore-rules §3](firestore-rules.md)).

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

#### 2.1 admin 은 **멤버 0명인 기관의 첫 가입자**에게만 자동 부여된다 (결정, 2026-08-23)

`joinOrganization` 의 admin 자동 선출 조건은 `membersSnap.empty` 다. "이 기관에 `role == 'admin'`
문서가 없으면 admin" 이던 예전 조건은 **직원 → 관리자 권한 상승 경로**였다:

1. 기관의 유일한 admin 이 계정을 탈퇴하면 익명화 작업(`anonymizeDeletedAuthUsers`, 예전 `onUserDelete`)이 그 문서의 `role`·`organizationId` 를
   `null` 로 비운다 → **멤버는 있는데 admin 은 없는** 상태가 생긴다.
2. 초대코드를 아는 사람이 자기 `users` 문서를 `{ organizationId: null, role: 'employee' }` 로
   바꾼다 (`firestore.rules` 가 '기관 나가기'로 허용하는 경로이고, 프로젝트 자체 테스트
   `tests/firestore-rules/users.test.ts` 가 이 동작을 고정한다).
3. 그 코드로 다시 가입하면 `hasAdmin` 이 false 라서 **admin 이 됐다.** 전직 직원·코드를 아는
   외부인에게도 똑같이 열려 있었고, admin 은 기관의 모든 이용자 민감정보와 직원 연락처를
   읽고 쓸 수 있다.

**운영**: 그래서 admin 이 없어진 기관은 스스로 관리자를 되찾지 못한다 — 의도된 것이다.
`superAdmin` 이 `users` 문서의 `role` 을 지정해 복구한다(rules 상 superAdmin 은 모든 users 를
수정할 수 있다). 그런 가입이 일어나면 `joinOrganization` 이 Cloud Logging `WARNING` +
Sentry 경고를 남기므로, 기관이 문의하기 전에 발견할 수 있다.

**되돌리지 말 것** → [do-not-reintroduce R14](do-not-reintroduce.md).

### 3. 방어적 코딩 (Defensive Coding)
- '권한이 없는 유저'가 해당 권한이 필요한 페이지 진입(직접 URL 타격 등) 시 에러 화면에서 무한 루프에 빠지거나 멈추지 않아야 합니다. 라우터 가드는 `src/components/auth/AuthGuard.tsx`가 담당합니다 — `App.tsx`에서 각 라우트를 `<AuthGuard allowedRoles={[...]}>`로 감싸며, 허용되지 않은 역할은 자신의 역할 대시보드(`/super-admin`·`/admin`·`/employee`)로 `<Navigate replace>` 처리됩니다. 비활성 계정·기관 삭제 등 차단 상태는 `BlockedScreen`으로 안내합니다.
- **라우트 진입 가드의 리다이렉트 ≠ 에러 catch의 리다이렉트** — 두 상황을 구분해야 합니다 ([AI_RULES.md](../../AI_RULES.md) Rule 2):
  - **라우트 진입 가드** (AuthGuard 렌더 시점): 권한 없는 URL 진입을 자기 대시보드로 돌려보내는 것은 정상적인 **내비게이션 제어**이며 허용됩니다.
  - **API/Firestore 에러 catch 블록** (`permission-denied`/401/403): 자동 리다이렉트·`signOut()` **금지**. 먼저 `getIdToken(true)`로 토큰 갱신을 시도하고, 실패하면 Toast로 안내한 뒤 사용자의 명시적 액션을 기다립니다. 상세: [handle-firebase-auth-stability 스킬](../skills/handle-firebase-auth-stability/SKILL.md)
