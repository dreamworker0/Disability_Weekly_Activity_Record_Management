---
name: secure-coding-guidelines
description: API 키 등 민감한 환경 변수 관리 및 외부 API 호출에 대한 보안 가이드라인
---

# Secure Coding Guidelines

## 1. 외부 API 보안 (Client-side 호출 금지)
클라이언트(React/Vite)에서 외부 API(예: Holiday API, 결제 API 등)를 직접 호출하는 것은 원칙적으로 금지됩니다. API 키가 클라이언트에 노출되는 보안 취약점을 방지하기 위해 다음 패턴을 준수해야 합니다.

* **프론트엔드 `.env` 파일**: `VITE_` 접두사가 붙은 환경 변수에 **절대** 외부 API의 시크릿 키를 포함하지 않습니다. 오직 클라이언트 전용(Firebase 퍼블릭 키 등) 정보만 포함합니다.
* **서버사이드 프록시 패턴**: 외부 API 호출이 필요할 경우, Cloud Functions(예: `holidayProxy`)를 만들어 프록시 역할을 하도록 합니다. 클라이언트는 Firebase Functions 엔드포인트만 호출합니다.

## 2. 서버 사이드 환경 변수 관리 (2단계 체계)
Cloud Functions의 환경 변수는 **비밀 여부에 따라 두 경로로 나뉩니다.** 비밀 키를 `functions/.env`에 두면 안 됩니다.

### 2-1. 비밀 키 → Secret Manager (`defineSecret`)
API 시크릿은 `firebase-functions/params`의 `defineSecret`으로 정의하고 Secret Manager에서 관리합니다. 현재 등록된 시크릿:

| 시크릿 | 정의 위치 |
|--------|----------|
| `TOSS_SECRET_KEY` | `functions/src/api/confirmPayment.ts` |
| `GEMINI_API_KEY` | `functions/src/api/ocrDocument.ts`, `askAI.ts`, `generateFeedbackDraft.ts`, `regenerateFeedbackDraft.ts` |
| `GMAIL_APP_PASSWORD` | `functions/src/utils/secretParams.ts` (공용) |
| `ALIMTALK_PROXY_TOKEN` | `functions/src/utils/secretParams.ts` (공용) |

* **배포 전 필수**: `firebase functions:secrets:set <키이름>` — 미등록 상태에서 `deploy --only functions`는 실패합니다.
* **함수 옵션에 선언 필수**: 시크릿은 함수 옵션 `secrets: [...]`에 선언한 함수에만 환경변수로 마운트됩니다. 발송 헬퍼(`sendAlimtalk` 등)를 간접 호출하는 함수도 해당 시크릿을 선언해야 합니다 (누락 시 런타임에 조용히 실패).
* **`.env` 중복 금지**: 같은 키가 `functions/.env`에 남아 있으면 배포 시 "Secret environment variable overlaps non secret environment variable" 에러로 실패합니다 (2026-06-10 TOSS/GEMINI 전환 때 확인).
* **로컬/에뮬레이터 값**은 `functions/.secret.local`에 둡니다.

### 2-2. 비밀이 아닌 설정 → `functions/.env`
`GMAIL_USER`, `ALIMTALK_PROXY_URL`, `NEW_ORG_ALERT_EMAIL`, `HOLIDAY_API_KEY` 등 비밀이 아닌 설정값은 기존대로 `functions/.env`에 기록합니다. `.env`는 `.gitignore` 대상이므로 새 키 추가 시 팀원 공유가 필요합니다.

> 상세: [.agent/rules/cloud-functions.md](cloud-functions.md) §5 (환경변수), `functions/src/utils/secretParams.ts` 주석

## 3. 권한 및 검증 (Authorization)
Cloud Functions(onCall) 등 민감한 데이터를 다루거나 서버사이드 리소스를 조작하는 함수는 다음과 같이 권한을 철저히 검증해야 합니다.
1. 사용자가 로그인 상태인지 (`request.auth` 확인)
2. 해당 사용자가 필요한 권한(Admin, Employee 등)을 가지고 있는지 (Custom Claims 활용)
