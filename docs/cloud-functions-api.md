# Cloud Functions API 문서

> **최종 갱신일:** 2026-08-01
> **리전:** `asia-northeast3` (서울)
> **전역 설정:** `maxInstances: 50`, `memory: 256MiB`, `timeout: 120s`, `concurrency: 15`

---

## 목차

- [1. API (Callable / HTTP)](#1-api-callable--http)
- [2. Triggers (Firestore / Auth)](#2-triggers-firestore--auth)
- [3. Scheduler](#3-scheduler)
- [4. Utils (알림 및 공통 헬퍼)](#4-utils-알림-및-공통-헬퍼)
- [5. Caching](#5-caching)

> 함수 개수는 적지 않는다 — 정본은 `functions/src/index.ts` 의 export 목록이다.
> (실제로 이 목차는 29개로 적혀 있는 동안 코드에는 33개가 있었다.)

---

## 1. API (Callable / HTTP)

### 1.1 `ocrDocument`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 비영리 증빙 서류를 Gemini API로 OCR 처리하여 기관 정보를 추출 |
| **필수 파라미터** | `storagePath` (string) 또는 `imageBase64` (string) 중 하나 필수. 선택: `mimeType` (string) |
| **응답 형식** | `{ orgName, bizNumber, repName, address, phone, isNonProfit, orgType, confidence, raw }` |
| **권한 요구사항** | 인증된 사용자 (로그인 필수) |
| **비고** | `memory: 512MiB`, `minInstances: 0`(상시 워밍 제거 — Cloud Run 비용 절감, 2026-07 재도입 금지), `concurrency: 5`, `enforceAppCheck: true`, secrets: `GEMINI_API_KEY`. Rate Limit: 사용자당 분당 3회. 이미지 크기 최대 5MB |

---

### 1.2 `holidayProxy`

| 항목 | 내용 |
|------|------|
| **타입** | `onRequest` (HTTP, `createAuthenticatedProxy` 사용) |
| **설명** | 공공데이터 포털 공휴일 API 프록시 |
| **필수 파라미터** | Query: `solYear` (string, 필수), `numOfRows` (number, 선택, 기본값: 50) |
| **응답 형식** | 공공데이터 포털 API 원본 JSON 응답 |
| **권한 요구사항** | 인증된 사용자 (Firebase Auth 토큰 필수) |
| **비고** | CORS 허용 도메인 제한. IP 기반 Rate Limit 적용 (Remote Config에서 실시간 조회). params: `HOLIDAY_API_KEY` |

---

### 1.3 `disableUser`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 직원 비활성화 (Soft Delete) — Auth 비활성화 없이 Firestore `users` 문서의 status를 `disabled`로 변경 |
| **필수 파라미터** | `uid` (string) — 비활성화할 대상 사용자 UID |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | `admin` 또는 `superAdmin` (자기 자신 비활성화 불가, admin은 동일 기관 직원만 가능) |
| **비고** | `enforceAppCheck: true`. 교차 기관 검증 포함 |

---

### 1.4 `restoreUser`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 비활성화된 계정을 복원 (Firebase Auth re-enable + Firestore 문서 재생성) |
| **필수 파라미터** | `email` (string), `organizationId` (string). 선택: `name` (string), `role` (string, `admin` 또는 `employee`만 허용) |
| **응답 형식** | `{ success: true, uid, name, email }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | `enforceAppCheck: true`. 대상 기관이 `approved` 상태인지 검증. 권한 상승 방지 (superAdmin 역할로 복원 불가) |

---

### 1.5 `joinOrganization`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 초대 코드로 기관 가입 — 트랜잭션으로 race condition 방지, Claims 즉시 설정 |
| **필수 파라미터** | `code` (string, 6자리 초대 코드) |
| **응답 형식** | `{ success: true, orgId, orgName, role }` |
| **권한 요구사항** | 인증된 사용자 (익명 사용자 차단, Google 계정 필수) |
| **비고** | `enforceAppCheck: true`. Rate Limit: 사용자당 시간당 5회 (브루트포스 방지). `preRegistered` 서브컬렉션 이메일 매칭. 첫 번째 가입자는 자동으로 `admin` 역할 배정 |

---

### 1.6 `askAI`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | AI 도우미 — FAQ + 사용 설명서 기반으로 Gemini flash-lite가 사용자 질문에 답변 |
| **필수 파라미터** | `question` (string, 최대 500자) |
| **응답 형식** | `{ answer: string }` |
| **권한 요구사항** | 인증된 사용자 (로그인 필수) |
| **비고** | `timeout: 30s`, `enforceAppCheck: true`, `cors: true`, secrets: `GEMINI_API_KEY`. Rate Limit: 분당 5회 |

---

### 1.7 `submitOrgApplication`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기관 가입 신청서 및 비영리 증빙서류 업로드 (로그인 불요, 공개 엔드포인트) |
| **필수 파라미터** | `orgName` (string), `applicantName` (string), `applicantEmail` (string), `applicantPhone` (string), `imageBase64` (string), `imageMimeType` (string). 선택: `message` (string) |
| **응답 형식** | `{ success: true, orgId, uniqueNumberImageUrl }` |
| **권한 요구사항** | **인증 불요** (공개 엔드포인트) |
| **비고** | `memory: 512MiB`, `timeout: 60s`, `enforceAppCheck: true`. Rate Limit: 동일 이메일로 시간당 3회. 파일 크기 5MB 제한. Storage에 증빙서류 업로드 후 Firestore `organizations` 컬렉션에 `pending` 상태 문서 생성 |

---

### 1.8 `submitPublicFeedback`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 비로그인 사용자의 공개 문의/피드백 등록 |
| **필수 파라미터** | `userName` (string), `userEmail` (string), `message` (string) |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | **인증 불요** (공개 엔드포인트) |
| **비고** | `timeout: 30s`, `enforceAppCheck: true`. Rate Limit: 동일 이메일로 시간당 5회. Firestore `feedbacks` 컬렉션에 `type: 'inquiry'`, `status: 'unread'`로 저장 |

---

### 1.9 `generateFeedbackDraft`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentCreated` (Firestore 트리거) |
| **트리거 조건** | `feedbacks/{feedbackId}` 문서 생성 시 |
| **설명** | 의견 등록 시 AI 답변 초안 자동 생성 — FAQ 매칭 + 과거 답변 사례 참고. 디스코드 알림 동시 발송 |
| **필수 파라미터** | (트리거 — 파라미터 없음) |
| **응답 형식** | (반환값 없음, Firestore `feedbacks` 문서에 `aiDraft`, `aiMatchedFaqId`, `aiConfidence` 필드 업데이트) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | `timeout: 90s`, `memory: 512MiB`, secrets: `GEMINI_API_KEY`. 실패 시 기본 초안 저장. 첨부 이미지가 있으면 멀티모달 분석 |

---

### 1.10 `regenerateFeedbackDraft`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기존 피드백의 AI 답변 초안을 재생성 |
| **필수 파라미터** | `feedbackId` (string) |
| **응답 형식** | `{ success: true, faqId, confidence, draft }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | `timeout: 60s`, `enforceAppCheck: true`, secrets: `GEMINI_API_KEY`. 첨부 이미지 멀티모달 분석 포함 |

---

### 1.11 `createOrder`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 결제 주문 사전 생성 — 청구월 1일 재적 인원 스냅샷으로 금액 확정, `orders` 문서에 `PENDING` 상태로 기록 |
| **필수 파라미터** | (없음 — 서버에서 orgId·청구월 기준으로 자동 산정) |
| **응답 형식** | `{ orderId, amount, orderName, beneficiaryCount, billingMonth, basisDate }` |
| **권한 요구사항** | `admin` 또는 `superAdmin` (기관 관리자만 결제 가능) |
| **비고** | `timeout: 30s`, `cors: true`. 금액은 서버에서만 산정 (클라이언트 입력 불신). orderId도 서버에서 생성 (위조 방지). 금액 근거는 결제 시점 인원이 아니라 `snapshotMonthlyBilling` 이 남긴 `billingSnapshots/{orgId}_{YYYY-MM}` — 없으면 같은 기준일로 즉석 계산 후 저장. 같은 청구월에 `PAID` 주문이 있으면 `already-exists` 로 거부 (`orders` 의 orgId+billingMonth+status 복합 인덱스 필요) |

---

### 1.12 `confirmPayment`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 토스페이먼츠 결제 승인 — 주문 대조 + 금액 위변조 방지 + 중복 승인 방지 |
| **필수 파라미터** | `paymentKey` (string), `orderId` (string), `amount` (number, 0보다 큰 숫자) |
| **응답 형식** | `{ success: true, payment: { paymentKey, orderId, totalAmount, method, status } }` |
| **권한 요구사항** | 인증된 사용자 (본인 주문만 승인 가능) |
| **비고** | `timeout: 30s`, `cors: true`, secrets: `TOSS_SECRET_KEY`. 트랜잭션으로 `PENDING → PROCESSING → PAID` 상태 관리. 이미 PAID인 주문은 멱등 성공 응답. 만료 시간 검증 포함 |

---

### 1.13 `sendBulkReminder`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 미활성 기관(멤버 없는 승인 기관)에 리마인더 알림톡 일괄 발송 |
| **필수 파라미터** | (없음) |
| **응답 형식** | `{ sentCount, failCount, noPhoneCount, results: [{ orgName, phone, success, message? }] }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | `timeout: 120s`, `enforceAppCheck: true`, secrets: `ALIMTALK_PROXY_TOKEN` |

---

### 1.14 `reactivateUser`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 소프트 비활성화된 직원의 접근 권한 재부여 — Auth re-enable + Custom Claims 복원 + `users.status: active` 를 함께 처리 |
| **필수 파라미터** | `uid` (string) |
| **응답 형식** | `{ success: boolean, message: string }` |
| **권한 요구사항** | 같은 기관 `admin` 또는 `superAdmin` (자기 자신은 불가) |
| **비고** | `enforceAppCheck: true`. `restoreUser`(superAdmin 전용·삭제 문서 재생성)와 **다른 함수다** — 직원 재활성화에는 이쪽을 쓴다 |

---

### 1.15 `withdrawOrganization`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기관 자진 탈퇴 — `status: withdrawn` + `deletedAt` 기록, 소속 사용자 접근 회수 |
| **필수 파라미터** | `reason` (string, 사유 카테고리). 선택: `reasonDetail` (string, 1000자 절단) |
| **응답 형식** | `{ success: boolean, message: string }` |
| **권한 요구사항** | 해당 기관 `admin` (orgId 는 입력받지 않고 호출자 문서에서 도출) |
| **비고** | `enforceAppCheck: true`. superAdmin soft-delete 와 달리 상태를 `withdrawn` 으로 남겨 자진 이탈을 구분한다. `deletedAt` 을 함께 써서 `autoPurgeOrgs`(30일 후 영구삭제) 흐름을 재사용 |

---

## 2. Triggers (Firestore / Auth)

### 2.1 `setCustomClaims`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentWritten` |
| **트리거 조건** | `users/{uid}` 문서 생성/수정/삭제 시 |
| **설명** | 사용자 문서 변경 시 Firebase Auth Custom Claims (`role`, `orgId`) 자동 동기화 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | 변경 전후 `role`, `orgId`가 동일하면 불필요한 업데이트 스킵. 문서 삭제 시 Claims 초기화. Auth 계정 없는 UID는 안전하게 스킵 |

---

### 2.2 `trackFirstEmployee`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentCreated` |
| **트리거 조건** | `users/{uid}` 문서 생성 시 |
| **설명** | 기관의 첫 직원 등록 시점 자동 기록 — `firstEmployeeRegisteredAt` 및 `timeToFirstEmployeeDays` 산출 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | `superAdmin` 역할은 스킵. 이미 첫 직원이 기록된 기관은 스킵. 승인일(approvedAt) 기준 소요일 계산 |

---

### 2.3 `onUserDelete`

| 항목 | 내용 |
|------|------|
| **타입** | `auth.user().onDelete` (v1 Auth 트리거) |
| **트리거 조건** | Firebase Auth 사용자 삭제 시 |
| **설명** | 탈퇴한 사용자의 Firestore 문서를 익명화 처리 (개인정보 삭제) |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | v1 함수 (`firebase-functions/v1`). 이름, 이메일, 전화번호를 마스킹 처리하고 `status: 'disabled'`, `deletedAt` 기록 |

---

### 2.4 `notifyRoleChange`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentWritten` (v2) |
| **트리거 조건** | `users/{uid}` 문서 변경 시 |
| **설명** | superAdmin 권한 부여 시 디스코드 보안 알림 발송 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | 기존 역할이 `superAdmin`이 아닌 사용자가 `superAdmin`으로 변경될 때만 알림 발송. 디스코드 웹훅으로 치명적 권한 변경 경고 전송 |

---

### 2.5 `autoApproveOrgApplication`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentCreated` |
| **트리거 조건** | `organizations/{orgId}` 문서 생성 시 (`status: "pending"`) |
| **설명** | 증빙서류를 OCR 분석해 **엄격 기준을 모두 만족할 때만** 자동 승인. ① 서류상 기관명 = 신청 기관명 ② 고유번호 추출 ③ 비영리 판별 ④ 동일 고유번호 중복 없음 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | secrets: `GEMINI_API_KEY`, `GMAIL_APP_PASSWORD`, `ALIMTALK_PROXY_TOKEN`. **자동 거절은 하지 않는다** — 하나라도 불충족이면 `pending` 을 유지해 superAdmin 이 수동 검토(fail-safe). 승인 확정은 트랜잭션 안에서 라이브 문서를 재확인해 at-least-once 중복 전달·수동 승인 경합을 막고, 비멱등 알림톡은 실제로 승인을 성사시킨 실행에서만 1회 발송. 2026-06 제거됐다가 2026-07-22 엄격 기준으로 재도입 — `nameMatch` 조건을 완화하지 말 것 |

---

## 3. Scheduler

> **2026-08 통합** — 아래 정비 작업들은 더 이상 개별 `onSchedule` 함수가 아니다.
> `onSchedule` 하나가 Cloud Scheduler 작업 하나이고 작업 수가 곧 고정비이므로,
> 새벽·일요일 배치를 두 러너로 묶었다(11개 → 6개). 사유·트레이드오프:
> `functions/src/scheduler/maintenanceRunner.ts`, 운영 표: `OPERATIONS.md §4.1`.
>
> | 러너 | 스케줄 (KST) | 순서대로 실행하는 작업 |
> |---|---|---|
> | `nightlyMaintenance` | 매일 00:05, `retryCount: 0` | `syncTerminatedBeneficiaries` → `reconcileRevokedAccess` → `cleanupCertificateImages` → `syncHolidays` |
> | `weeklyMaintenance` | 매주 일요일 03:00, `retryCount: 1` | `backupFirestore` → `autoPurgeOrgs` → `auditOrphanReferences` |
>
> 각 작업은 try/catch 로 격리되어 하나가 실패해도 나머지가 돌고, 전부 돌린 뒤 실패가 있으면
> 집계 에러를 던져 실패 알림이 걸린다. 아래 개별 항목의 **스케줄·retryCount 는 소속 러너의
> 것**이다.

### 3.1 `syncHolidays` (nightlyMaintenance 작업 4)

| 항목 | 내용 |
|------|------|
| **타입** | 정비 작업 (`nightlyMaintenance` 내부) |
| **스케줄** | 러너 기준 매일 00:05 (KST). 통합 전에는 단독 `0 6 * * *` |
| **설명** | 공공데이터 포털 공휴일 정보를 가져와 Firestore `system/holidays` 문서에 캐싱 (현재 연도 + 내년) |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | 러너 `retryCount: 0`. params: `HOLIDAY_API_KEY`(`defineString` — 시크릿 아님). 외부 API 실패는 **다음 날 실행이 재시도**한다(즉시 재시도 없음). 두 연도를 병렬 요청하고 연도당 15s × 3회 = 최악 48s로 타임아웃 안에 들어온다. 전 연도 성공 시에만 `lastFullSyncAt` 갱신 — 올해 캐시가 비었거나 7일 이상 못 받으면 ERROR, 그 외 실패는 WARNING |

---

### 3.2 `backupFirestore` (weeklyMaintenance 작업 1)

| 항목 | 내용 |
|------|------|
| **타입** | 정비 작업 (`weeklyMaintenance` 내부, **첫 번째**) |
| **스케줄** | 러너 기준 매주 일요일 03:00 (KST) — cron 은 `0 3 * * 0` + `timeZone: Asia/Seoul` (UTC 로 변환해 적지 말 것) |
| **설명** | Firestore 전체 컬렉션 자동 백업 — Cloud Storage에 날짜별 저장 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | 러너 `retryCount: 1`. **파기(`autoPurgeOrgs`)보다 먼저 돈다** — 순서가 안전장치다. `@google-cloud/firestore` FirestoreAdminClient 사용. 백업 경로: 기본 버킷(`getStorage().bucket()`)의 `backups/firestore/{yyyy-mm-dd}` (**KST 기준 날짜**) — 버킷 하드코딩 금지 |

---

### 3.3 `autoPurgeOrgs` (weeklyMaintenance 작업 2)

| 항목 | 내용 |
|------|------|
| **타입** | 정비 작업 (`weeklyMaintenance` 내부) |
| **스케줄** | 러너 기준 매주 일요일 03:00 (KST), 백업 직후 |
| **설명** | Soft-deleted 기관을 삭제 후 30일 경과 시 영구 삭제 (소속 사용자 문서 포함) |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | 러너 `retryCount: 1`. `status: "deleted"`(운영자 삭제) + `"withdrawn"`(자진 탈퇴) + `deletedAt ≤ 30일 전`인 기관 대상. 배치 삭제 처리. **영구 삭제이므로 앞선 백업이 유일한 되돌림 근거다** — 백업이 실패한 주에도 이 작업은 진행되니(작업별 격리) 백업 실패 알림을 받으면 그 주 파기 대상을 함께 확인할 것 |

---

### 3.4 `cleanupCertificateImages` (nightlyMaintenance 작업 3)

| 항목 | 내용 |
|------|------|
| **타입** | 정비 작업 (`nightlyMaintenance` 내부) |
| **스케줄** | 러너 기준 매일 00:05 (KST) |
| **설명** | 승인 후 30일 경과한 기관의 고유번호증 사본을 Storage에서 삭제하고 Firestore URL 필드 초기화 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | 러너 `retryCount: 0` (통합 전에는 1). 파기 기준이 30일이라 하루 밀려도 무해해 재시도를 두지 않는다. jpg/pdf 확장자 모두 삭제 시도. 개인정보 보호 목적 (증빙서류 자동 파기) |

---

### 3.5 `sendInactiveOrgAlimtalkScheduled`

| 항목 | 내용 |
|------|------|
| **타입** | `onSchedule` |
| **스케줄** | `0 14 * * 1-5` — 매주 월~금 오후 2시 (KST) |
| **설명** | 지난주 가입한 미활성 기관(멤버 없음)에 리마인더 알림톡 자동 발송 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | `retryCount: 0`, secrets: `ALIMTALK_PROXY_TOKEN`. 공휴일 자동 스킵 (`system/holidays` 참조). 주 1회만 발송 (이번 주 발송 이력 확인). 결과를 `system/alimtalkLogs/inactiveOrg/{주간키}` 문서에 기록. 디스코드 결과 알림 발송. **기관별 중복 가드**(`utils/reminderDedup.ts`)를 수동 발송 `sendBulkReminder` 와 공유한다 — 주간 실행 로그만으로는 대상 집합이 다른 수동 발송과의 중복을 막지 못한다 |

---

### 3.6 `computeDashboardStats`

| 항목 | 내용 |
|------|------|
| **타입** | `onSchedule` |
| **스케줄** | `every 6 hours` — 6시간 간격. ⚠️ **이 문서는 한때 `every 1 hours` 로 적혀 있었다** — 그 설정이 2026-06 Firestore 읽기 폭증의 원인이고 [do-not-reintroduce R8](../.agent/rules/do-not-reintroduce.md) 이 금지한다. 빈도를 올리지 말 것 |
| **설명** | 대시보드 통계 배치 계산 — `computeAllDashboardStats()` 로직 위임 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | `retryCount: 1`, `memory: 512MiB`, `timeout: 300s`. 실제 로직은 `caching/computeDashboardStats.ts`. 활동기록 **풀스캔은 하루 1회**뿐 — `system/dashboardAllTime` 캐시(20시간 유효)가 있으면 최근 90일 창만 읽는다([ADR-0007](decisions/0007-dashboard-full-scan-cost.md) 안 A). 주기를 20시간보다 길게 늘리면 매 실행이 풀스캔이 되어 절감이 사라진다 |

---

### 3.7 `snapshotMonthlyBilling`

| 항목 | 내용 |
|------|------|
| **타입** | `onSchedule` |
| **스케줄** | `0 1 1 * *` — 매월 1일 01:00 KST |
| **설명** | 승인 기관별 청구 인원 스냅샷 — 그 달 1일 재적 인원을 세어 `billingSnapshots/{orgId}_{YYYY-MM}` 에 기록. `createOrder` 는 이 값을 읽기만 하므로 결제 시점과 무관하게 청구액이 고정된다 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | `retryCount: 0`, `memory: 512MiB`, `timeout: 300s`. 문서 ID·판정 기준일이 모두 고정이라 재실행해도 같은 값으로 덮어쓰기만 된다(멱등). 기관 단위 실패는 건너뛰고 계속하며, 누락분은 `createOrder` 가 즉석 계산해 메운다. 유료 전환(2027-01) 전에도 스냅샷은 남긴다 |

---

### 3.8 `syncTerminatedBeneficiaries` (nightlyMaintenance 작업 1)

| 항목 | 내용 |
|------|------|
| **타입** | `onSchedule` |
| **스케줄** | `5 0 * * *` — 매일 00:05 KST |
| **설명** | 예정 종결일이 지난 이용자의 `isActive` 를 `false` 로 내린다. 종결일자를 미래로 미리 걸어둘 수 있게 되면서(예정 종결) 생기는 "종결일은 지났는데 문서는 아직 이용 중" 구간을 하루 한 번 정리한다 |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (스케줄러 — 권한 검사 없음) |
| **비고** | `retryCount: 0`, `timeout: 300s`. 조직을 가리지 않는 전역 쿼리. 쿼리는 `isActive == true` + `terminationDate > ''` + `terminationDate <= 오늘(KST)` — **`> ''` 하한이 핵심**으로, 없으면 종결일자가 빈 문자열인 기존 문서가 문자열 비교상 조건을 만족해 재적 이용자 전원이 비활성화된다. 부등호가 `terminationDate` 한 필드에만 걸려 Firestore 제약을 넘지 않는다. 복합 인덱스 `beneficiaries(isActive, terminationDate)` 필요. 이미 비활성인 문서는 쿼리에서 빠지므로 재실행해도 결과가 같다(멱등) |

---

## 4. Utils (알림 및 공통 헬퍼)

### 4.1 `sendAdminNotice`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기관 소속 사용자가 전체 소속원에게 공지사항 전송 (FCM 푸시 + 앱 내 알림) |
| **필수 파라미터** | `orgId` (string), `title` (string), `message` (string) |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | `superAdmin`, `admin`, 또는 `employee` (기관 소속 사용자, 자기 기관에만 전송 가능) |
| **비고** | `enforceAppCheck: true`. Rate Limit: 사용자당 시간당 20회 |

---

### 4.2 `sendApprovalEmail`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기관 승인 시 신청자에게 초대 코드가 포함된 승인 이메일 발송 (Gmail SMTP) |
| **필수 파라미터** | `recipientEmail` (string), `orgName` (string), `inviteCode` (string). 선택: `applicantName` (string) |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | secrets: `GMAIL_APP_PASSWORD`. Rate Limit 적용. HTML 이메일 템플릿 포함 |

---

### 4.3 `sendManualApprovalAlimtalk`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 수동 승인 시 신청자에게 알림톡 발송, 실패 시 이메일 폴백 |
| **필수 파라미터** | `orgId` (string) |
| **응답 형식** | `{ success: boolean, message: string, fallbackUsed?: "email" }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | secrets: `ALIMTALK_PROXY_TOKEN`, `GMAIL_APP_PASSWORD`. 알림톡 실패 시 신청자 이메일로 폴백 발송. Sentry 경고 로깅 포함 |

---

### 4.4 `sendManualRejectionAlimtalk`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 기관 신청 거절 시 신청자에게 반려 사유 안내 알림톡 발송 (알리고 템플릿 `UJ_9012`) |
| **필수 파라미터** | `orgId` (string) |
| **응답 형식** | `{ success: boolean, message: string }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | secrets: `ALIMTALK_PROXY_TOKEN`. 사유는 클라이언트 값이 아니라 **문서의 `rejectionReason`** 을 읽어 쓴다. `status !== "rejected"`·전화번호 없음·사유 없음이면 발송하지 않고 사유를 담아 반환한다(빈 변수는 알리고가 거부). **승인과 달리 이메일 폴백이 없다** — 실패 시 Sentry 경고만 남으므로 운영자가 수동 연락해야 한다. 발송은 비멱등이라 자동 재시도를 붙이지 말 것 |

---

### 4.5 `notifyNewApplication`

| 항목 | 내용 |
|------|------|
| **타입** | `onDocumentWritten` (Firestore 트리거) |
| **트리거 조건** | `organizations/{orgId}` 문서 생성/수정 시 |
| **설명** | 기관 상태 변경에 따른 알림 — 신규 신청(pending), 보류/거절(rejected), 승인(approved) |
| **응답 형식** | (반환값 없음) |
| **권한 요구사항** | (트리거 — 권한 검사 없음) |
| **비고** | secrets: `GMAIL_APP_PASSWORD`. 신규 신청 시: 슈퍼관리자에게 이메일 + 디스코드 알림. 거절/승인 시: 디스코드 알림만 발송. 수신 이메일은 환경변수 `NEW_ORG_ALERT_EMAIL`로 설정 |

---

### 4.6 `sendFeedbackReply`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 슈퍼관리자가 피드백에 답변 발송 — Firestore 저장 + FCM 푸시 + 앱 내 알림 |
| **필수 파라미터** | `feedbackId` (string), `replyText` (string) |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | `timeout: 30s`, `enforceAppCheck: true`. 이미 답변 완료(resolved)된 의견은 중복 발송 차단 |

---

## 5. Caching

### 5.1 `refreshDashboardStats`

| 항목 | 내용 |
|------|------|
| **타입** | `onCall` |
| **설명** | 대시보드 통계 수동 즉시 갱신 — 배포 직후 초기 시딩 또는 대량 작업 후 즉시 반영 |
| **필수 파라미터** | (없음) |
| **응답 형식** | `{ success: true }` |
| **권한 요구사항** | `superAdmin` 전용 |
| **비고** | `timeout: 300s`, `memory: 512MiB`. 실제 로직은 `computeAllDashboardStats()` 호출 |

---

## 부록: Secrets 요약

| Secret 이름 | 사용 함수 |
|-------------|----------|
| `GEMINI_API_KEY` | `ocrDocument`, `askAI`, `generateFeedbackDraft`, `regenerateFeedbackDraft` |
| `TOSS_SECRET_KEY` | `confirmPayment` |
| `ALIMTALK_PROXY_TOKEN` | `sendBulkReminder`, `sendManualApprovalAlimtalk`, `sendManualRejectionAlimtalk`, `sendInactiveOrgAlimtalkScheduled` |
| `GMAIL_APP_PASSWORD` | `sendApprovalEmail`, `sendManualApprovalAlimtalk`, `notifyNewApplication` |
| `HOLIDAY_API_KEY` (params) | `holidayProxy`, `nightlyMaintenance`(syncHolidays 작업) |

## 부록: 권한 요구사항 요약

| 권한 | 함수 |
|------|------|
| **인증 불요** (공개) | `submitOrgApplication`, `submitPublicFeedback` |
| **인증 필수** (로그인만) | `ocrDocument`, `holidayProxy`, `joinOrganization`, `askAI`, `confirmPayment` |
| **admin / superAdmin** | `disableUser`, `createOrder` |
| **superAdmin 전용** | `restoreUser`, `regenerateFeedbackDraft`, `sendBulkReminder`, `sendApprovalEmail`, `sendManualApprovalAlimtalk`, `sendManualRejectionAlimtalk`, `sendFeedbackReply`, `refreshDashboardStats` |
| **기관 소속 사용자** | `sendAdminNotice` |
| **트리거 (권한 없음)** | `setCustomClaims`, `trackFirstEmployee`, `onUserDelete`, `notifyRoleChange`, `generateFeedbackDraft`, `notifyNewApplication` |
| **스케줄러 (권한 없음)** | `nightlyMaintenance`, `weeklyMaintenance`, `archiveAccessLogs`, `snapshotMonthlyBilling`, `sendInactiveOrgAlimtalkScheduled`, `computeDashboardStats` |
