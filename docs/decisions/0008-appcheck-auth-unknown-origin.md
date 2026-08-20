# ADR-0008: App Check — Authentication 미확인 요청 62% (원인 미규명) + enforce 보류

- **상태**: 부분 해소 — **Cloud Firestore 는 2026-08-19 enforce 적용**. Authentication·Storage 는 여전히 보류(원인 미규명 / 표본 없음)
- **날짜**: 2026-08-09
- **최종 재측정**: 2026-08-19 (아래 [재측정 이력](#재측정-이력) — 결정 유지)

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

> ⚠️ **2026-08-19 — 이 기각을 철회하고 가설을 되살린다.** 위 실측은 *어느* 갱신을 봤는지가
> 특정되지 않았다. 부팅 시점에 ID 토큰이 아직 유효했다면 그 창에서는 네트워크 요청 자체가
> 없고, 관찰된 갱신은 App Check 초기화 **이후**의 정기 갱신이었을 수 있다. 그렇다면 헤더가
> 붙어 있는 게 당연하며 **정작 문제의 요청은 관측되지 않은 것**이다.
> 되살아난 근거와 측정 절차는 [남은 가설](#남은-가설-미검증) 3 참고.

### 함께 확인된 사실

- **App Check 토큰은 24시간 캐시된다.** 그래서 reCAPTCHA 통신과 그에 따른 CSP 위반이 매 페이지
  로드마다 나타나지 않는다. 콘솔에 에러가 안 보인다고 정상이라 단정할 수 없는 이유다.
- **네이티브 앱은 사용하지 않는다.** `android/`·`ios/` 프로젝트와
  `@capacitor-firebase/authentication` 이 존재하고 [`src/lib/auth.ts`](../../src/lib/auth.ts) 에
  네이티브 로그인 분기(`isNativeApp()`)가 있지만, 실제 배포·사용하지 않는다(2026-08 운영자 확인).
  네이티브 프로젝트에 App Check(Play Integrity / App Attest) 설정은 **없다** — 향후 네이티브를
  배포한다면 그때 이 수치가 실제로 오염되므로 함께 설정해야 한다.

## 남은 가설 (미검증)

1·2 는 저장소 코드만으로 검증할 수 없다. 3 은 코드로 메커니즘까지 확인했고 브라우저 실측만 남았다.

1. **앱 바깥에서 오는 요청.** Firebase 웹 API 키는 번들에 공개되어 있어 누구나 인증 엔드포인트를
   호출할 수 있고, 그런 요청은 정확히 "알 수 없는 출처"로 잡힌다 — **App Check 가 존재하는 이유
   그 자체**다. 7일간 92건이라는 작은 표본에서는 외부 탐색 수십 건만으로 62% 가 나온다.
   함께 잡힌 "오래된 클라이언트 2%" 도 앱 외부/구버전 클라이언트가 섞여 있다는 방증이다.
2. **App Check for Authentication 프리뷰의 커버리지 공백.** 일부 Auth 엔드포인트가 아직 토큰을
   요구·집계하지 않을 가능성.
3. **부팅 창(window) — App Check 초기화 이전의 세션 복원 토큰 갱신.** (2026-08-19 추가, 유력)

1·2 를 검증하려면 GCP Console → Identity Platform 요청 로그에서 출처를 봐야 한다.

### 가설 3 — 부팅 창 (기각 ② 의 부활)

[`src/main.tsx`](../../src/main.tsx) 의 순서가 이렇다:

1. `import('./lib/firebaseAuth')` — **App Check 없이** 기본 Firebase 앱을 만든다
   (그 파일 주석: "firebase.ts와 달리 Firestore, Storage, Analytics, AppCheck를 로드하지 않음").
2. `await authReady` → `onAuthStateChanged` — **여기서 세션이 복원된다.** 저장된 ID 토큰이
   만료됐으면(TTL 1시간) SDK 가 `securetoken.googleapis.com/v1/token` 으로 갱신을 보낸다.
3. 콜백에서 사용자가 확인된 **뒤에야** `appEntry` → `firebase.ts` → `initializeAppCheck` 가 돈다.

즉 2번의 갱신 요청은 App Check 가 존재하기도 전에 나간다. 로그인 사용자가 1시간 이상 지나
앱을 다시 열 때마다 미확인 Auth 요청이 1건씩 생긴다.

**이 가설을 되살린 결정적 증거는 제품 간 비대칭이다.** ADR 작성 시점에는 없던 수치다:

| | 알 수 없는 출처 |
|---|---|
| Cloud Firestore (2.7만 건) | **0 건** |
| Authentication (203 건) | **138 건 (68%)** |

- 가설 1(앱 바깥 요청)은 *왜 Auth 만 골라 때리고 Firestore 는 한 번도 안 건드렸는지* 를
  설명하기 어렵다.
- 가설 3 은 이 비대칭을 정확히 설명한다 — **그 창에서 일어나는 네트워크 요청은 Auth 토큰
  갱신뿐이고, Firestore 는 그 시점에 로드조차 되지 않는다.** Firestore 오염이 0 인 것이
  당연해진다.
- 비율도 앉는다: 콜드 로드(미확인) 138 대 앱을 켜둔 채 도는 이후 갱신(확인됨) 63.

#### 측정 절차 — 기각 ② 의 함정을 피하는 법

핵심은 **토큰이 만료된 상태의 콜드 로드**를 잡는 것이다. 그냥 새로고침하면 토큰이 유효해
갱신 요청 자체가 없거나, App Check 초기화 이후의 갱신만 보게 된다(= 기각 ② 의 오탐).

1. 로그인 후 **1시간 이상** 방치한다. (또는 DevTools → Application → Local Storage 의
   `firebase:authUser:{apiKey}:[DEFAULT]` 항목에서 토큰을 만료시킨다)
2. DevTools → Network → **Preserve log 켜기** → 필터 `securetoken`.
3. 새 탭에서 앱을 연다. 네트워크를 Slow 3G 로 조이면 부팅 창이 늘어나 순서가 뚜렷해진다.
4. **첫 번째** `token` 요청의 Request Headers 에 `X-Firebase-AppCheck` 가 있는지 본다.
   없으면 가설 확정.

#### 확정되면 고치는 법 (미적용)

`firebaseAuth.ts` 에서도 App Check 를 먼저 초기화하면 된다. 다만 경량 진입점의 존재 이유가
**비인증 방문자 번들 ~300KB 절감**이므로, 랜딩 방문자에게까지 App Check + reCAPTCHA 를
로드시키면 그 이득이 사라진다.

이 프로젝트는 `browserLocalPersistence`(localStorage 기반)를 쓰므로 저장된 세션 유무를
**동기적으로** 즉시 알 수 있다 — 그것으로 갈라주면 비용 없이 갭만 닫힌다:

```ts
const hasStoredSession = !!localStorage.getItem(`firebase:authUser:${firebaseConfig.apiKey}:[DEFAULT]`);
// 세션 있음 → 어차피 appEntry 로 갈 사용자다. App Check 를 여기서 미리 초기화한다.
// 세션 없음 → 랜딩 방문자. 경량 번들 그대로 둔다.
```

⚠️ 초기화 위치를 옮기는 변경이므로 **Firestore 무한 로딩 회귀**(`firebase.ts` 의 "App Check
동기 초기화" 주석 참고)를 실기기로 확인해야 한다. 그리고 **Firestore enforce 가 켜진 상태**라
App Check 초기화가 깨지면 앱 전체가 `permission-denied` 로 죽는다.

## 재측정 이력

### 2026-08-19 (지난 7일: 8/13~8/20) — 결정 유지, 두 제품 모두 enforce 보류

| 제품 | 확인된 요청 | 확인되지 않음 | 콘솔 상태 |
|---|---|---|---|
| Cloud Firestore | **100%** (2.7만/2.7만) | 0% — 알 수 없는 출처 0, 오래된 클라이언트 0, 잘못된 요청 <1%(20) | 모니터링 → **적용** |
| Authentication (프리뷰) | **31%** (63/203) | **69%** — 알 수 없는 출처 68%(138), 오래된 클라이언트 1%(2) | 모니터링 |
| Storage | — | — | **적용되지 않음, 측정치 `총 0 중 0`** |

**Authentication — 열흘 전보다 나빠졌다.** 표본은 92→203 건으로 늘었는데 verified 는 36%→31% 로
내려갔다. 일별 그래프도 8/18 에 10% 대까지 떨어졌다가 8/19 에 100% 로 튀는 등 진폭이 크다.
"표본이 쌓이면 100% 로 수렴할 것"이라는 기대는 실측으로 지지되지 않았다. 해제 조건 ①·② 모두
미달이므로 **켜지 않는다** — [남은 가설](#남은-가설-미검증) 1(앱 바깥 요청) 은 여전히 미검증이다.

**Cloud Firestore — 해제 조건을 모두 채웠다.** 지난 7일 **2.7만 건에서 verified 100%**,
알 수 없는 출처와 오래된 클라이언트가 **각각 0 건**이다. 조건 ①(수백 건 이상)을 두 자릿수 배로
넘겼고, 8/9 측정도 100% 였으므로 ②(1~2주 유지)도 충족한다. ③ 은 네이티브 미배포라 해당 없고,
⑤ 는 같은 날 처리했다. **Auth 를 막고 있는 "알 수 없는 출처" 가 Firestore 에는 한 건도 없다** —
그 트래픽이 인증 엔드포인트만 두드리는 앱 외부 요청이라는 방증이고,
[남은 가설](#남은-가설-미검증) 1 을 지지한다. → 아래 [결정 변경](#2026-08-19-결정-변경--cloud-firestore-enforce-적용) 참고.

**Storage 는 표본이 0 건이라 판단 자체가 불가능하다.** 해제 조건 ① 의 충족 여부를 확인할 방법이
없는 상태에서 켜는 것은 근거 없는 조치다. 더구나 얻을 이득이 거의 없다 — 클라이언트가 Storage 에
직접 쓰는 경로는 [`FeedbackForm.tsx`](../../src/components/common/FeedbackForm.tsx) 의 피드백
이미지 업로드 하나뿐이고 `storage.rules` 에서 uid·5MB·`image/*` 로 이미 좁게 제한돼 있다. 기관
고유번호증 업로드는 Cloud Function
[`submitOrgApplication`](../../functions/src/api/submitOrgApplication.ts) 이 Admin SDK 로
처리하므로 **애초에 App Check 적용 대상이 아니다.**

### ⚠️ Storage enforce 는 다운로드 URL 을 `<img src>` 로 쓰는 화면을 깬다

Storage 를 켜기 전 반드시 선행 처리해야 하는 항목이다. 브라우저가 `<img>` 로 보내는 요청에는
SDK 를 거치지 않으므로 `X-Firebase-AppCheck` 헤더가 붙지 않는다. 현재 Storage 다운로드 URL 을
그대로 `<img src>` 에 넣는 곳:

- [`superAdmin/FeedbackItem.tsx`](../../src/components/superAdmin/FeedbackItem.tsx) — 피드백 첨부 이미지 썸네일
- [`superAdmin/FeedbackManagement.tsx`](../../src/components/superAdmin/FeedbackManagement.tsx) — 이미지 확대 모달
- [`common/DocumentViewer.tsx`](../../src/components/common/DocumentViewer.tsx) — 기관 고유번호증 사본
  ([`OrgCard.tsx`](../../src/components/superAdmin/OrgCard.tsx)·[`OrgAppCard.tsx`](../../src/components/superAdmin/OrgAppCard.tsx) 에서 사용)

즉 enforce 를 켜면 **superAdmin 기관 승인 화면에서 고유번호증이 안 보이게 될 수 있다.**
함수 프록시나 서명 URL 로 전환하기 전에는 켜지 말 것.

## 결정

**Authentication 의 App Check enforce 를 켜지 않는다.**

- 62% 의 정체가 규명되지 않은 상태에서 켜면 그 안에 실제 사용자가 섞여 있을 때 차단된다.
- App Check for Authentication 은 **프리뷰** 기능이다.
- enforce 를 켜지 않는 한 이 수치는 **모니터링 지표일 뿐 실해가 없다.**

**Cloud Firestore 는 100% 지만 즉시 켜지 않는다.** 지난 7일 표본이 92건으로 작아, 며칠 더 관측한
뒤 판단한다. **제품별로 따로 판단할 것** — 한 제품이 100% 라고 전체를 켜지 않는다.
(이 문단은 아래 결정 변경으로 대체됐다. "92건" 은 Auth 의 건수였고, Firestore 의 절대 건수는
이때 기록되지 않았다 — 제품별 수치는 각각 적을 것.)

### 2026-08-19 결정 변경 — Cloud Firestore enforce 적용

**Cloud Firestore 만 enforce 를 켠다.** 근거는 위 [재측정 이력](#재측정-이력) — 2.7만 건 표본에
verified 100%, 미확인 요청 0 건. 콘솔 확인 다이얼로그에서도 미등록 앱 없음, 오래된 클라이언트
0% 로 차단 대상이 없음을 확인했다. 등록된 앱은 `Disability Activity Web App` 하나뿐이다.

**Authentication(31%)·Storage(표본 0) 는 그대로 둔다.** 이 ADR 의 원래 결정이 유지된다.

켠 뒤 감시할 것:

- **`잘못된 요청` 20건(0.07%) 은 이제 거부된다.** 알 수 없는 출처가 0 건인 점으로 보아 만료·변조
  토큰일 가능성이 높지만, Sentry 의 `permission-denied` 추이를 며칠 확인한다. 앱은 이 에러에
  자동 로그아웃하지 않는다(AI_RULES) — 사용자가 튕기는 사고로는 번지지 않는다.
- **로컬 개발이 프로덕션 Firestore 에 붙는 경우 디버그 토큰 등록이 필수가 된다.**
  (Console → App Check → `앱` 탭 → 디버그 토큰 관리. `VITE_APPCHECK_DEBUG_TOKEN` 참고)
  에뮬레이터 경로(`VITE_USE_EMULATORS=true`)는 App Check 초기화를 건너뛰므로 무관하다.
- **롤백**: 같은 행의 `⋮` → 모니터링으로 되돌린다. 적용·해제 모두 전파에 최대 15분 걸리므로,
  누른 직후의 동작만 보고 성패를 판단하지 말 것.

## 해제 조건

아래를 모두 만족하면 제품 단위로 enforce 를 검토한다.

1. 해당 제품의 verified 비율이 **충분한 표본(최소 수백 건)에서 100% 에 근접**
2. 그 상태가 **최소 1~2주 유지**
3. 네이티브 앱을 배포했다면 Play Integrity / App Attest 설정 완료
4. **Storage 한정** — 다운로드 URL 을 `<img src>` 로 렌더하는 경로를 함수 프록시·서명 URL 로
   먼저 정리 (위 [재측정 이력](#재측정-이력) 참고)
5. **App Check 가 꺼진 채 배포되는 경로가 막혀 있을 것** — `VITE_RECAPTCHA_V3_SITE_KEY` 가 없으면
   [`firebase.ts`](../../src/lib/firebase.ts) 는 경고만 남기고 App Check 를 조용히 비활성화한다.
   지금은 보안 계층 하나가 꺼지는 정도지만 **enforce 상태에서 이 빌드가 나가면 전 사용자 차단**이다.
   → *2026-08-19 처리 완료*: `deploy.yml` 의 `Validate .env` 키 목록에 추가해 빌드 전에 실패시키고,
   런타임에서도 비활성 상태면 Sentry 로 보고한다.

## 관찰 방법

- **Firebase Console → App Check → 제품별 verified 비율.** 이것이 유일한 판단 근거다.
  콘솔의 CSP 위반 로그는 토큰 발급 실패의 증거가 아니다(기각 ① 참고).
- 요청 단위 확인: DevTools → Network → `googleapis` 필터 → 요청 클릭 → Request Headers 의
  `X-Firebase-AppCheck` 유무. (`identity` 로 필터하면 `securetoken` 이 빠지니 주의)
