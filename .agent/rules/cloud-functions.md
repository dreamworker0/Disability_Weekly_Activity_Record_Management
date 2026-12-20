---
description: Cloud Functions 코딩 컨벤션. functions/ 디렉터리의 코드를 작성하거나 수정할 때 반드시 따른다.
---

# ☁️ Cloud Functions 코딩 컨벤션

이 문서는 `functions/` 디렉터리의 Cloud Functions 백엔드 코드를 작성할 때 따라야 할 규칙이다.

> 프론트엔드(React) 코드 규칙은 `coding-conventions.md`를 참고한다.

---

## 1. 기술 스택

- **런타임**: Node.js 24 (`firebase.json` `nodejs24`, `engines.node: "24"`)
  - **1세대(Gen1) 함수 금지** (`firebase-functions/v1` import 금지 — R21): Gen1 은 `nodejs24` 를 지원하지 않고, 런타임은 코드베이스 단위라 Gen1 함수 하나가 **배포 전체를 실패**시킨다(2026-12-07: `Runtime "nodejs24" is not supported on GCF Gen1`). 2세대 대응이 없는 Auth 삭제 트리거(`auth.user().onDelete`)는 정기 대조로 대신한다 — `nightlyMaintenance` 의 `anonymizeDeletedAuthUsers`.
- **모듈 시스템**: 소스는 `import`/`export` 문법을 쓰지만 **빌드 산출물은 CommonJS** 다
  (`functions/tsconfig.json` 의 `module: "commonjs"`, `functions/package.json` 에 `"type": "module"` 없음).
  그래서 `utils/sentry.ts` 의 지연 `require()` 가 성립한다 — 빌드 방식을 ESM 으로 바꾸지 말 것.
- **Firebase**: `firebase-admin` v13, `firebase-functions` v7 (2nd gen)
- **주요 라이브러리**: `@google/genai`, `@sentry/node`, `nodemailer`, `uuid`

> ⛔ `googleapis`는 재도입 금지 목록(R7)에 있다 — [do-not-reintroduce.md](do-not-reintroduce.md) 참고. 필요하면 개별 `@google-cloud/*` 클라이언트만 추가한다. 정확한 버전은 `functions/package.json`이 기준이다.

---

## 2. 파일 구조 규칙

### 2.1 모듈 분리 원칙

- **1개 파일 = 1개 기능 영역**: 파일 이름이 기능을 대표 (예: `ocrDocument.ts`, `getOrgDocument.ts`)
- **index.ts는 등록만**: 비즈니스 로직 없이 `import` + `export` 만 작성
- **헬퍼 모듈**: 여러 함수에서 공유하는 로직은 별도 파일로 분리 (예: `calendarSync.ts`, `helpers.ts`)

### 2.2 index.ts 등록 패턴

```ts
// 섹션 주석으로 그룹핑
// ========================
// 기능 이름 (한글)
// ========================
export { functionName } from "./fileName";
```

### 2.3 Firebase Admin 초기화

```ts
// index.ts에서 최초 1회만 호출
import { initializeApp } from "firebase-admin/app";
initializeApp();

// 개별 모듈에서는 서비스만 가져옴
import { getFirestore } from "firebase-admin/firestore";
const db = getFirestore();
```

---

## 3. 함수 유형별 필수 설정

> 상세 코드 템플릿은 [add-cloud-function 스킬](../skills/add-cloud-function/SKILL.md)을 참고한다.

### 3.1 공통 필수 설정

| 설정 | 값 | 이유 |
|------|-----|------|
| `region` | `asia-northeast3` (서울) | 사용자가 한국에 집중, 지연 최소화 |
| `cors` | `true` (HTTP 함수) | 프론트엔드에서 직접 호출 시 CORS 필요 |
| `timeZone` | `Asia/Seoul` (스케줄 함수) | 한국 시간 기준으로 실행 |
| `retryCount` | `0` (스케줄 함수) | 중복 실행 방지 |

### 3.2 무거운 작업

기본값(`256MiB`, `60s`)으로 부족한 경우에만 명시한다:
- OCR/AI 함수: `memory: "512MiB"`, `timeoutSeconds: 120`
- 백업/아카이빙: `memory: "1GiB"`, `timeoutSeconds: 540`
  - 예외: `weeklyMaintenance` 는 `timeoutSeconds: 720` (백업 완료 대기 480초 + 뒤 작업 240초, 2026-12-20)

### 3.3 Firestore 트리거 무한 루프 방지

트리거가 같은 문서를 수정하는 경우 반드시 제어 장치를 둔다:
- `syncSource` 플래그: 외부 동기화(캘린더 등)로 인한 업데이트를 구별
- 변경 필드 비교: `before.data()` vs `after.data()`에서 실제 변경이 있을 때만 동작

### 3.4 데이터 무결성 및 동시성 제어 활용

- **트랜잭션(Transaction) 필수 적용**: `createActivityRecordSafe` 등 데이터 정합성이 중요하거나, 동시에 여러 접근이 일어나 중복/충돌 오류(Race Condition)가 발생할 가능성이 있는 데이터 기능(예: 중복 활동 기록 작성 방지, 활동 시간 합산 계산 등)은 반드시 `db.runTransaction` 내부에서 락(Lock)을 획득하고 업데이트 해야 한다.
- **예외 처리와 Lock**: Transaction 실패나 무한 재시도 시의 회피를 대비하여, 트랜잭션 구문 내부에서 최신 문서를 읽고 조건(잔여 수량, 기 예약 여부 등)을 검증하는 로직을 반드시 포함한다.

### 3.5 callable 입력 검증 — Zod 필수 (2026-09-02)

`request.data` 는 **클라이언트가 보낸 임의의 JSON** 이다. `if (!orgId) throw ...` 같은
존재 확인만으로는 부족하다 — 아래가 전부 통과했다.

| 통과했던 입력 | 결과 |
|---|---|
| `orgId: 123` · `orgId: {}` | falsy 가 아니라 통과 → `organizations/[object Object]` |
| `orgId: "a/b/c"` | 문자열이라 통과 → `db.doc(\`organizations/${orgId}\`)` 가 **다른 문서**를 가리킨다 |
| `title`·`message` 메가바이트 | 상한이 없어 FCM 페이로드·문서에 그대로 들어갔다 |
| `amount: NaN` | `typeof amount !== "number"` 를 통과 |

**모든 callable 은 `utils/validateInput.ts` 를 지난다.**

```ts
import { z } from "zod";
import { parseInput, docId, trimmed, boundedString } from "../utils/validateInput";

const REQUIRED = "orgId, title, message는 필수입니다.";
const inputSchema = z.object({
    orgId: docId(REQUIRED),          // 문서 ID — 슬래시·`.`·`..`·1500자 초과를 막는다
    title: trimmed(REQUIRED, 100),   // 앞뒤 공백 제거 + 상한 (기존 `!x?.trim()` 과 같은 판정)
    message: trimmed(REQUIRED, 1000),
    memo: boundedString("memo 가 올바르지 않습니다.", 500).optional(), // 상한만
});

export const fn = onCall({ region: "asia-northeast3" }, async (request) => {
    const { orgId, title, message } = parseInput(inputSchema, request.data);
    // …
});
```

### 규칙

1. **스키마는 `onCall` 바로 위 모듈 스코프**에 둔다 (요청마다 재생성하지 않는다).
2. **모든 검사에 한국어 문구를 단다.** 빼먹으면 zod 기본 영문("Invalid input: expected
   number, received string")이 그대로 사용자 토스트에 나가고 스키마 내부가 노출된다.
   상한만 두는 필드는 `boundedString` 을 써서 형식·길이 위반이 같은 문구를 쓰게 한다.
3. **기존 문구를 바꾸지 않는다.** 프런트가 메시지 문자열로 분기하는 곳이 있다
   (`InviteCodePage` 의 `message.includes('초대 코드')`).
4. `parseInput` 은 **첫 위반**의 문구로 `invalid-argument` 를 던진다. 여러 필드가 한 문구를
   공유했던 검사는 그 문구를 각 필드에 같은 값으로 달면 결과가 같다.
5. 스키마에 없는 키는 조용히 버려진다 — 클라이언트가 보낸 여분 필드가 문서로 새지 않는다.
6. `src/lib/zodConfig.ts`(jitless)는 **가져오지 않는다** — 브라우저 CSP 용 설정이고 Node 에는
   해당되지 않는다.

---

## 4. 에러 처리

```ts
try {
    // 비즈니스 로직
    console.log("성공 메시지:", docId);
} catch (err: unknown) {
    console.error("실패 설명:", (err as Error).message);
    // HTTP 함수: res.status(500).json({ error: (err as Error).message });
    // 트리거/스케줄: 에러를 로그만 남기고 throw 하지 않음 (재시도 방지)
}
```

### 에러 처리 규칙

1. **HTTP 함수**: try-catch로 감싸고 `res.status(500).json()`으로 응답
2. **트리거/스케줄 함수**: 개별 항목 처리 실패 시 로그만 남기고 계속 진행 (전체 실패 방지)
3. **로그 언어**: 영문 + 한글 혼용 허용 (Firebase 로그에서 검색 용이)

---

## 5. 환경변수

```bash
# functions/.env (배포 시 자동 적용) — 비밀이 아닌 설정값만
HOLIDAY_API_KEY=...
ALIMTALK_PROXY_URL=...
GMAIL_USER=...
NEW_ORG_ALERT_EMAIL=...
```

```ts
// 사용
const apiKey = process.env.HOLIDAY_API_KEY;
```

> ⚠️ Secret Manager(defineSecret)로 이전된 키(`GEMINI_API_KEY`, `TOSS_SECRET_KEY`, `GMAIL_APP_PASSWORD`, `ALIMTALK_PROXY_TOKEN` — 공용 정의는 `functions/src/utils/secretParams.ts`)는 `.env`에 두면
> 배포 시 "Secret environment variable overlaps non secret environment variable" 에러가 난다.
> 시크릿은 `firebase functions:secrets:set <키>`로 등록하고, 사용하는 함수의 옵션 `secrets: [...]`에 선언해야 마운트된다.
> 에뮬레이터용 값은 `functions/.secret.local`에 둔다. 상세: [secure-coding-guidelines.md](secure-coding-guidelines.md) §2.

> ⚠️ `.env` 파일은 `.gitignore`에 등록되어 있다. 새 환경변수 추가 시 팀원에게 공유 필요.

> 🚨 **시크릿 등록은 파일 리다이렉트로 하지 말 것.** `firebase functions:secrets:set KEY < file.txt` 처럼 파일로 주입하면
> PowerShell 기본 UTF-8이 붙인 BOM(U+FEFF)과 끝 개행이 값에 그대로 들어간다. 그 값을 HTTP 헤더에 넣으면
> `Cannot convert argument to a ByteString ... 65279` 로 던지고, 호출부 try/catch에 먹혀 **무음 장애**가 된다.
> (2026-06-06 등록된 `GEMINI_API_KEY`가 이 상태라 Gemini 기능 전체가 2026-07-29까지 죽어 있었다.)
> 등록은 대화형 붙여넣기로 하고, 소비 지점에서는 `functions/src/utils/cleanSecret.ts`의 `cleanSecret()`으로 한 번 더 걷어낸다.
> 새 시크릿을 헤더·인증에 쓰는 코드를 추가할 때도 `cleanSecret()`을 거칠 것.

---

## 6. 푸시 알림 (sendNotification)

헬퍼 위치는 `functions/src/utils/sendNotification.ts` — `api/`·`triggers/`·`scheduler/`에서는 `../utils/sendNotification`으로 import한다 (`utils/` 내부에서는 `./sendNotification`).

```ts
import { sendPushToOrg } from "../utils/sendNotification";

// 특정 사용자 제외하고 기관 전체에 푸시
await sendPushToOrg(
    orgId,
    { title: '알림 제목', body: '알림 내용' },
    excludeUid  // 선택: 이 UID는 알림에서 제외
);
```

---

## 7. 알림톡 발송 (sendAlimtalk)

카카오 알림톡은 Cafe24 PHP 프록시를 경유하여 알리고 API로 전송한다.

```ts
import { sendApprovalAlimtalk, sendRejectionAlimtalk } from "../utils/sendAlimtalk";

// 기관 승인 시 알림톡 (phone, name, centerName, inviteCode)
await sendApprovalAlimtalk(phone, name, centerName, inviteCode);

// 기관 반려 시 알림톡 (phone, name, centerName, rejectedAt, reason)
await sendRejectionAlimtalk(phone, name, centerName, rejectedAt, reason);
```

> 새 알림톡 템플릿을 추가하는 절차는 [add-alimtalk-template 스킬](../skills/add-alimtalk-template/SKILL.md) 참고.

### 환경변수

```bash
# functions/.env (비밀 아님)
ALIMTALK_PROXY_URL=https://example.cafe24.com/send_alimtalk_disability_activity_record_proxy.php
```

`ALIMTALK_PROXY_TOKEN`은 Secret Manager 시크릿이다 (§5 참고) — 알림톡을 (간접) 발송하는 함수는 옵션에 `secrets: [ALIMTALK_PROXY_TOKEN]`(`functions/src/utils/secretParams.ts`에서 import)을 선언해야 한다.

### 주의사항

1. PHP 프록시 호출 시 `X-API-Token` 헤더 필수
2. 전화번호는 하이픈 제거 후 전송 (헬퍼 내부에서 자동 처리)
3. 알리고 템플릿과 메시지 본문이 정확히 일치해야 함 (줄바꿈 LF 기준)
4. `tpl_code` 파라미터로 템플릿 지정
5. **발송 요청은 자동 재시도 금지** — 발송 POST는 비멱등이라 프록시가 이미 전달한 뒤 응답만 늦어도 재시도하면 사용자에게 중복 발송된다. `fetchWithRetry`는 `retries: 0`으로, 스케줄러는 `retryCount: 0`으로 (실패는 로그로 남기고 수동 재발송)

---

## 8. 배포

```bash
# Functions만 배포
firebase deploy --only functions

# 특정 함수만 배포
firebase deploy --only functions:functionName
```

> ⚠️ 배포 전 반드시 Node 24 확인: `fnm use 24 && node --version`
