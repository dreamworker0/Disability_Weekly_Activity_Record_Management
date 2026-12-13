---
name: add-rate-limiting
description: 새 Cloud Function(onCall/onRequest)에 Rate Limiting을 적용하는 절차 가이드. Firestore 기반 + Remote Config 연동 아키텍처.
---

# Rate Limiting 적용 스킬

유틸 본체는 `functions/src/utils/rateLimit.ts`, 기본 한도는 `functions/src/utils/constants.ts`에 있다.

## 아키텍처 개요

```
클라이언트 요청
    │
    ▼
onCall/onRequest 함수 (인증 확인)
    │
    ▼
checkRateLimitByUid(functionName, uid, max, windowSec)
    ├─ Firestore `_rateLimits/{functionName}:{uid}:{windowKey}` 문서를
    │   트랜잭션으로 읽고 카운트 +1 (windowKey = 윈도우 시작 타임스탬프)
    ├─ 한도 초과 → HttpsError("resource-exhausted") throw
    ├─ 통과 → 비즈니스 로직 진행
    └─ Firestore 오류 → 기본은 경고 로그만 남기고 통과 (fail-open)
                        `{ failClosed: true }` 를 준 호출부는 HttpsError("unavailable") 로 거부
```

- `checkRateLimitByUid`: 초과 시 **throw** — 호출부는 그냥 `await`만 하면 된다.
- `checkRateLimitByIp`: 초과 여부를 **boolean으로 반환** — 호출부가 직접 분기해야 한다.
- `checkGlobalRateLimit`: 호출자와 무관한 **전역** 카운터. 키를 갈아 끼울 수 있는 비인증 엔드포인트의 최종 방어선(§ 키 선택).
- 한도 값은 **반드시** `await getRateLimits(name)` 으로 가져온다. 리터럴로 박으면 조이려는 순간 재배포가 필요해진다(아래 참고).

---

## 키 선택 — "그 키를 공격자가 정할 수 있는가"

레이트리밋은 **키가 곧 상한의 단위**다. 호출자가 키를 마음대로 바꿀 수 있으면 상한이 없는 것과 같다.

| 엔드포인트 유형 | 키 | 비고 |
|---|---|---|
| 인증된 onCall | `request.auth.uid` | uid 는 Auth 가 정하므로 안전 |
| onRequest(프록시 등) | 클라이언트 IP | `checkRateLimitByIp` |
| **비인증 onCall** | 입력 식별자 **+ IP + 전역** | 아래 참고 |

> **실제 사례**: `submitOrgApplication` 은 비인증 공개 엔드포인트인데 키가 `applicantEmail`
> **하나**였다. 그 값은 공격자가 정하므로 이메일만 갈아 끼우면 상한이 없었고, 호출 1건이
> Gemini OCR 2회(신청 + 자동승인 트리거) + Storage 5MB 쓰기 + `organizations` 문서 1건이었다.
> 지금은 ① 이메일 ② `clientIpOf(request.rawRequest)` ③ `checkGlobalRateLimit` 세 겹이다.

**순서는 좁은 키 → 넓은 키다.** 전역을 먼저 세면 좁은 키에서 거부될 요청도 전역 카운터를
소비한다 — 한 사람이 한 IP 로 전역 상한만큼 두드리면(중간부터는 IP 키가 거부해도) 그날의
전역 상한이 바닥나 **정상 사용자가 전면 차단**된다. 상한이 방어가 아니라 서비스 거부 수단이
되는 것이다. 좁은 키를 통과한 요청만 전역을 소비하게 하면, 한 IP 가 전역에 넣을 수 있는 양이
IP 한도로 묶인다.

```ts
import { checkGlobalRateLimit, checkRateLimitByUid, clientIpOf } from "../utils/rateLimit";

const failClosed = { failClosed: true } as const;

// ① 가장 좁은 키부터
const u = await getRateLimits("myFn");
await checkRateLimitByUid("myFn", email, u.max, u.windowSec, failClosed);

// ② IP
const i = await getRateLimits("myFnIp");
await checkRateLimitByUid("myFnIp", clientIpOf(request.rawRequest), i.max, i.windowSec, failClosed);

// ③ 전역은 **마지막** — 여기까지 온 요청만 전역 카운터를 소비한다
const g = await getRateLimits("myFnGlobal");
await checkGlobalRateLimit("myFn", g.max, g.windowSec, failClosed);
```

`clientIpOf` 는 `x-forwarded-for` 를 **뒤에서부터** 읽어 Google 프론트엔드가 덧붙인 실제 접속 주소를
쓴다 — 첫 항목은 보내는 사람이 꾸밀 수 있어, 요청마다 바꾸면 IP 상한을 끝없이 피하고 전역 상한을 소진시킬
수 있었다(2026-12 보안 점검 10번). 부하분산기·사설망 주소(35.191/16, 130.211/22, 10/8 등)는 건너뛴다.
IP 모양이 아니면 `"unknown"` 으로 접는다 — 문자를 걸러 잔재를 남기면 서로 다른 입력이 같은 키로 뭉쳐
카운트가 뒤섞인다.

---

## fail-open vs fail-closed

기본은 **fail-open** 이다: Firestore 접근이 실패하면 통과시킨다. 레이트리밋 저장소 장애가 곧
기능 전면 중단이 되지 않게 하는 의도된 선택이다.

그 트레이드오프가 성립하지 않는 곳이 있다 — **호출 한 번이 곧 돈**인 엔드포인트에서는 리밋이
꺼진 창이 곧 비용 남용 창이다. 그런 곳은 `{ failClosed: true }` 로 거부(`unavailable`)를 택한다.

| 현재 fail-closed 인 함수 | 호출 1건의 비용 |
|---|---|
| `ocrDocument` | Gemini OCR 1회 (R4 로 상시 워밍을 끈 512MiB 함수) |
| `askAI` | Gemini 토큰 |
| `submitOrgApplication` (3개 키 전부) | Gemini OCR 2회 + Storage 5MB + 문서 생성 |

새로 켤 때 판단 기준: **거부되면 사용자가 재시도할 수 있는가**. 일회성·재시도 가능 작업은
fail-closed 로 둘 수 있고, 상시 화면이 의존하는 조회는 fail-open 을 유지한다.

---

## 적용 절차

### Step 1: 한도 결정

**한도 설정 기준:**

| 함수 유형 | 권장 한도 | 이유 |
|----------|:--------:|------|
| 결제/주문 | 5회/분 | 결제 남용 방지 |
| AI API 호출 | 5회/5분 | Gemini API 비용 제어 |
| 알림톡/이메일 | 3회/시간 | 스팸 방지 + 발송 비용 |
| 기관 가입/탈퇴 | 3~5회/시간 | 반복 호출 방지 |
| OCR/문서 분석 | 3회/분 | 무거운 연산 보호 |
| 일반 API | 10회/분 | 기본 보호 |

한도는 `functions/src/utils/constants.ts` 의 `DEFAULT_RATE_LIMITS` 에 **반드시 키를 추가**한다(폴백 겸 기본값).

> 2026-08 이전에는 "리터럴로 넘겨도 된다"고 안내했고, 실제로 6개 호출부가 동기 alias(`RATE_LIMITS`)를,
> 3개가 리터럴을 쓰고 있었다. 그 결과 **Remote Config 조정 경로가 실질적으로 죽어 있었다** —
> 한도를 바꾸려면 재배포가 필요했고, 정작 조여야 하는 순간(비용 스파이크·남용)에 가장 느린
> 수단만 남는다. alias 는 제거했고 전 호출부를 `getRateLimits()` 로 옮겼다. 새 호출부도 같다.

```ts
// functions/src/utils/constants.ts — as const 객체. 키를 추가하면
// RateLimitKey 타입과 getRateLimits()에서 곧바로 쓸 수 있다.
export const DEFAULT_RATE_LIMITS = {
    // ... 기존 항목 ...
    newFunctionName: { max: 5, windowSec: 60 },  // 분당 5회
} as const;
```

```ts
// 호출부 — 반드시 await 로 가져온다
import { getRateLimits } from "../utils/constants";

const rl = await getRateLimits("newFunctionName");
await checkRateLimitByUid("newFunctionName", uid, rl.max, rl.windowSec);
```

### Step 2: import 및 호출 (실제 코드 패턴)

**uid 기반 (onCall, 초과 시 throw)** — 인증 확인 직후, 비즈니스 로직 직전에 호출:

```ts
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";

const rl = await getRateLimits("askAI");
// 비용이 드는 함수는 fail-closed (위 § fail-open vs fail-closed)
await checkRateLimitByUid("askAI", uid, rl.max, rl.windowSec, { failClosed: true });
```

리터럴 한도(`5, 60`)나 제거된 동기 alias(`RATE_LIMITS.askAI.max`)를 쓰지 않는다 — 둘 다
Remote Config 조정 경로 밖이다. alias 는 2026-08 에 제거됐고 컴파일도 되지 않는다.

> 비인증이지만 이메일 등 식별자가 있으면 uid 자리에 그 값을 넣어 재사용한다. 단 **그 값만으로는
> 부족하다** — 위 § "키 선택" 의 3겹 패턴을 쓴다.

**IP 기반 (onRequest, boolean 반환)** — 반환값을 반드시 분기. 현재 onRequest 함수는 없다(유일했던 `holidayProxy` 는 2026-11 삭제) — 새로 만들 때의 형태:

```ts
import { checkRateLimitByIp } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";

const rateLimit = await getRateLimits("myHttpFn");   // DEFAULT_RATE_LIMITS 에 키 추가 → Remote Config 로 조정
const exceeded = await checkRateLimitByIp("myHttpFn", ip, rateLimit.max, rateLimit.windowSec);
if (exceeded) {
    res.status(429).json({ error: "요청이 너무 많습니다." });
    return;
}
```

### Step 3: index.ts에 함수 등록 (기존 절차대로)

---

## 현재 적용 현황 — 문서 스냅샷 대신 직접 조회

적용 함수 목록은 코드보다 빨리 늙으므로 여기 표로 두지 않는다. 항상 직접 확인한다:

```bash
grep -rn "checkRateLimit" functions/src/
```

- `DEFAULT_RATE_LIMITS`의 현재 키: `functions/src/utils/constants.ts` 상단 참조. 모든 호출부가 이 표를 거치므로 표에 없는 키를 쓰면 컴파일이 깨진다(리터럴 우회 경로 없음).

**적용 제외 원칙** (Rate Limiting이 불필요한 함수):

| 대상 | 제외 이유 |
|------|----------|
| Firestore 트리거 — **단, 아래 예외** | 시스템이 호출, 사용자 직접 호출 불가 |
| 스케줄러 함수 전체 | Cloud Scheduler가 호출 |
| superAdmin/admin 전용 + 서버측 권한 검증이 있는 함수 | 호출자 자체가 강하게 제한됨 (예: disableUser, restoreUser) |

> ⚠️ **트리거 예외 — 클라이언트가 쓸 수 있는 문서의 생성/쓰기 트리거가 비용·발송을 낸다면
> 그 트리거는 사실상 공개 엔드포인트다.** 사용자는 트리거를 "호출"하지 못해도 문서를 반복
> 생성해 **발화**시킬 수 있다. `generateFeedbackDraft`(feedbacks onCreate → Gemini + Discord)가
> 이 구멍이었다 — 비로그인 경로(`submitPublicFeedback`)에는 3중 상한이 있었지만 로그인 사용자의
> `addDoc` 경로는 상한이 없었다(2026-10 수정). 이런 트리거는 **트리거 안에서** 문서의 작성자
> 필드(rules 가 `== request.auth.uid` 로 고정한 값)를 키로 `checkRateLimitByUid(..., { failClosed: true })`
> 를 걸고, 거부되면 throw 하지 말고 부수효과만 건너뛴다. rules 쪽에는 본문 크기 상한을 함께 둔다.

---

## Remote Config 연동

모든 호출부가 `getRateLimits()`를 쓰므로 한도는 **재배포 없이** 조정할 수 있다:

1. Firebase Console → Remote Config
2. 파라미터 키 **`rate_limits`**에 JSON 설정: `{"askAI": {"max": 5, "windowSec": 60}, ...}`
3. `getRateLimits()`(functions/src/utils/constants.ts)가 서버 템플릿을 5분 인메모리 캐시로 조회
4. 조회 실패·미설정 시 `DEFAULT_RATE_LIMITS` 폴백

---

## 주의사항

1. **Firestore 비용**: 체크마다 트랜잭션 1회(read + write). 대량 트래픽 함수는 비용 고려. 만료 문서 정리는 스케줄러가 아니라 `_rateLimits` 컬렉션 `expiresAt` 필드 TTL 정책으로 처리한다 — 콘솔 수동 설정이 아니라 `firestore.indexes.json` `fieldOverrides` 에 코드로 둔다(배포가 적용, 2026-11 이전에는 어디에도 걸려 있지 않아 만료 문서가 쌓였다). 정리 스케줄러는 비용 문제로 해제됨 — rateLimit.ts 주석 참고.
2. **fail-open**: Firestore 장애 시 Rate Limit은 기본적으로 무시되고 요청이 통과한다(기능 차단 방지). 비용이 드는 엔드포인트는 `{ failClosed: true }` 로 거부한다 — 위 § "fail-open vs fail-closed" 참고.
3. **한도 설정 시**: 정상 사용 패턴을 분석한 뒤 여유를 두고 설정 (너무 낮으면 UX 저하).
4. **에러 메시지**: `resource-exhausted` 코드가 반환되면 프론트엔드에서 "잠시 후 다시 시도해주세요" 안내.
5. **테스트**: 단위 테스트는 `functions/src/__tests__/rateLimit.test.ts`(정리 스케줄러), `rateLimitFailClosed.test.ts`(fail-open/closed 경계·전역 상한·`clientIpOf`), `submitOrgApplicationRateLimitOrder.test.ts`(**검사 순서** — 좁은 키가 거부되면 전역을 소비하지 않는다) 참고. 에뮬레이터에서도 카운트가 실제로 누적되므로 반복 테스트 시 한도에 걸릴 수 있다 — `_rateLimits` 컬렉션 문서를 지우거나 윈도우 경과를 기다린다.
