---
name: handle-sentry-and-appcheck
description: Sentry 3파일 지연 로딩 구조(sentry.ts·sentryApi.ts·sentryLazy.ts)와 App Check 프로바이더 구성 설명. 에러 리포팅 추가, 노이즈 필터(ignoreErrors/beforeSend) 수정, App Check 관련 작업 시 참고
---

# Sentry & Firebase App Check 구현 가이드

Sentry 에러 리포팅과 Firebase App Check는 **이미 구현되어 있다**. 이 스킬은 그 구현이 어디에 어떻게 있는지, 그리고 무엇을 어디서 고쳐야 하는지를 설명한다. 새로 구현하거나 예시 코드를 복붙해 평행 구현을 만들지 말 것.

---

## 1. Sentry — 3파일 지연 로딩 구조 (2026-07-02, 트리셰이킹 유지)

`@sentry/react`를 정적 import하면 경량 진입점(lightEntry)까지 ~47KB(gzip) SDK 청크가 끌려 들어가고, `import('@sentry/react')`를 직접 쓰면 네임스페이스 전체가 포함되어 트리셰이킹이 사라진다(청크 47KB→150KB gz). 그래서 세 파일로 분리되어 있다:

| 파일 | 역할 |
|------|------|
| `src/lib/sentryLazy.ts` | `withSentry(fn)` 파사드. `sentryApi`를 **동적 import**해 콜백에 넘긴다. SDK 로드 실패 시 리포팅만 조용히 생략. |
| `src/lib/sentryApi.ts` | **`@sentry/react`를 import하는 유일한 파일.** 앱이 실제 쓰는 심볼만 재수출(`init`, `captureException`, `captureMessage`, `setUser`, `setTag`, `browserTracingIntegration`). |
| `src/lib/sentry.ts` | `initSentry()`(DSN·`dataCollection`·`ignoreErrors`·`denyUrls`·`beforeSend`), `setSentryUser()`, `captureError()`. 앱 경로는 `src/appEntry.tsx`가 부팅 직후 `initSentry`를 호출. |

### 절대 규칙

- **`@sentry/react`를 `sentryApi.ts` 밖에서 import(정적/동적 모두)하지 않는다.**
- 새 Sentry 심볼이 필요하면 → `sentryApi.ts`의 재수출 목록에 추가한 뒤 `withSentry(Sentry => Sentry.심볼(...))`로 사용한다.
- 스킬/문서의 `Sentry.init({...})` 정적 예시를 그대로 넣으면 이 구조가 깨진다. init 설정 변경은 `sentry.ts`의 기존 `initSentry` 내부를 수정한다.
- **`dataCollection`(`SENTRY_DATA_COLLECTION`)을 지우거나 비우지 않는다.** Sentry 11 은 비워 두면 사용자 IP·쿠키·요청/응답 본문까지 기본으로 수집한다(개인정보 국외 이전). `functions/src/utils/sentry.ts` 에도 같은 설정이 있으니 함께 바꾼다.

### 앱 코드에서 에러를 보고하는 방법 (우선순위 순)

1. **`logger.error(msg, err)`** (`src/lib/logger.ts`) — 표준 경로. 콘솔 출력 + `withSentry`로 `captureException`(Error 객체가 있으면) 또는 `captureMessage`. `logger.warn`은 warning 레벨 메시지, `logger.info`는 콘솔만.
2. **`captureError(error, context)`** (`src/lib/sentry.ts`) — 콘솔 + 컨텍스트 포함 단일 보고 + 사용자 토스트까지 한 번에. ⚠️ `logger.error`와 함께 쓰면 같은 에러가 **2건 중복 보고**된다 — 하나만 쓴다.
3. **`withSentry(Sentry => ...)`** (`src/lib/sentryLazy.ts`) — 태그 등 저수준 접근이 필요할 때만.

---

## 2. 노이즈 필터링 — 어디를 고치나

노이즈(인앱 브라우저·브라우저 확장·인프라성 에러) 필터는 이미 광범위하게 구현되어 있다. 새 노이즈 패턴을 억제하려면:

1. **`src/lib/sentry.ts`의 `ignoreErrors` 배열** — 1차 수단. 에러 메시지 문자열/정규식 매칭. 이미 App Check·reCAPTCHA, Facebook WebView, iOS IndexedDB, SW 업데이트 경합, ChunkLoadError 등 수십 개 패턴이 각각 사유 주석과 함께 등록되어 있다. **새 항목도 반드시 "왜 앱 버그가 아닌지" 주석을 단다.**
2. **`sentry.ts`의 `beforeSend`** — 메시지 매칭으로 부족할 때. 현재: DEV 환경 전량 차단, 스택프레임이 `firebase-*` 번들/`recaptcha`에서 발생한 에러 드랍, DOM `removeChild`류 NotFoundError 드랍.
3. **`sentry.ts`의 `denyUrls`** — 브라우저 확장(`chrome-extension://` 등) 출처 차단.
4. **`src/lib/firebase.ts`의 전역 `error`/`unhandledrejection` 핸들러** — Sentry 도달 전 억제 계층. Firestore persistence/IndexedDB 노이즈 억제(+ 캐시 손상 자동 복구), `permission-denied` 중복 보고 억제, reCAPTCHA 타임아웃 억제.

주의: 중요 에러(사용자 동작 실패, DB 기록 실패)까지 삼키는 과잉 패턴을 넣지 않는다. 패턴은 가능한 한 좁게.

### 가드가 던지는 "예상된 사용자 오류"는 `ignoreErrors` 가 아니라 표식으로 막는다

삭제 가드·종결 가드·동시편집 충돌은 **사용자에게 사유를 보여주려고** 던지는 정상 경로다.
호출부 catch 가 관행대로 `logger.error(err)` 를 부르는 순간 Sentry 에 error 로 쌓인다.

억제 장치는 `src/lib/expectedUserError.ts` 한 곳에 있다:

- `ExpectedUserError` 를 상속하면 `logger.error` 가 Sentry 보고만 건너뛴다(콘솔·토스트는 그대로).
- `EXPECTED_USER_ERROR_NAMES` 로 `beforeSend` 가 이름(`exception.values[0].type`)을 한 번 더 드랍한다
  — ErrorBoundary·전역 `unhandledrejection` 은 logger 를 거치지 않기 때문이다.
- 새 가드 에러를 추가하려면 이름 목록에 넣고 `ExpectedUserError` 를 상속한다(생성자가 이름을
  타입으로 받으므로 목록과 갈라질 수 없다). `ignoreErrors` 에 메시지 문자열을 넣지 말 것 —
  가드 문구는 자주 바뀌고, 부분 일치로 진짜 실패까지 삼키기 쉽다.

**판단 기준은 "같은 입력으로 다시 시도해도 똑같이 거부되는가"(= 비즈니스 규칙인가)** 하나다.
재시도로 풀리는 인프라 실패(`BeneficiaryDeletionCheckFailedError` 등)는 넣지 않는다 — 삼키는
순간 "확인이 계속 실패한다"는 진짜 신호가 사라진다.

**실사례 2026-08-20** — `/admin/beneficiaries` 에서 `BeneficiaryHasReferencesError` 가 error
이슈로 알람을 울렸다. 가드는 설계대로 막았고 사용자는 사유 토스트를 정상적으로 봤다. 게다가
이슈 제목에 **수급자 실명이 그대로** 실렸다 — `scrubPii` 는 값 패턴이 없는 한국 사람 이름을
잡지 못한다고 스스로 한계를 밝히고 있으므로(`scrubPii.ts` 도입부), 이런 문구는 애초에
**내보내지 않는 것**이 유일한 방어다. 이름을 문구에서 빼면 사용자가 "누가 왜 막혔는지"를
잃으므로 문구는 그대로 두고 보고만 끊었다.

### CSP 위반 리포트에는 위 필터가 하나도 닿지 않는다

`firebase.json` CSP 끝의 `report-uri` 는 **브라우저가 직접** Sentry 의 `/api/<project>/security/`
엔드포인트로 POST 한다. `@sentry/react` SDK 를 거치지 않으므로 `ignoreErrors`·`beforeSend`·
`denyUrls` 를 아무리 고쳐도 이 이벤트는 한 건도 줄지 않는다. Sentry 에서 `interface_type: csp`,
`logger: csp` 태그가 붙어 있으면 이 경로다.

억제는 **Sentry 프로젝트 설정에서만** 된다: Settings → Projects → `disability-activity-record`
→ **Security Headers** → *Additional ignored sources* 에 소스 호스트를 추가한다.
(코드로 할 수 있는 일이 아니니 `sentry.ts` 를 뒤지며 시간을 쓰지 말 것.)

**실사례 2026-08-19** — `script-src-elem` 이
`https://connect.facebook.net/en_US/iab.autofill.enhanced.v2.js` 를 차단했다는 리포트가 error 로
올라왔다. URL 에 `fbclid` 가 붙어 있고 태그가 `browser = Facebook 573.0.0 / iOS` 인 데서 드러나듯,
**페이스북 iOS 인앱 브라우저가 열어준 페이지에 자기 자동완성 스크립트를 주입**하다 우리 CSP 에
막힌 것이다. 우리 코드는 페이스북 스크립트를 쓰지 않는다(`grep -rn "facebook" src/` 로 확인 가능).

> ⛔ 이 리포트를 보고 `connect.facebook.net` 을 `script-src` 에 추가하지 말 것.
> **차단이 정상 동작이다** — 허용하면 수급자 개인정보가 들어가는 폼을 외부 자동완성 스크립트가
> 읽을 수 있게 된다. 인앱 브라우저(카카오톡·네이버·인스타그램 등)는 같은 패턴으로 주입하므로,
> 새 호스트가 보이면 CSP 가 아니라 위 *무시 소스* 목록에 추가한다.

`sentry.ts` 의 `ignoreErrors` 에 이미 있는 Facebook 인앱 브라우저 패턴들은 **JS 에러**용이라
이 경로와 무관하다. 둘을 헷갈리지 말 것.

### fire-and-forget 경로는 `logger.error` 가 아니라 `logger.warn`

접속기록(`src/lib/auditSession.ts`·`src/lib/auditLog.ts`)처럼 **실패해도 사용자 작업이 그대로 진행되는** 경로는 warning 으로 보고한다. 2026-08-02에 콜드 스타트로 첫 콜러블 호출이 `internal` 로 실패하고 재시도가 200으로 성공했는데, 첫 실패가 `logger.error` 로 올라가 **실제로 성공한 기록에 error 알람**이 울렸다. 일시적 실패가 error 로 쌓이면 "기록이 계속 실패한다"는 진짜 신호가 묻힌다.

단, `ignoreErrors` 로 **완전히 삼키지는 않는다** — 접속기록이 지속적으로 실패하면 법정 기록의 공백이 생긴다. warning 으로 남겨 추이는 보이게 하고, 에러 코드(`code=…`)를 메시지에 넣어 진단 가능하게 한다.

---

## 3. Firebase App Check — 실제 구성 (`src/lib/firebase.ts`)

문서·예시에 흔한 `ReCaptchaEnterpriseProvider`가 **아니다**. 실제 구성:

- **PROD**: `ReCaptchaV3Provider(VITE_RECAPTCHA_V3_SITE_KEY)`. 키 미설정 시 경고만 남기고 App Check 비활성.
- **DEV**: 항상 reject하는 `CustomProvider` — 디버그 토큰 모드에서는 SDK가 provider 대신 디버그 토큰을 교환하는데, `ReCaptchaV3Provider`는 그래도 invisible reCAPTCHA 위젯을 로드해 'reCAPTCHA Timeout' 콘솔 에러를 계속 뱉기 때문.
- **디버그 토큰**: `initializeApp` **이전에** `self.FIREBASE_APPCHECK_DEBUG_TOKEN` 설정 (`VITE_APPCHECK_DEBUG_TOKEN` 있으면 그 UUID, 없으면 `true`로 SDK 자동 생성).
- **에뮬레이터 모드**(`VITE_USE_EMULATORS === 'true'`): App Check 초기화 자체를 건너뛴다.
- **동기 초기화 필수**: App Check를 지연 로딩하면 Firestore WebChannel이 프로바이더를 영원히 기다려 무한 로딩이 발생한다. 초기화 위치를 옮기지 말 것.
- 초기화는 `try-catch`로 감싸져 있어 실패해도 앱은 뜬다 (`console.warn`만).
- **토큰 발급 실패 감시 (2026-10-05~)**: `watchAppCheckToken` 이 `onTokenChanged` 로 결과를 받아
  `src/lib/appCheckStatus.ts`(의존성 없는 단일 저장소)에 반영한다. 차단으로 **처음 바뀔 때만**
  `logger.warn('[AppCheck] 토큰 발급 실패 …')` 로 Sentry 에 올린다. 이 값을 보는 곳:
  `AuthGuard`(사용자 정보 없음 + 차단 → `/invite` 대신 `AppCheckBlockedScreen`),
  `AppCheckBlockedBanner`(캐시 화면 위 안내), `useUserSync`(재시도·자동 복구 생략 — 로그아웃·캐시
  삭제는 계정이 멀쩡한 사용자를 내쫓기만 한다), `callable.ts`(ID 토큰 갱신 재시도 생략).
  - 사례: Sentry `FirebaseError: Unauthenticated` + 함수 로그 `verifications: {auth: VALID, app: MISSING}`
    = ID 토큰이 아니라 App Check 토큰 누락이다(`enforceAppCheck: true` 함수는 SDK 가 영어 문구로 거부).
  - ⚠️ **디버그 토큰 모드(DEV)에서는 실패해도 리스너에 알리지 않는다**(SDK 의 debug 분기가 notify 전에
    return). 로컬에서 차단 경로를 재현하려면 `self.FIREBASE_APPCHECK_DEBUG_TOKEN` 대입을 막고
    (`Object.defineProperty` 로 setter 무력화) IndexedDB `firebase-app-check-database` 를 지운 뒤
    `firebase.ts` 를 불러온다 — DEV 의 CustomProvider 가 거부해 provider 경로로 실패한다.
  - reCAPTCHA 스크립트 자체가 막혀 토큰 요청이 **끝나지 않는** 경우는 오류가 오지 않아 감지되지 않는다.
- **CSP**: reCAPTCHA v3 는 `https://www.google.com` 에서 스크립트를 받고(`script-src`),
  위젯 iframe 을 띄우고(`frame-src`), 클라이언트 로깅을 보낸다(`connect-src`, `recaptcha/api2/clr`).
  `firebase.json` 의 CSP 에 세 directive 모두 두는 것이 맞다.

  단 **`connect-src` 누락은 토큰 발급을 막지 않는다.** 토큰 발급은 `frame-src` 로 허용된 iframe
  경로와 `*.googleapis.com` 의 App Check 엔드포인트로 이뤄지고, `connect-src` 로 나가는
  `api2/clr` 은 reCAPTCHA 의 클라이언트 로깅이다. 막히면 콘솔에
  `Refused to connect ... recaptcha/api2/clr` 이 반복될 뿐이다.

  > **2026-08 실측**: `connect-src` 에 `https://www.google.com` 이 빠진 상태에서도
  > **Cloud Firestore App Check 는 확인된 요청 100%** 였다. 콘솔의 CSP 위반만 보고
  > "App Check 가 죽었다"고 단정한 오진이 있었으니 반복하지 말 것.

  **판단은 콘솔 로그가 아니라 Firebase Console → App Check 의 제품별 verified 비율로 한다.**
- **enforce 는 제품별로 따로 판단한다.** 같은 시점(2026-08) 실측에서 Cloud Firestore 는 100%
  였지만 **Authentication(프리뷰)은 36%** 였다 — 여기서 enforce 를 켰다면 나머지 64% 가
  차단된다. 한 제품이 100% 라고 전체를 켜지 말 것.
  전말·기각된 가설·해제 조건은 [ADR-0008](../../../docs/decisions/0008-appcheck-auth-unknown-origin.md) 참고.

  > **⚠️ 2026-08-19 부로 Cloud Firestore 는 enforce 가 켜져 있다** (2.7만 건 표본에 verified
  > 100%, 미확인 0 건). **App Check 초기화가 깨지면 이제 앱 전체가 죽는다** — 보안 계층 하나가
  > 꺼지는 문제가 아니라 모든 Firestore 읽기·쓰기가 거부된다. `firebase.ts` 의 App Check 블록을
  > 건드릴 때 이 전제를 잊지 말 것. 로컬에서 프로덕션 Firestore 에 붙으려면 디버그 토큰이
  > Console 에 등록돼 있어야 한다(에뮬레이터 경로는 무관).
  >
  > **2026-08-19 재측정**: Authentication 은 표본이 92→203 건으로 늘었는데 verified 는
  > **36%→31% 로 오히려 내려갔다.** "쌓이면 수렴한다"는 기대는 반증됐다 — 여전히 켜지 않는다.
  > **Storage 는 7일 측정치가 `총 0 중 0`** 이라 판단 근거 자체가 없다. 게다가 Storage 를 켜면
  > 다운로드 URL 을 `<img src>` 로 렌더하는 화면(피드백 첨부 이미지, **기관 고유번호증
  > `DocumentViewer`**)이 깨진다 — `<img>` 요청에는 `X-Firebase-AppCheck` 헤더가 붙지 않는다.
  > 수치·대상 파일 목록은 ADR-0008 "재측정 이력" 참고.

---

## 4. 체크리스트 (수정 작업 시)

1. [ ] `@sentry/react` import가 `sentryApi.ts` 이외 파일에 추가되지 않았는가? (`grep -rn "@sentry/react" src/`로 확인)
2. [ ] 새 노이즈 필터에 "왜 앱 버그가 아닌지" 주석을 달았는가?
3. [ ] `logger.error`와 `captureError`를 같은 에러에 중복 사용하지 않았는가?
4. [ ] App Check 초기화 코드(위치·프로바이더 분기)를 건드렸다면 Firestore 무한 로딩 회귀를 실기기/에뮬레이터로 확인했는가?
   **Firestore 는 enforce 가 켜져 있으므로**(2026-08-19~) 토큰 발급이 깨지면 무한 로딩이 아니라 전면 `permission-denied` 가 된다.
5. [ ] 필터 적용 후 Sentry Issues에서 노이즈 감소를 확인하되, 실제 버그 리포트가 사라지지 않았는지도 확인했는가?
6. [ ] App Check 프로바이더나 `firebase.json` CSP를 건드렸다면, 배포본 콘솔에 `Refused to connect ... recaptcha` 가 없는지 확인했는가? (`script-src`·`frame-src`·`connect-src` 에 `https://www.google.com` 이 모두 있어야 한다)
   — 단 이 로그는 **토큰 발급 실패의 증거가 아니다.** 발급 여부는 Firebase Console → App Check 의 제품별 verified 비율로만 판단한다.

## 검증

```bash
npm run type-check && npm run build
```

코드 게이트만으로는 부족한 항목이 둘 있다:

- **App Check 토큰 발급**: Firebase Console → App Check 의 **제품별 verified 비율**로만 판단한다.
  콘솔의 `Refused to connect ... recaptcha` 로그는 토큰 발급 실패의 증거가 아니다.
  Firestore 는 enforce 가 켜져 있어(2026-08-19~) 발급이 깨지면 전면 `permission-denied` 가 된다.
- **필터 효과**: Sentry Issues 에서 노이즈가 줄었는지, 그리고 **실제 버그 리포트가 함께
  사라지지 않았는지**를 둘 다 본다.
