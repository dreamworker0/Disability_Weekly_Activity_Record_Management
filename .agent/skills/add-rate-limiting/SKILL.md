---
name: add-rate-limiting
description: 새 Cloud Function(onCall/onRequest)에 Rate Limiting을 적용하는 절차 가이드. Firestore 기반 + Remote Config 연동 아키텍처.
---

# Rate Limiting 적용 스킬

## 아키텍처 개요

```
클라이언트 요청
    │
    ▼
onCall 함수 (인증 확인)
    │
    ▼
checkRateLimitByUid()
    ├─ Remote Config에서 최신 한도 조회 (5분 캐시)
    │   └─ 실패 시 DEFAULT_RATE_LIMITS 폴백
    ├─ Firestore `rateLimits/{uid}_{functionName}` 문서 조회
    │   └─ 윈도우 내 호출 횟수 확인
    ├─ 한도 초과 → HttpsError("resource-exhausted") throw
    └─ 통과 → 호출 횟수 +1 기록, 비즈니스 로직 진행
```

---

## 적용 절차

### Step 1: 한도 정의 (`utils/constants.ts`)

`DEFAULT_RATE_LIMITS` 객체에 새 함수의 한도를 추가한다:

```ts
export const DEFAULT_RATE_LIMITS: Record<string, { max: number; windowSec: number }> = {
    // ... 기존 항목 ...
    newFunctionName: { max: 5, windowSec: 60 },  // 분당 5회
};
```

**한도 설정 기준:**

| 함수 유형 | 권장 한도 | 이유 |
|----------|:--------:|------|
| 결제/주문 | 5회/분 | 결제 남용 방지 |
| AI API 호출 | 5회/5분 | Gemini API 비용 제어 |
| 알림톡/이메일 | 3회/시간 | 스팸 방지 + 발송 비용 |
| 기관 가입/탈퇴 | 3~5회/시간 | 반복 호출 방지 |
| OCR/문서 분석 | 3회/분 | 무거운 연산 보호 |
| 일반 API | 10회/분 | 기본 보호 |

### Step 2: import 및 호출

```ts
import { checkRateLimitByUid } from "../utils/rateLimit";
import { RATE_LIMITS } from "../utils/constants";

// 인증 확인 직후, 비즈니스 로직 직전에 호출
await checkRateLimitByUid(
    "newFunctionName",
    request.auth.uid,
    RATE_LIMITS.newFunctionName.max,
    RATE_LIMITS.newFunctionName.windowSec
);
```

**비인증 엔드포인트**의 경우 IP 기반 제한 사용:

```ts
import { checkRateLimitByIp } from "../utils/rateLimit";

const ip = request.rawRequest?.ip || "unknown";
await checkRateLimitByIp(
    "publicEndpoint",
    ip,
    RATE_LIMITS.publicEndpoint.max,
    RATE_LIMITS.publicEndpoint.windowSec
);
```

### Step 3: index.ts에 함수 등록 (기존 절차대로)

---

## 현재 적용 현황 (2026-06-18)

### uid 기반 (인증 사용자)

| 함수 | 한도 | 용도 |
|------|:----:|------|
| `ocrDocument` | 3회/분 | OCR 분석 비용 방지 |
| `askAI` | 5회/분 | Gemini API 비용 방지 |
| `joinOrganization` | 5회/시간 | 가입 반복 호출 방지 |
| `sendApprovalEmail` | 10회/시간 | 이메일 발송 제한 |
| `sendAdminNotice` | 20회/시간 | 공지 발송 제한 |
| `confirmPayment` | 5회/분 | 결제 남용 방지 |
| `createOrder` | 5회/분 | 주문 폭주 방지 |
| `regenerateFeedbackDraft` | 5회/5분 | AI 비용 방지 |
| `sendBulkReminder` | 3회/시간 | 알림톡 스팸 방지 |
| `withdrawOrganization` | 3회/시간 | 반복 호출 방지 |

### IP/이메일 기반 (비인증)

| 함수 | 한도 | 용도 |
|------|:----:|------|
| `submitOrgApplication` | 3회/시간 (이메일) | 기관 신청 스팸 방지 |
| `submitPublicFeedback` | 5회/시간 (이메일) | 피드백 스팸 방지 |
| `holidayProxy` | 10회/시간 (IP) | API 남용 방지 |

### 제외 대상

| 함수 | 제외 이유 |
|------|----------|
| `disableUser` | admin 전용 + DB 검증으로 충분 |
| `restoreUser` | superAdmin 전용 |
| `generateFeedbackDraft` | Firestore 트리거 (사용자 직접 호출 불가) |
| 트리거 함수 전체 | 시스템이 호출, 사용자 호출 불가 |
| 스케줄러 함수 전체 | Cloud Scheduler가 호출, 사용자 호출 불가 |

---

## Remote Config 연동

운영 중 한도를 **재배포 없이** 즉시 변경할 수 있다:

1. Firebase Console → Remote Config
2. `RATE_LIMITS` 키에 JSON 형태로 한도 설정
3. `rateLimit.ts`가 5분 캐시로 Remote Config 값을 자동 조회
4. 조회 실패 시 `DEFAULT_RATE_LIMITS` 폴백

---

## 주의사항

1. **Firestore 비용**: Rate Limit 체크마다 1 read + 1 write. 대량 트래픽 함수는 비용 고려
2. **한도 설정 시**: 정상 사용 패턴을 분석한 뒤 여유를 두고 설정 (너무 낮으면 UX 저하)
3. **에러 메시지**: `resource-exhausted` 코드가 반환되면 프론트엔드에서 "잠시 후 다시 시도해주세요" 안내
4. **테스트**: 에뮬레이터에서는 Rate Limiting이 동작하므로 테스트 시 한도를 높이거나 `.secret.local`에서 조정
