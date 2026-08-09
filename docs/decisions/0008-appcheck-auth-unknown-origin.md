# ADR-0008: App Check — Authentication 미확인 요청 62% (원인 미규명) + enforce 보류

- **상태**: 부채 (원인 미규명, enforce 켜지 않음)
- **날짜**: 2026-08-09

## 맥락

2026-08-09 프로덕션 콘솔에 아래가 반복되는 것을 발견해 App Check 를 조사했다.

```
Refused to connect https://www.google.com/recaptcha/api2/clr?k=6Lc3J-...
violates the following Content Security Policy directive: "connect-src ..."
```

`firebase.json` CSP 의 `connect-src` 에만 `https://www.google.com` 이 빠져 있었고,
[#179](https://github.com/dreamworker0/Disability_Weekly_Activity_Record_Management/pull/179) 로 채웠다.

조사 과정에서 Firebase Console → App Check 의 제품별 수치를 확인했다(지난 7일, 2026-08-02~08-10):

| 제품 | 확인된 요청 | 확인되지 않음 |
|---|---|---|
| Cloud Firestore | **100%** | 0% |
| Authentication (프리뷰) | **36%** (33/92) | **64%** — 알 수 없는 출처 62%(57), 오래된 클라이언트 2%(2) |

**Authentication 의 "알 수 없는 출처 62%" 는 이 ADR 작성 시점까지 원인이 규명되지 않았다.**

## 검증한 것 — 그리고 기각된 가설들

조사 중 두 개의 가설을 세웠고 **둘 다 실측으로 반증**됐다. 같은 오진을 반복하지 않도록 기록한다.

### 기각 ① "CSP 누락으로 App Check 토큰이 발급되지 않는다"

콘솔의 CSP 위반만 보고 "App Check 가 무력화됐다"고 단정했으나, **Cloud Firestore 가 100% 확인됨**
이었다. 토큰은 정상 발급되고 있었다. 차단된 `recaptcha/api2/clr` 은 reCAPTCHA 의 **클라이언트 로깅**
경로이고, 실제 발급은 `frame-src` 로 이미 허용돼 있던 iframe 과 `*.googleapis.com` 을 통해 이뤄진다.
CSP 누락의 실제 영향은 **콘솔 노이즈**였다.
→ 관련 정정: [handle-sentry-and-appcheck 스킬](../../.agent/skills/handle-sentry-and-appcheck/SKILL.md) §3

### 기각 ② "앱 시작 구간의 Auth 요청이 App Check 밖에 있다"

App Check 는 [`src/lib/firebase.ts`](../../src/lib/firebase.ts) 에서만 초기화되는데, 시작 경로
([`src/main.tsx`](../../src/main.tsx))는 App Check 를 로드하지 않는
[`src/lib/firebaseAuth.ts`](../../src/lib/firebaseAuth.ts) 를 먼저 쓴다. 그래서 세션 복원 구간의
토큰 갱신이 무토큰으로 나갈 것이라 추정했다.

**실측 결과 반증됐다.** DevTools 로 `securetoken.googleapis.com/v1/token` 요청을 확인하니
`X-Firebase-AppCheck` 헤더가 정상적으로 붙어 있었다:

```
provider : recaptcha_v3
aud      : projects/disability-record-app
iat→exp  : 24시간 (TTL)
```

구조상 그 창(window)은 존재하지만, 실제로 그 사이에 Auth 네트워크 요청이 발생하지 않거나
무시할 만큼 드문 것으로 보인다. **코드 구조만 보고 원인이라 단정하지 말 것.**

### 함께 확인된 사실

- **App Check 토큰은 24시간 캐시된다.** 그래서 reCAPTCHA 통신과 그에 따른 CSP 위반이 매 페이지
  로드마다 나타나지 않는다. 콘솔에 에러가 안 보인다고 정상이라 단정할 수 없는 이유다.
- **네이티브 앱은 사용하지 않는다.** `android/`·`ios/` 프로젝트와
  `@capacitor-firebase/authentication` 이 존재하고 [`src/lib/auth.ts`](../../src/lib/auth.ts) 에
  네이티브 로그인 분기(`isNativeApp()`)가 있지만, 실제 배포·사용하지 않는다(2026-08 운영자 확인).
  네이티브 프로젝트에 App Check(Play Integrity / App Attest) 설정은 **없다** — 향후 네이티브를
  배포한다면 그때 이 수치가 실제로 오염되므로 함께 설정해야 한다.

## 남은 가설 (미검증)

저장소 코드만으로는 검증할 수 없다.

1. **앱 바깥에서 오는 요청.** Firebase 웹 API 키는 번들에 공개되어 있어 누구나 인증 엔드포인트를
   호출할 수 있고, 그런 요청은 정확히 "알 수 없는 출처"로 잡힌다 — **App Check 가 존재하는 이유
   그 자체**다. 7일간 92건이라는 작은 표본에서는 외부 탐색 수십 건만으로 62% 가 나온다.
   함께 잡힌 "오래된 클라이언트 2%" 도 앱 외부/구버전 클라이언트가 섞여 있다는 방증이다.
2. **App Check for Authentication 프리뷰의 커버리지 공백.** 일부 Auth 엔드포인트가 아직 토큰을
   요구·집계하지 않을 가능성.

검증하려면 GCP Console → Identity Platform 요청 로그에서 출처를 봐야 한다.

## 결정

**Authentication 의 App Check enforce 를 켜지 않는다.**

- 62% 의 정체가 규명되지 않은 상태에서 켜면 그 안에 실제 사용자가 섞여 있을 때 차단된다.
- App Check for Authentication 은 **프리뷰** 기능이다.
- enforce 를 켜지 않는 한 이 수치는 **모니터링 지표일 뿐 실해가 없다.**

**Cloud Firestore 는 100% 지만 즉시 켜지 않는다.** 지난 7일 표본이 92건으로 작아, 며칠 더 관측한
뒤 판단한다. **제품별로 따로 판단할 것** — 한 제품이 100% 라고 전체를 켜지 않는다.

## 해제 조건

아래를 모두 만족하면 제품 단위로 enforce 를 검토한다.

1. 해당 제품의 verified 비율이 **충분한 표본(최소 수백 건)에서 100% 에 근접**
2. 그 상태가 **최소 1~2주 유지**
3. 네이티브 앱을 배포했다면 Play Integrity / App Attest 설정 완료

## 관찰 방법

- **Firebase Console → App Check → 제품별 verified 비율.** 이것이 유일한 판단 근거다.
  콘솔의 CSP 위반 로그는 토큰 발급 실패의 증거가 아니다(기각 ① 참고).
- 요청 단위 확인: DevTools → Network → `googleapis` 필터 → 요청 클릭 → Request Headers 의
  `X-Firebase-AppCheck` 유무. (`identity` 로 필터하면 `securetoken` 이 빠지니 주의)
