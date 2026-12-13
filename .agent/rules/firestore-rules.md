---
description: Firestore & Storage 보안 규칙 수정 가이드. firestore.rules 또는 storage.rules를 수정할 때 반드시 참고한다.
---

# 🔒 Firestore & Storage 보안 규칙 가이드

이 문서는 `firestore.rules`와 `storage.rules`를 수정할 때 따라야 할 규칙이다.
**문서보다 실제 파일이 우선이다** — 규칙을 추가하기 전에 반드시 `firestore.rules` 현재 내용을 읽고 기존 패턴을 따른다.

---

## 1. Custom Claims 기반 권한 체계

권한 검증은 Firestore `users` 문서 조회가 아니라 **Auth Custom Claims**(`request.auth.token.role`, `request.auth.token.orgId`)로 수행한다. `get()` 호출 없이 평가되므로 빠르고 읽기 비용이 없다.

- Claims는 Cloud Functions에서 설정된다: `functions/src/triggers/setCustomClaims.ts`(users 문서 변경 트리거)와 `functions/src/api/joinOrganization.ts`(기관 가입 시).
- Claims 변경은 토큰 재발급 전까지 반영되지 않는다 — 클라이언트에서 `getIdToken(true)` 갱신이 필요할 수 있다.

### 1.1 헬퍼 함수 (firestore.rules 상단에 정의)

현재 정의된 헬퍼 함수들을 **우선 재사용**한다:

| 함수 | 용도 |
|------|------|
| `isSignedIn()` | 로그인 여부 (`request.auth != null`) |
| `isSuperAdmin()` | `request.auth.token.role == 'superAdmin'` |
| `isOrgMember(orgId)` | `orgId is string && orgId.size() > 0 && request.auth.token.orgId == orgId` — 해당 기관 소속 여부. 기관 번호가 비어 있으면 늘 false 다(기관 없는 사용자끼리 `null == null` 로 같은 기관이 되던 문제, 2026-12 보안 점검 12번) |
| `isOrgAdmin(orgId)` | 해당 기관 소속 + `role == 'admin'` |
| `isOwner(uid)` | 자신의 문서 여부 (`request.auth.uid == uid`) |
| `userOrgId()` | 현재 사용자의 orgId claim |
| `getOrgEmployeePerms(orgId)` | 기관 문서의 `employeeMenuPermissions` 맵 조회 (**get() 1회 비용**) |
| `employeeMenuRead(orgId, menuKey)` | 직원에게 해당 메뉴 read 이상 위임됐는지 |
| `employeeMenuWrite(orgId, menuKey)` | 직원에게 해당 메뉴 write 위임됐는지 |
| `canWriteMenu(orgId, menuKey)` | `isOrgAdmin() \|\| isSuperAdmin() \|\| employeeMenuWrite()` — **기관 데이터 쓰기 규칙의 표준 진입점** |
| `orgFieldUnchanged(field)` | update 시 org 격리 필드가 변경되지 않았는지 |

### 1.2 직원 메뉴 위임 (employeeMenuPermissions)

`organizations/{orgId}.employeeMenuPermissions: { [menuKey]: 'read' | 'write' }` 맵으로 기관 admin이 employee에게 메뉴별 쓰기 권한을 위임한다. `canWriteMenu(orgId, menuKey)`가 admin/superAdmin fast-path를 먼저 타므로, get() 비용은 employee 요청에서만 발생한다. 기존 menuKey(`beneficiaries`, `activityRecords`, `activityPlans`, `programs`, `vouchers`, `classMatching`, `monthlyActivityReport`, `dailyPlanTemplates` 등)를 재사용하고, 새 메뉴를 만들 때만 키를 추가한다.

**한 문서를 두 메뉴가 공유할 때 — 필드 범위 위임**: 두 번째 메뉴에는 그 메뉴가 실제로 편집하는 필드만 열어 준다. `affectedKeys().hasOnly([...])`(update)와 `keys().hasOnly([...])`(create)를 조합한다. 식별 필드를 같은 값으로 다시 써도 `affectedKeys()`에는 들어오지 않으므로, merge 저장하는 앱 코드와 그대로 맞는다.

```javascript
// 예: beneficiaryMonthlyActivities — '이용자 관리'는 전체, '반별 매칭'은 계획틀 배정만
allow update: if (canWriteMenu(resource.data.orgId, 'beneficiaries')
                  || (canWriteMenu(resource.data.orgId, 'classMatching')
                      && request.resource.data.diff(resource.data).affectedKeys()
                           .hasOnly(['dailyPlanTemplateId', 'updatedAt'])))
              && orgFieldUnchanged('orgId');
```

정산·금액에 영향을 주는 필드(예: `cityHoursEnabled`)를 부수 메뉴에 열지 않으려면 이 방식을 쓴다. 반대로 컬렉션 전체를 두 메뉴에 여는 단순한 형태는 `groups` 규칙이 선례다. 어느 쪽이든 **UI에서도 같은 기준으로 컨트롤을 감춰야** 저장에서 막다른 실패(permission-denied)가 나지 않는다.

**필드만 지우면 껍데기가 남는 경우 — 삭제도 같은 범위로 연다**: 부수 메뉴가 자기 필드를 지우고 나면 식별 필드만 남은 빈 문서가 되는데, 그 껍데기가 이용자 삭제를 막는 원인이 됐다(ADR-0013 §8). 그래서 `beneficiaryMonthlyActivities` 는 해제 시 필드만 비우지 않고 문서째 지우고, 규칙도 **"부수 메뉴의 필드 말고는 아무 내용도 없는 문서"**만 그 메뉴에 열어 준다(`templateOnlyDoc()`). 그 사람은 이미 자기 필드를 지울 수 있으므로 새로 파괴되는 정보가 없다는 것이 근거다 — 다른 메뉴의 내용이 하나라도 남아 있으면 여전히 그 메뉴의 권한을 요구한다. 판정 기준은 앱의 `isMeaningfulMonthlyActivity` 와 **글자 그대로 같아야** 한다(공백 trim 포함). 어긋나면 앱이 보내는 삭제가 규칙에 막혀 permission-denied 가 난다.

### 1.3 ⛔ superAdmin 와일드카드는 없다

`firestore.rules`에는 `match /{document=**} { allow read, write: if isSuperAdmin(); }` 같은 **전역 와일드카드가 존재하지 않는다** (과거 문서의 잘못된 서술). 따라서:

- superAdmin 접근이 필요한 규칙에는 **각 allow 절에 `|| isSuperAdmin()`을 직접 명시**해야 한다.
- 이를 빠뜨리면 superAdmin이 실제로 차단된다 — "와일드카드가 어차피 열어준다"고 가정하지 말 것.
- 단 **기관 업무 데이터(이용자·활동기록·계획 등)의 read 에는 의도적으로 넣지 않는다** — superAdmin 화면이
  그 데이터를 쓰지 않는다(2026-10-17 결정, [role-based-access §1.4](role-based-access.md)). "빠진 것 같다"고 되살리지 말 것.

---

## 2. 조직 격리 (Multi-tenancy)

### 2.1 격리 필드 이름은 컬렉션마다 다르다

| 필드명 | 컬렉션 |
|--------|--------|
| `orgId` | `beneficiaries`, `beneficiaryMonthlyActivities`, `groups`, `programs`, `activityPlans`, `activityRecords`, `voucherPayments`, `substituteStaff` 등 대부분 |
| `organizationId` | `users`, `classMatchings`, `notifications`(발신자 org 태깅) |

규칙·쿼리를 쓰기 전에 해당 컬렉션의 실제 필드명을 확인한다 (`coding-conventions.md` §3.3 매핑 참조).

### 2.2 orgFieldUnchanged — 격리 필드 불변성

update 권한 검사는 **기존 문서의 orgId**(`resource.data`) 기준이므로, 격리 필드 자체의 변경을 막지 않으면 자기 기관 문서의 orgId를 타 기관으로 바꿔 **그 기관의 쿼리 결과에 데이터를 주입**할 수 있다. 그래서 모든 기관 데이터의 update 규칙은 `&& orgFieldUnchanged('orgId')`(또는 `'organizationId'`)를 포함한다. 기관 이전이 필요하면 Cloud Functions(Admin SDK)로 처리한다.

---

## 3. 새 컬렉션 규칙 추가 패턴

실제 헬퍼를 사용한 표준 템플릿 (필드명이 `orgId`인 경우):

```
// === 컬렉션 이름 (한글) ===
match /collectionName/{docId} {
    // 기관 업무 데이터 read 에는 isSuperAdmin() 을 넣지 않는다 (role-based-access §1.4)
    allow read: if isOrgMember(resource.data.orgId);
    allow create: if canWriteMenu(request.resource.data.orgId, 'menuKey');
    allow update: if canWriteMenu(resource.data.orgId, 'menuKey')
                  && orgFieldUnchanged('orgId');
    allow delete: if canWriteMenu(resource.data.orgId, 'menuKey');
}
```

### 3.1 패턴별 선택 가이드

| 시나리오 | 패턴 | 실제 예 |
|---------|------|--------|
| 기관 공용 데이터 (직원 위임 가능) | 위 표준 템플릿 (`canWriteMenu`) | `beneficiaries`, `programs`, `activityPlans` |
| 관리자 전용 관리 | write에 `isOrgAdmin(...) \|\| isSuperAdmin()` | `substituteStaff`, 기관 설정 서브컬렉션 |
| 작성자 보호가 필요한 데이터 | `createdBy == request.auth.uid` 고정 + 위변조 필드 diff 차단 + `createdAt == request.time` + 작성자가 쓸 수 있는 상태값 제한 | `activityRecords` (14일 자가수정 창, 직원은 `pending_review`/`absent`만) |
| 서버만 생성하는 데이터 (생성 트리거가 부수효과를 냄) | `allow create: if false;` + read/update 는 별도 | `organizations` (submitOrgApplication 전용 — 클라이언트 생성은 알림 메일 스팸 경로였다) |
| 개인 데이터 | `resource.data.userId == request.auth.uid` | `favorites` |
| 시스템/서버 전용 | `allow write: if false;` (Cloud Functions Admin SDK만 쓰기) | `system`, `orders`, `organizations/{orgId}/stats` |

- create는 `request.resource.data`, read/update/delete는 `resource.data`를 기준으로 org를 검사한다.
- 클라이언트가 넣으면 안 되는 필드(승인 상태, 검증 결과 등)는 `diff().affectedKeys().hasAny([...])`로 차단한다 (`organizations`, `users` 규칙 참고).

### 3.2 서브컬렉션 — 반드시 부모 match 블록 내부에 중첩

서브컬렉션 규칙은 **절대 최상위에 작성하지 않는다**. 부모 match 블록 안에 중첩하고, 부모의 와일드카드를 orgId로 사용한다.

```
match /organizations/{orgId} {
    // 부모 문서 규칙...

    // 서브컬렉션은 부모 안에 중첩 — 부모 와일드카드(orgId)로 검증
    match /cityHoursSettings/{settingId} {
        allow read: if isOrgMember(orgId) || isSuperAdmin();
        allow write: if isOrgAdmin(orgId) || isSuperAdmin();
    }
}
```

#### 🚨 흔히 하는 서브컬렉션 규칙 실수 (주의)

1. **최상위에 서브컬렉션 규칙 작성 (절대 금지)**
   - `match /cityHoursSettings/{docId}` 처럼 최상위에 작성하면 절대 매칭되지 않거나, 다른 기관의 서브컬렉션까지 뚫릴 위험이 있다.
2. **`parentId` 대신 `userOrgId()` 직접 사용 지양**
   - 권한 검증 함수(`isOrgMember(orgId)`)에 부모 와일드카드를 파라미터로 명확하게 넘겨 검증한다. (실제 요청 경로의 부모 ID와 사용자의 소속 ID가 일치하는지 확인)

---

## 4. Storage Rules

`storage.rules`도 동일하게 **Custom Claims 헬퍼**(`isSuperAdmin()`, `isOrgMember(orgId)`)를 최상단에 정의해 사용한다. `allow read, write: if request.auth != null` 같은 **로그인만 확인하는 전역 규칙은 금지** — 실제 파일은 경로별로 좁게 연다:

- `organizations/{orgId}/**` — 기관 고유번호증 사본. **클라이언트 쓰기 불가**(서버만 쓴다). 읽기는 그 기관 **관리자**(claims role=admin)·superAdmin·신청자 본인(`firestore.get()`으로 `applicantUid` 확인 — 신청자는 아직 claims가 없어 Firestore fallback 유지). 직원은 못 읽는다(2026-12 보안 점검 17번).
- `feedbacks/{userId}/…` — 건의 사진. 본인 폴더, 기관 소속자(claims orgId)만, 앱이 만드는 이름(`{밀리초}_{0~4}.jpg`)으로 새로 만들기만(덮어쓰기·삭제 불가). `feedbacks/ocr-report/{userId}/…` 는 쓰는 화면이 없어 쓰기를 닫았다(읽기만).

새 업로드 경로를 열 때는 기존 패턴대로 **크기·타입 제한**을 반드시 포함한다:

```
match /organizations/{orgId}/{allPaths=**} {
    allow write: if request.auth != null
                 && request.resource.size < 5 * 1024 * 1024  // 5MB 제한
                 && (request.resource.contentType.matches('image/.*')
                     || request.resource.contentType == 'application/pdf')
                 && isOrgMember(orgId);
}
```

---

## 5. 수정 후 검증

### 5.1 Rules 단위 테스트 (필수)

```bash
# 에뮬레이터 기반 rules 단위 테스트 (tests/firestore-rules/)
npm run test:rules
# CI와 동일하게 에뮬레이터 기동까지 포함하려면
npm run test:rules:ci
```

규칙을 수정하면 관련 시나리오 테스트를 함께 추가/갱신한다.

### 5.2 문법 검증

```bash
# Firebase CLI로 규칙 유효성 검사
firebase deploy --only firestore:rules --dry-run
```

### 5.3 배포

```bash
# Firestore + Storage 규칙만 배포 (/deploy-rules 워크플로우)
firebase deploy --only firestore:rules,storage
```

### 5.4 테스트 권장 사항

규칙 수정 후 다음 시나리오를 확인한다:
- ✅ 해당 역할의 사용자가 정상 접근 가능한지 (superAdmin 포함 — `|| isSuperAdmin()` 누락 여부. 단 업무 데이터 read 는 superAdmin **거부**가 맞다 — role-based-access §1.4)
- ✅ 다른 기관 사용자가 접근이 **차단**되는지
- ✅ 비로그인 사용자가 접근이 **차단**되는지
- ✅ update로 org 격리 필드를 바꾸는 시도가 **차단**되는지

---

## 6. 주의사항

1. **get()/exists() 제한**: 보안 규칙 평가당 최대 10회까지만 허용된다. Custom Claims 헬퍼는 get()을 쓰지 않지만, `canWriteMenu`(employee 경로)·`notificationTargetInMyOrg()` 등 get() 기반 헬퍼의 중첩 사용에 주의한다.
2. **인덱스**: 새 컬렉션에 복합 쿼리가 필요하면 `firestore.indexes.json`에 인덱스 추가
3. **배포 영향**: 규칙 변경은 **즉시 모든 사용자에게 적용**되므로, 신중하게 테스트 후 배포한다
4. **하드코딩 회피**: 특정 UID나 이메일을 규칙에 하드코딩하지 않는다 (role은 Custom Claims로 판별)
5. **Claims 지연**: 규칙이 통과해야 할 사용자가 차단된다면 토큰의 claims가 오래된 것일 수 있다 — 강제 로그아웃 대신 토큰 갱신을 먼저 시도한다 (`token-auth-resilience.md`)
