# ADR-0006: 개인정보 접속기록·변경 로그 (단계적 도입)

- **상태**: **완료 (Phase 0~3, 2026-08-03)** — 잔여는 운영 판단 사항(버킷 잠금)뿐
- **날짜**: 2026-07-29 (요건 조사·설계) / 2026-08-02 (Phase 0~2) / 2026-08-03 (Phase 3)

## 맥락

### 왜 의무인가

개인정보보호법 제29조(안전조치의무) → 시행령 제30조 → 「개인정보의 안전성 확보조치 기준」
(개인정보보호위원회 고시, 현행 제2025-9호 / 2025-10-31 시행)이 접속기록 보관·점검을 강제한다.

| 요건 | 근거 | 이 서비스에 적용되는 값 |
|---|---|---|
| 접속기록 보관 | 고시 제8조 1항 | **2년 이상** |
| 접근권한 부여·변경·말소 내역 | 고시 제5조 | **3년 이상** |
| 접속기록 점검 | 고시 제8조 2항 | 주기·방법·사후조치를 **내부관리계획에 정해 이행** |
| 접속기록 위·변조 방지 | 고시 제8조 3항 | 별도 저장장치 백업 / 불변(WORM) 저장 |

**2년 트랙인 이유** — 제8조는 ⓐ 정보주체 5만명 이상 **또는** ⓑ 고유식별정보·민감정보를 처리하는
시스템이면 2년으로 규정한다. [beneficiary.ts](../../src/schemas/beneficiary.ts) `disabilityType`
(장애유형)은 법 제23조 민감정보(건강·장애에 관한 정보)이고, `activityRecords.supportContent`에도
건강·행동 서술이 들어간다. **이용자 수와 무관하게 2년 트랙이 확정된다.**

**고유식별정보는 없다** — 스키마에 주민등록번호 등 고유식별정보가 없어(2026-07-29 확인) 고유식별정보
암호화·별도 관리 트랙은 피해 있다. `residentNumber`류 필드 추가는 규제 부담을 계단식으로 올리므로
요구가 들어오면 대안을 먼저 검토할 것.

**의무 주체는 이 플랫폼이다** — [PrivacyPage.tsx](../../src/components/auth/PrivacyPage.tsx) 제7조는
서비스(플랫폼)를 개인정보처리자로, Firebase·Aligo·Sentry를 수탁자로 놓는다. 기관=controller /
플랫폼=수탁자 구조로 본다 해도 법 제26조 8항이 제29조를 준용하므로 결론은 같다. 또한 시스템 로그는
기관이 만들 수 없고 플랫폼만 만들 수 있다.

**접속기록 필수 5개 항목**: 계정 / 접속일시 / 접속지 정보(IP) / 처리한 정보주체 정보 /
수행업무(조회·변경·입력·삭제·출력·다운로드).

### 2025-10-31 개정으로 달라진 점

- 대상 확대: "개인정보취급자" → **개인정보처리시스템에 접속한 모든 자**(정보주체 제외). 이 앱은
  admin·employee·superAdmin 전원이 대상.
- 점검 주기: **"월 1회 이상" 고정 폐지** → 내부관리계획에서 자율 결정(점검 의무 자체는 유지).
  ✅ **부칙 확인 완료(2026-08-02)** — 개정 고시는 인터넷망 차단조치만 즉시 시행하고, **내부관리계획
  수립 등 준비가 필요한 사항은 발령일로부터 1년 유예**였다. 그 유예는 **2026년 7월에 만료**됐으므로
  오늘 기준 전면 적용된다. 즉 자율 주기 채택이 가능하고, 동시에 **미수립 상태가 곧 위반**이다.
- 접근권한 차등부여 대상 확대("개인정보취급자" → "업무수행자").

### 조사 시점(2026-07-29)의 상태 — 미충족

> Phase 1·2 로 아래 공백은 메워졌다. 이 절은 무엇이 없었는지에 대한 기록이다.

부분적인 변경 로그만 존재하고, **접속기록(열람·세션·다운로드)은 전무했다.**

- [programChangeLogs.ts](../../src/lib/firestore/programChangeLogs.ts) — 반 단위 프로그램 일괄변경만.
  클라이언트 `addDoc`, rules는 append-only([firestore.rules](../../firestore.rules) 참고).
- [employeeStatusLogs.ts](../../src/lib/firestore/employeeStatusLogs.ts) — 직원 상태 전환만.
  클라이언트 기록이고 rules가 `allow write`라 update/delete가 열려 있다(불변성 미보장).
- [LogManager.tsx](../../src/components/admin/LogManager.tsx) — "기록 관리" 화면. 활동기록 조회 +
  프로그램 변경 이력 2개 탭. 접속기록 탭 없음.
- 로그인/로그아웃/실패 기록 없음(`lastLoginAt`류 필드도 없음). 엑셀 export·인쇄·일괄업로드 기록 없음.

## 결정

### 1. 등급을 나눈다 — 전수 read 로깅은 하지 않는다

과잉 로깅은 비용·소음으로 **점검을 불가능하게** 만들고, 결과적으로 "로그는 있으나 점검 못 함" =
제8조 2항 위반이 된다.

| 등급 | 대상 |
|---|---|
| **T1 필수** | ① 세션(로그인 성공/실패/로그아웃) ② **모든 쓰기**(이용자·활동기록·계획·직원) ③ **다운로드·출력**(엑셀 export, `window.print()`, 일괄업로드) ④ 민감 화면 **열람 진입** |
| **T2 권장** | 권한 변경(3년 트랙), 계정 상태 변경, superAdmin의 타 기관 데이터 접근, 대량조회 조건 — superAdmin 항목은 2026-10-17 에야 실제로 구현됐다(아래 "superAdmin 열람") |
| **T3 금지** | 문서 단위 read 전수 로깅, `onSnapshot` 콜백마다 로깅 |

원칙: **"조회 1건 = 로그 1건"이 아니라 "누가·언제·어디서·어떤 대상 집합을 열었나."** 안내서도
대량조회는 **조회 조건** 기록으로 갈음을 인정한다. `onSnapshot`은 **구독 시작 시 1회만** 기록한다
(스냅샷마다 기록하면 구독 1개가 하루 수백 건을 만든다).

### 2. 쓰기는 서버 트리거, 읽기는 클라이언트 계측 + 세션 로그 (하이브리드)

**근본 제약**: Firestore 클라이언트 SDK로 직접 읽으므로 **서버가 read를 볼 수 없다.**

| 안 | 평가 |
|---|---|
| A. 클라이언트 자율 로깅 단독 | 신뢰성 없음(생략 가능), IP 확보 불가 → 부족 |
| B. 민감 읽기를 전부 callable 경유 | **채택 불가** — 실시간 구독·오프라인 퍼시스턴스·[델타 캐시(ADR-0005)](0005-monthly-delta-cache-phased.md)가 무너지고 Cloud Run 비용이 되살아난다([R4](../../.agent/rules/do-not-reintroduce.md)) |
| **C. 하이브리드** | **채택** |

- **쓰기 = `onDocumentWritten` 트리거**로 개인정보 컬렉션의 before/after diff 기록.
  Admin SDK 경유라 **위조·누락 불가**, 클라이언트 계측 0줄. "변경사항 로그" 요건은 이것만으로
  사실상 완결된다. 자기재작성 루프는 `syncSource` 패턴으로 차단
  (`.agent/rules/cloud-functions.md`).

  대상 목록의 정본은 `functions/src/triggers/auditDataWrite.ts` 의 `AUDITED_COLLECTIONS` 다
  (여기 나열하면 드리프트한다 — 실제로 2026-09 점검에서 넷이 빠져 있었다).
  **2026-09-05 추가**: `beneficiaryMonthlyActivities`(특이사항·축소사유) ·
  `voucherPayments`(이용자 성명·결제 이력) · `beneficiaries/{id}/hourHistories`(급여량 변경
  이력) · `classMatchings`(이용자↔담당인력 배정). 그때까지 T1("모든 쓰기")이 실제로는
  네 컬렉션을 비워 두고 있었다. 짝은 `functions/src/__tests__/auditCoverage.test.ts` 가
  고정하고, 같은 파일의 배선 테스트가 `index.ts` 재수출 누락(= 조용한 감사 공백)을 막는다.
- **읽기 = 클라이언트 계측 + 세션 로그로 IP 보강.** 클라이언트는 자기 공인 IP를 알 수 없으므로:
  1. 로그인 직후 callable `startAuditSession` **1회** → 서버가 `rawRequest`에서 IP·UA 추출,
     `sessionId` 발급
  2. 이후 열람/다운로드 로그는 `sessionId`만 참조 → IP는 조인으로 복원

  callable 호출이 **세션당 1회**로 끝나 매 이벤트 callable 방식보다 비용·지연이 훨씬 낫다.

**남는 구멍을 문서화한다** — 토큰을 쥔 내부자가 REST로 Firestore를 직접 호출하면 로그가 남지 않는다.
클라이언트 SDK 아키텍처의 구조적 한계이며 ⓐ App Check 강제 ⓑ rules 최소권한 ⓒ 한계의 내부관리계획
명시로 대응한다. GCP Cloud Audit Logs(Firestore Data Access)로 API 레이어 전수 기록이 가능하지만
수집 비용·판독성이 나빠 **상시 채택하지 않고** 사고 조사용 한시 스위치로 남긴다.

### 3. 스키마·rules·보관

컬렉션: `organizations/{orgId}/accessLogs/{logId}` (기존 서브컬렉션 관례 —
`.agent/skills/handle-firestore-subcollection`). 기관 admin이 자기 기관 로그를 점검할 수 있다.

```
actorUid, actorName, actorRole('admin'|'employee'|'superAdmin')
sessionId            // → IP·UA 조인 키
at                   // serverTimestamp
yearMonth            // 'YYYY-MM' — 복합색인 회피 (programChangeLogs와 동일 패턴)
action               // 'read'|'create'|'update'|'delete'|'export'|'print'|'login'|'loginFail'
resource             // 'beneficiaries' | 'activityRecords' | ...
subjectIds[]         // 처리한 정보주체 (상한 초과 시 queryCond로 대체)
subjectCount, queryCond
screen               // 'ClassMatchingManager' 등 — 점검 시 맥락
changedFields[]      // update 시 필드명만 (값은 넣지 않는다)
source               // 'trigger' | 'client'
expireAt             // TTL 정책용
```

**로그 본문에 개인정보 값을 넣지 않는다.** `changedFields: ['supportContent']`까지만. 값을 복사하면
로그가 또 하나의 민감정보 저장소가 되고 파기 대상이 두 배가 된다. (기존 `employeeStatusLogs`가
이름·이메일을 담고 있는데, 신규 설계는 uid 참조로 줄인다.)

rules — `programChangeLogs`의 append-only 패턴을 확장하되 행위자·시각 위조를 함께 막는다:

```
match /accessLogs/{logId} {
  allow read:   if isOrgAdmin(orgId) || isSuperAdmin();   // employee는 못 봄 — 로그도 개인정보
  allow create: if isOrgMember(orgId)
                && request.resource.data.actorUid == request.auth.uid   // 행위자 위조 차단
                && request.resource.data.at == request.time;            // 시각 위조 차단
  allow update, delete: if false;
}
```

보관·파기·위변조 방지:

- **hot**: Firestore 최근 180일 (앱 내 점검 화면용)
- **cold**: 월 1회 GCS NDJSON 아카이브 → 버킷 **retention policy 25개월 + bucket lock**(WORM).
  제8조 3항 증거. [backupFirestore.ts](../../functions/src/scheduler/backupFirestore.ts) 옆에 배치.
- **파기**: `expireAt` + **Firestore TTL 정책**(스케줄러 코드 없이 자동). 2년 초과 보관은 그 자체가
  법 제21조 위반이므로 자동 파기는 선택이 아니다.
- **비용**: 월 50만 건 기준 쓰기 ~$0.9 + 2년 누적 저장 ~$1 → **월 $2~3**. 색인은 `yearMonth`+`at`
  하나만 두고 늘리지 않는다.

### 4. 계측 지점을 도메인 훅에 몰아넣는다

`src/lib/firestore/*.ts`에 넣으면 내부 호출 중첩으로 한 화면에서 N번 찍힌다. **도메인 훅 진입점**
(`useClassMatchingManager`·`useActivityRecordManager` 등)에서 `useAuditLog()`를 1회 호출 →
계측 지점 6~8곳으로 끝난다. 엑셀·인쇄는 `.agent/skills/add-export-feature`·`add-print-view`
체크리스트에 계측 항목을 박아 신규 화면에서 자동으로 지켜지게 한다.

**배칭은 메모리 큐로만** — 10초 / 20건 / `pagehide` flush. **자체 오프라인 영속 큐를 만들지 않는다**
([R9](../../.agent/rules/do-not-reintroduce.md) 위반). Firestore 네이티브 오프라인 퍼시스턴스에
맡기고 강제종료 시 소량 유실은 허용 + 내부관리계획에 명시한다. 로그 쓰기 실패가 기능을 막지 않도록
fire-and-forget으로 처리한다. **로그를 Discord/Sentry/알림톡으로 흘리지 않는다**(기존 PII 마스킹 원칙).

### 5. 점검은 "점검했다는 기록"까지 남긴다

[LogManager.tsx](../../src/components/admin/LogManager.tsx)에 "접속기록" 탭 추가 + 이상징후 룰
(심야 접속 / 대량 다운로드 / 담당 아닌 이용자 열람 / 권한거부 급증). **누가 언제 어느 기간을
점검·조치했는지도 저장한다** — 감사에서 실제로 요구받는 것은 로그가 아니라 점검 기록이다.

## 남은 작업 (도입 순서 — 법적 효과/비용 순)

| 단계 | 내용 | 규모 |
|---|---|---|
| **0** | **내부관리계획 수립** + 기관 계약서 로그 조항 검토 + 개정 고시 **부칙 경과규정 확인** | ✅ **완료 (2026-08-02, PR #154·#155)** — [internal-management-plan.md](../internal-management-plan.md) 1.0 시행 2026-08-03. 계약서 조항은 미채택(사유 문서화) |
| **1** | 세션 로그(로그인/로그아웃) + 쓰기 트리거 감사로그 | ✅ **완료 (2026-08-02, PR #156)** — 로그인 실패는 제외(아래) |
| **2** | 열람 로그(민감 화면 7곳) + 다운로드·인쇄 로그 | ✅ **완료 (2026-08-02)** |
| **3** | 점검 UI + 월간 아카이브 + TTL 파기 + 권한변경 3년 로그 + 접속 거부 기록 | ✅ **완료 (2026-08-03)** — 버킷 잠금은 미채택(사유 문서화) |

**Phase 0을 건너뛰고 코드부터 쓰는 것이 가장 흔한 실패**다. 내부관리계획이 없으면 점검 주기 자율화
혜택도 못 받고, 아무리 잘 남겨도 "기준 없이 남긴 로그"가 된다.

### 구현하며 설계에서 달라진 것

- **클라이언트 로그의 rules 조건을 설계안보다 강하게 잡았다.** 설계는 `actorUid == auth.uid` +
  `at == request.time`까지였는데, 실제로는 `actorRole`(토큰 대조) · `source` · `action` 화이트리스트 ·
  **`expireAt` 범위**(2년 ±7일) · 필드 `hasOnly`까지 못 박았다. 특히 expireAt 을 열어 두면 **자기 흔적을
  하루 뒤 만료로 설정해 조기 파기**시킬 수 있다 — 보관 의무가 규칙 한 줄로 무너지는 지점이었다.
  클라이언트가 서버 시각을 모르므로 정확한 일치는 불가능해 기기 시계 오차를 ±7일로 흡수한다.
- **로그인 실패는 Phase 1 에서 빠졌다.** Google 팝업 인증이 클라이언트에서 끝나 서버가 관측할 수 없고,
  미인증 callable 을 여는 것은 남용 통로가 된다. Identity Platform blocking function 이 필요해 Phase 3 로 옮겼다.
- **인쇄 계측을 체크리스트가 아니라 타입으로 강제했다.** `PrintViewShell` 의 `audit` prop 을 **필수**로
  두어, 새 인쇄 화면은 출력 기록을 빠뜨린 채로는 컴파일되지 않는다. 출력은 접속기록 필수 항목이라
  "잊어버릴 수 있는" 상태로 두지 않는다.
- **중복 억제 창(10분)을 두었다.** 설계의 "구독 시작 시 1회"만으로는 부족했다 — 탭 전환·리렌더로
  같은 열람이 반복 기록된다. 조회 조건(월·반)이 바뀌면 새 열람으로 본다.
- **대량 생성은 배치당 1건으로 요약한다(2026-08, 평가 #7).** 엑셀 업로드·반 일괄 적용·결석 일괄
  등록은 문서 단위 트리거를 생성 수만큼 깨워 accessLogs 를 폭증시켰다(한 달치 업로드 한 번이 수천
  건). §1 원칙("조회 1건 = 로그 1건이 아니라 누가·언제·어떤 대상 집합을")을 쓰기에도 적용해,
  대량 생성 문서에 배치 마커(`_auditBulk`)를 심고 트리거가 결정적 문서에 create-first-wins 로
  **배치당 1건**(`isBulk: true`, `subjectCount: N`)만 남긴다. actorUid·시각은 서버가 남겨 위조
  불가하고, 총건수(N)만 클라이언트 마커에 기대므로 정밀도는 읽기 감사의 subjectCount 와 같은 수준이다.
  **점검자 유의**: 점검 화면에서 대량 생성은 개별 N건이 아니라 요약 1건으로 보인다. 삭제는 이벤트에
  배치 신호를 실을 수 없어 문서 단위로 남는다(최초 업로드는 삭제가 0건이라 완전 요약).

Phase 3 에서 달라진 것:

- **"로그인 실패" 항목이 잘못된 과제였다.** Google 로그인은 인증 실패가 Google 에서 끝나 이 시스템에
  도달하지 않는다. blocking function 을 붙여도 잡히지 않는다 — `beforeSignIn` 은 자격증명 검증에
  **성공한 뒤** 호출된다. 따라서 Identity Platform 업그레이드는 불필요했다. 대신 **서비스가 거부한
  접속**(미승인·비활성 계정, 삭제된 기관)을 기존 callable 로 기록한다. 이쪽이 우리가 실제로 판단한
  사건이고 점검에서 의미 있는 신호(반복 거부 = 도용 시도)다.
- **버킷 잠금(WORM)을 채택하지 않았다.** 한 번 잠그면 25개월간 되돌릴 수 없는데, 이미 ⓐ 규칙상
  전 클라이언트 수정·삭제 불가 ⓑ 서버에도 갱신·삭제 경로 없음 ⓒ 주간 전체 백업 ⓓ 월간 전용 아카이브의
  네 겹이 있어 제8조 3항 취지는 충족한다고 판단했다. 남는 위험(프로젝트 소유자의 삭제 권한)은
  내부관리계획 7.5에 명시했다.
- **권한변경 3년 트랙을 같은 컬렉션에서 처리했다.** 별도 컬렉션을 만들면 점검 화면이 둘로 갈리고
  쿼리도 두 번이 된다. 대신 문서마다 `expireAt` 을 달리 잡아(2년/3년) TTL 정책 하나로 두 트랙을
  동시에 처리한다. `organizations` 문서는 설정 변경이 잦아 **권한 필드가 바뀔 때만** 기록한다 —
  전부 남기면 운영 소음이 로그를 덮어 점검이 불가능해진다.
- **TTL 은 스케줄러 대신 데이터베이스 정책으로 했다.** 파기 누락은 그 자체가 법 제21조 위반인데,
  스케줄러는 코드 오류·배포 실패로 조용히 멈출 수 있다. `accessLogs.expireAt` TTL 정책은 코드가
  개입하지 않는다.

  ⚠️ **이 판단에는 사각지대가 있었다 (2026-09-02 확인).** "코드가 개입하지 않는다"는 장점이 그대로
  단점이 된다 — 정책이 꺼져도 **저장소 어디에도 흔적이 남지 않고**, 배포·테스트·CI 무엇도 걸러내지
  못한다. 실제로 TTL 은 2026-08-02 설정 직후 해제된 뒤 약 한 달간 꺼진 채였고, 그동안 코드·문서·
  파이프라인은 전부 초록이었다. 접속기록 아카이브 장애를 조사하다 우연히 발견했다.

  스케줄러였다면 실패 알림이 왔을 상황이다. 그래도 TTL 을 유지하는 이유는 파기 **실행**의 신뢰성이
  여전히 더 높기 때문이고, 대신 잃어버린 것(관측 가능성)을 사람의 정기 점검으로 메운다 —
  내부관리계획 §7.6 이 월 1회 `gcloud firestore fields ttls list` 확인을 점검 항목에 넣었다.
  **코드 밖 설정에 의존하는 안전장치는 그 상태를 주기적으로 확인하는 절차와 함께여야 한다.**

### superAdmin 열람 — 2026-10-17 에야 실제로 남기 시작했다

**그 전까지 T2 의 "superAdmin 의 타 기관 데이터 접근"은 기록되지 않았다.** 규칙 주석과 이 문서는
"superAdmin 이 타 기관 데이터를 열면 그 기관 아래에 남는다"고 적고 있었고 `resolveOrgId` 도 그
경로를 지원했지만, superAdmin 화면 어디에서도 열람 기록을 호출하지 않았다(2026-10-17 규칙 감사 #29).
동시에 규칙은 superAdmin 에게 전 기관의 이용자·활동기록 읽기를 열어 두고 있었다 — 쓰지도 않는
권한이 기록 없이 열려 있던 셈이다. 두 가지를 함께 정리했다(결정 29-C + 29-B):

- **업무 데이터는 읽지 못하게 했다(29-C).** superAdmin 화면은 이용자·활동기록·계획 등을 조회하지
  않으므로 규칙에서 superAdmin read 를 뺐다([role-based-access §1.4](../../.agent/rules/role-based-access.md)).
  기록 대상이 아니라 **차단 대상**이 됐다. 테스트 모드(자기 기관)는 isOrgMember 로 계속 동작한다.
- **실제로 보는 것은 남긴다(29-B).** superAdmin 운영 화면이 여는 개인정보 네 곳 —
  기관 카드 펼침(멤버 이메일·신청자 연락처), 증빙서류 사본(기관 관리·신청 심사), 피드백 목록(작성자
  이메일·본문), 대시보드 알림 통계(최근 30일 알림 문서 전체를 내려받는다) — 에 열람 기록을 붙였다.
  화면 이름은 `SuperAdminOrgDetail`·`SuperAdminOrgApplications`·`SuperAdminFeedbacks`·`SuperAdminDashboard`.
- **여러 기관을 한 화면에서 여는 경우 기관별로 나눠 남긴다** (`logAuditViewByOrg`). 피드백·알림처럼
  한 목록에 여러 기관이 섞이면 대상 기관마다 1건씩, 그 기관의 정보주체만 담는다 — 한 건으로 뭉쳐
  플랫폼 로그에만 두면 각 기관이 점검 화면에서 자기 데이터 열람을 볼 수 없다. 기관을 알 수 없거나
  문서 ID 로 못 쓰는 값(예: 검증되지 않는 `feedbacks.organizationId`)은 `_platform` 으로 보낸다 —
  `/` 섞인 값 하나가 배치 전체를 throw 시켜 다른 기관 기록까지 잃지 않게 하기 위해서다.
  중복 억제 키에도 대상 기관을 넣었다.
- 한계는 그대로다: 클라이언트 기록이라 **SDK 직접 조회는 남지 않는다**(§2 의 구조적 한계).
  superAdmin 토큰으로 `users`·`notifications`·`feedbacks` 를 콘솔에서 직접 읽으면 기록이 없다.

### 미결정 사항

1. **기관 admin에게 자기 기관 접속기록을 공개할지** — 권장(기관이 실질 점검 주체, 플랫폼이 전 기관
   로그를 대신 점검하는 부담을 지지 않게 됨).
2. **정보주체(이용자·보호자)에게 열람 이력을 제공할지** — 법적 의무 아님. Phase 4 이후.
3. **처리방침상 플랫폼 지위**(처리자 vs 수탁자) — 현재는 처리자로 서 있다. 실태와 다르면 처리방침
   자체를 손봐야 하고, 이는 로그보다 우선순위가 높은 별개 이슈일 수 있다.

### 함께 정리할 기존 부채

- `employeeStatusLogs` rules가 `allow write`로 update/delete를 허용 → append-only로 조여야 한다.
- `programChangeLogs`·`employeeStatusLogs`를 트리거 기반으로 이관하면 클라이언트 기록의
  누락·위조 여지가 사라진다.

## 참고

- [개인정보의 안전성 확보조치 기준 (국가법령정보센터, 고시 제2025-9호)](https://www.law.go.kr/LSW//admRulInfoP.do?admRulSeq=2100000265956&chrClsCd=010201)
- [개정 「개인정보의 안전성 확보조치 기준」 시행 — 김·장 법률사무소](https://www.kimchang.com/ko/insights/detail.kc?sch_section=4&idx=33291)
- [개인정보의 안전성 확보조치 기준 안내서 (2024.10)](https://business.cch.com/CybersecurityPrivacy/KoreanGuidetotheStandardsforEnsuringtheSafetyofPersonalInformationOctober2024.pdf)
