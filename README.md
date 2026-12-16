# 🤝 장애인 주간활동서비스 (장애인 주간활동지원앱)

사회복지기관·비영리단체를 위한 **장애인 주간활동 지원 기록 및 계획 관리 웹 애플리케이션 (PWA)**

> **서비스 URL**: [disability-record-app.web.app](https://disability-record-app.web.app) (Firebase 프로젝트: `disability-record-app`)

---

## 주요 기능

| 기능 | 설명 |
|------|------|
| 📝 활동 일지 전산화 | 활동지원사가 모바일에서 간편하게 활동 기록 작성, 시간 및 내용 관리 |
| 📅 주간/월간 계획 | 달력 UI를 통한 대상자별 활동 계획 수립, 기관 설정 기반 타임슬롯 적용 |
| 📊 통계 & 리포트 | 활동 내역 기반 월간 기록지 자동 생성(A4 인쇄 최적화) 및 기관별 대시보드 통계 |
| 📱 앱처럼 설치 | iPhone/Android 홈 화면에 추가하여 네이티브 앱처럼 사용 (PWA) |
| 🤖 AI 기관 인증 | 고유번호증/사업자등록증 OCR → 자동 승인/거절 (영리 기업 자동 차단) |
| 📴 오프라인 지원 | Firestore 오프라인 캐시, 연결 복구 시 자동 동기화 |
| 🔔 푸시 알림 | 미승인 일지, 공지사항 알림 (FCM) |
| 📱 카카오 알림톡 | 기관 승인·리마인드 알림톡 자동 발송 (알리고 API) |
| 🌙 다크 모드 | 시스템/사용자 설정 기반 다크 모드 및 글꼴 크기 3단계 조절 등 접근성 강화 |
| 🔒 보안 및 안정성 | Firebase App Check 적용, 팝업 차단(COOP) 대응 및 Sentry 기반 실시간 에러 로깅 |

---

## 기술 스택

### 프론트엔드
* **Core**: Vite 8 + React 19 + TypeScript 5.9
* **상태 관리**: Zustand (글로벌 UI 상태)
* **스타일링**: TailwindCSS v4 (반응형, 다크 모드)
* **품질 관리**: Vitest (단위 테스트), Playwright (E2E 테스트)
* **모니터링**: Sentry (`@sentry/react`)

### 백엔드 & 인프라
* **인증**: Firebase Auth (Google 로그인 전용)
* **데이터베이스**: Cloud Firestore (실시간 구독 + 하이브리드 캐시)
* **서버리스**: Cloud Functions for Firebase (TypeScript → CommonJS 빌드, Node.js 24)
* **호스팅**: Firebase Hosting
* **모니터링 & AI**: Sentry (`@sentry/node`), Google GenAI (`@google/genai`)
* **알림톡**: 알리고 API + Cafe24 PHP 프록시 (카카오 알림톡)

---

## 사용자 역할

| 역할 | 권한 |
|------|------|
| 시스템 관리자 | 기관 신청 승인/거절, 기관·사용자 관리, 서비스 대시보드 |
| 기관관리자 | 당사자·직원 관리, 활동 계획 조회, 일지 승인, 리포트 출력, 설정 |
| 기관직원(활동지원사) | 활동 계획 수립, 활동 일지 작성, 캘린더 조회, 내 기록 관리 |

---

## 시작하기

### 사전 요구사항

- **Node.js 24 LTS** (필수)
- Firebase CLI (`npm i -g firebase-tools`)
- `fnm use 24`로 Node 버전 전환 권장

### 설치 및 환경 설정

```bash
# 1. 의존성 설치
npm install
cd functions && npm install && cd ..

# 2. Git 프리커밋 훅 (Husky & Commitlint) 설치
npm run prepare
```

### 환경변수 설정

루트에 `.env` 파일 생성 — `.env.example` 을 복사해 값을 채우는 것이 가장 빠르다.
(아래 목록과 `.env.example` 은 `npm run check:agent-docs` 가 서로 대조한다.)

```env
# Firebase (src/lib/firebase.ts)
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_MEASUREMENT_ID=...

# FCM (src/hooks/useNotification.ts)
VITE_FIREBASE_VAPID_KEY=...

# App Check — reCAPTCHA v3 (src/lib/firebase.ts)
VITE_RECAPTCHA_V3_SITE_KEY=...
# App Check 디버그 토큰 (로컬 개발 시에만)
VITE_APPCHECK_DEBUG_TOKEN=...

# 토스페이먼츠 결제 (src/components/payment/PaymentPage.tsx)
VITE_TOSS_CLIENT_KEY=...

# Sentry (src/lib/sentry.ts)
VITE_SENTRY_DSN=...

# Firebase 에뮬레이터 연결 (로컬/E2E 전용 — 'true'일 때만)
VITE_USE_EMULATORS=false

# E2E mock 인증 경로 활성화 (src/hooks/useAuth.tsx) — playwright.config.js 가 주입한다.
# 배포 빌드에는 넣지 않는다: 값이 없으면 mock 분기가 상수 false 가 되어 번들에서 사라진다.
VITE_E2E_MOCK=false
```

`functions/.env` 파일 — **비밀이 아닌 설정만** 여기에 둔다:

```env
# Gmail SMTP 발신 계정 (nodemailer — 기관 승인/신청 알림 메일)
GMAIL_USER=...
# 신규 기관 신청 알림 수신 주소
NEW_ORG_ALERT_EMAIL=...
# 카카오 알림톡 Cafe24 프록시
ALIMTALK_PROXY_URL=...
# 공휴일 API (공공데이터 포털)
HOLIDAY_API_KEY=...
# Discord 웹훅 알림 (옵션)
DISCORD_WEBHOOK_URL=...
# Sentry for Functions (옵션)
SENTRY_DSN_FUNCTIONS=...
```

**비밀값은 Secret Manager** (`firebase functions:secrets:set <키>`)로 관리하며, `functions/.env`에
같은 키가 남아 있으면 배포가 실패한다 (`functions/src/utils/secretParams.ts` 주석 참고):

```
ANTHROPIC_API_KEY     # 주력 AI — Claude (ocrDocument, askAI 등, utils/aiGenerate.ts)
GEMINI_API_KEY        # 보조 AI — Claude 실패·거절 시 Gemini
TOSS_SECRET_KEY       # 토스페이먼츠 결제 승인 (confirmPayment)
GMAIL_APP_PASSWORD    # Gmail SMTP 앱 비밀번호
ALIMTALK_PROXY_TOKEN  # 알림톡 프록시 인증 토큰
```

---

## npm 스크립트

개발 및 운영에 필요한 주요 명령어들입니다.

### 실행 및 빌드
| 명령어 | 설명 |
|--------|------|
| `npm run dev` | 개발 서버 실행 (Vite, localhost:5173) |
| `npm run build` | 프로덕션 빌드 |
| `npm run preview` | 프로덕션 빌드 로컬 프리뷰 (Vite preview) |

### 코드 품질 및 테스트
| 명령어 | 설명 |
|--------|------|
| `npm run lint` | ESLint 실행 |
| `npm run type-check` | TypeScript 타입 검사 (`tsc --noEmit`) |
| `npm test` | 단위 테스트 실행 (Vitest) |
| `npm run test:e2e` | E2E 테스트 실행 (Playwright) |

### 유틸리티 및 스크립트
| 명령어 | 설명 |
|--------|------|
| `npm run audit` | 보안 감사 및 커스텀 체크 실행 |
| `npm run health` | Cloud Functions 상태 및 헬스 체크 |
| `npm run db-export` | Firestore 주요 데이터 백업 내보내기 |
| `npm run db-seed` | 로컬 에뮬레이터용 더미 데이터 시딩 |

---

## 배포

```bash
# 전체 배포 (프론트 + Functions + Rules)
fnm use 24
npm run build
firebase deploy

# Cloud Functions만 배포
firebase deploy --only functions

# 보안 규칙 및 스토리지 룰 배포
firebase deploy --only firestore:rules,storage
```

---

## 프로젝트 구조

```
Disability_Weekly_Activity_Record_Management/
├── public/
│   ├── firebase-messaging-sw.js      FCM Service Worker
│   └── manifest.json                 PWA 매니페스트
├── src/
│   ├── components/
│   │   ├── auth/                     인증 로직
│   │   ├── superAdmin/               시스템 관리자 화면
│   │   ├── admin/                    기관관리자 화면 (대시보드, 당사자, 계획, 기록)
│   │   ├── employee/                 활동지원사 화면 (모바일 캘린더, 일지 등록)
│   │   └── common/                   공통 UI 컴포넌트
│   ├── store/                        Zustand 전역 상태
│   ├── hooks/                        커스텀 훅 (비즈니스 로직 분리)
│   ├── lib/                          유틸리티 (Firestore, Sentry 초기화 등)
│   └── __tests__/                    단위 테스트 (Vitest)
├── functions/                        Cloud Functions (TypeScript ESM)
├── e2e/                              E2E 테스트 (Playwright)
├── scripts/                          자동화 및 유틸리티 스크립트 모음
├── tests/                            보안 규칙 등 설정 테스트
└── .github/workflows/                CI/CD 파이프라인
```

---

## Cloud Functions 카탈로그

**`functions/src/index.ts` 의 export 집합과 1:1로 유지한다 — 총 43개.**
`npm run check:agent-docs` 가 양쪽을 대조해 누락과 유령 항목을 모두 실패시킨다. 예전에는 이
표가 손으로 유지돼, 스케줄러 통합(개별 → `nightlyMaintenance`/`weeklyMaintenance`) 이후에도
옛 구성을 그대로 기술했고 신규 함수 다수가 빠져 있었다.

공통 설정: `region: asia-northeast3`, 스케줄은 `timeZone: Asia/Seoul`.

### API — onCall (19)

| 함수 | 용도 |
|---|---|
| `ocrDocument` | 증빙서류 OCR (Claude 우선 · Gemini 보조). 512MiB/120s, 레이트리밋 fail-closed |
| `disableUser` `restoreUser` `reactivateUser` | 접근 회수·복구. rules 는 `status` 를 보지 않으므로 claims 삭제 + refresh token 폐기 + Auth disable 이 함께 필요 ([ADR-0016](docs/decisions/0016-access-revocation-requires-claims-and-token.md)) |
| `joinOrganization` | 초대코드로 기관 가입. 멤버 0명일 때만 admin |
| `regenerateInviteCode` | 초대코드 재발급 — 값은 서버가 CSPRNG 로 생성 + 트랜잭션 중복 확인. 클라이언트가 값을 정하면 남의 기관 코드를 복제할 수 있어 서버 전용 ([ADR-0018](docs/decisions/0018-invite-code-server-only-lifecycle.md)) |
| `approveOrganization` | 기관 신청 수동 승인 (superAdmin) — 승인 + 초대코드 발급을 한 트랜잭션으로 |
| `listOrgMembers` | 기관 멤버 목록 (superAdmin 운영 조회) |
| `withdrawOrganization` | 기관 자진 탈퇴 |
| `purgeOrganizationNow` | 삭제·탈퇴 기관 즉시 영구 삭제 (superAdmin) — 주간 자동 파기(`autoPurgeOrgs`)와 같은 `utils/purgeOrganization.ts` 로 업무 데이터·Storage·소속 계정까지 파기. 접속기록·결제 기록은 법정 보존 |
| `getOrgDocument` | 기관 증빙서류 사본 열람 (superAdmin) — 다운로드 토큰 URL 대신 인가를 거쳐 파일을 내려준다. 그 기관의 `uniqueNumberImage.{jpg,pdf}` 만 |
| `askAI` | 인앱 AI 문의 (Claude 우선 · Gemini 보조). 레이트리밋 fail-closed |
| `submitOrgApplication` | 기관 가입 신청 — **비인증** 공개 엔드포인트. 이메일·IP·전역 3겹 레이트리밋(좁은 것부터 소모) |
| `submitPublicFeedback` | 비로그인 의견 접수 |
| `generateFeedbackDraft` `regenerateFeedbackDraft` | 의견 답변 AI 초안 생성·재생성 (superAdmin) |
| `createOrder` `confirmPayment` | 토스페이먼츠 주문 생성·결제 확정 |
| `recordAuditSession` | 로그인 직후 접속 세션 기록 — IP·UA 는 서버만 신뢰 가능 ([ADR-0006](docs/decisions/0006-personal-data-audit-logging.md)) |

### 트리거 — Firestore (13)

| 함수 | 용도 |
|---|---|
| `setCustomClaims` | `users` 변경 → Custom Claims 동기화. rules 권한의 유일한 원천 |
| `trackFirstEmployee` | 기관 첫 직원 가입 추적 |
| `notifyRoleChange` | 역할 변경 알림 |
| `autoApproveOrgApplication` | 기관 신청 자동승인 — 엄격 4조건(기관명 일치·고유번호·비영리·중복 없음). 미통과는 자동거절이 아니라 `pending` 유지 ([ADR-0015](docs/decisions/0015-org-auto-approval-strict-criteria.md)) |
| `auditBeneficiaryWrite` `auditActivityRecordWrite` `auditActivityPlanWrite` `auditUserWrite` `auditBeneficiaryMonthlyActivityWrite` `auditVoucherPaymentWrite` `auditClassMatchingWrite` `auditHourHistoryWrite` | 개인정보 쓰기 감사 로그 (2년 보관, 법정의무). 대상 컬렉션 정본은 `functions/src/triggers/auditDataWrite.ts` 의 `AUDITED_COLLECTIONS` |
| `auditOrgPermissionWrite` | 접근권한 변경만 골라 기록 — 3년 보관 트랙 |

### 스케줄러 (5)

개별 스케줄을 두 개의 묶음으로 통합했다. 스케줄 하나당 Cloud Scheduler 작업 하나라 비용이
붙고, 무엇보다 **실행 순서를 코드로 고정**할 수 있다(백업이 영구 삭제보다 먼저여야 한다).

| 함수 | 스케줄 | 하는 일 |
|---|---|---|
| `nightlyMaintenance` | 매일 00:05 KST | `WEEKLY_TASKS` 와 같은 러너로 순차 실행 — 종결 이용자 반영 → 회수된 접근 정합성 → 삭제된 Auth 계정의 `users` 익명화(예전 1세대 `onUserDelete` 대체) → 인증서 이미지 정리 → 공휴일 동기화. 종결 반영이 맨 앞인 이유는 뒤 작업들이 이용 상태를 읽기 때문 |
| `weeklyMaintenance` | 매주 일요일 03:00 KST | Firestore 전체 백업 → soft-delete 30일 경과 기관 영구 삭제 → 고아 참조 탐지(알림만, 삭제 안 함 — [ADR-0013](docs/decisions/0013-beneficiary-hard-delete-guard.md)). 백업이 맨 앞인 것이 이 목록의 요점이다 |
| `archiveAccessLogs` | 매월 2일 03:10 KST | 접속기록 월별 아카이브 (Storage export). 03:00 주간 백업과 겹치지 않게 10분 뒤 |
| `computeDashboardStats` | 6시간마다 | superAdmin 대시보드 통계 사전 계산. **시간당 → 6시간으로 늦춘 것은 읽기 비용 대응이므로 되돌리지 말 것**(R8) |
| `snapshotMonthlyBilling` | 매월 1일 01:00 KST | 전월 과금 기준 스냅샷 |

### 발송·알림 (6)

| 함수 | 용도 |
|---|---|
| `sendAdminNotice` | 관리자 공지 FCM 전송 (onCall) |
| `sendApprovalEmail` | 기관 승인 이메일 발송 (onCall, nodemailer) |
| `sendManualApprovalAlimtalk` | 수동 승인 시 알림톡 발송 (onCall) |
| `sendManualRejectionAlimtalk` | 신청 거절 사유 안내 알림톡 (onCall). 이메일 폴백 없음 |
| `notifyNewApplication` | 신규 기관 신청 알림 (트리거) |
| `sendFeedbackReply` | 의견 답변 발송 (onCall, superAdmin) |

알림톡은 Cafe24 PHP 프록시 → 알리고 경로다. 템플릿 본문은 등록본과 **글자 단위로** 같아야
한다(LF 개행). 발송 실패 시 자동 재시도를 넣지 않는다 — 알림톡은 멱등이 아니라 중복 발송된다.

### 캐싱 (1)

| 함수 | 용도 |
|---|---|
| `refreshDashboardStats` | superAdmin 이 대시보드 통계를 즉시 갱신 (onCall). 6시간 스케줄을 기다리지 않기 위한 수동 트리거 |

---

## 라이선스

비공개 프로젝트
