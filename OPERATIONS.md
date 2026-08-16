# 🛠️ 운영 가이드 (OPERATIONS)

> 슈퍼관리자 및 운영 담당자를 위한 서비스 운영 매뉴얼
>
> 이 문서의 스케줄·함수명·환경변수는 `functions/src/` 코드를 근거로 한다.
> 코드와 어긋난 내용을 발견하면 문서를 코드에 맞춰 고친다 (검증 근거가 없는 항목은 적지 않는다).

---

## 1. 일상 운영 체크리스트

### 매일 확인

| 항목 | 확인 방법 | 정상 기준 |
|------|----------|----------|
| Functions 에러 | `npm run health` 또는 Firebase Console → Functions → 로그 | ERROR 0건 |
| Sentry 에러 | [Sentry 대시보드](https://sentry.io) | 새 이슈 없음 |

### 주간 확인

| 항목 | 확인 방법 |
|------|----------|
| Firestore 백업 | Cloud Storage → `backups/firestore/YYYY-MM-DD/` — 매주 일요일 03:00 KST 실행이므로 주초에 최신 일요일 폴더 존재 확인 |
| Dependabot 알림 | GitHub → Security → Dependabot alerts |
| npm 보안 감사 | `npm run audit` |
| Functions 사용량 | Firebase Console → Functions → 사용량 탭 |
| Firestore 읽기/쓰기 | Firebase Console → Firestore → Usage 탭 |

---

## 2. 기관 관리 절차

### 2.1 기관 신청 승인

```
1. 슈퍼관리자 로그인 → 기관 신청 관리
2. "대기 중" 탭에서 신청 확인
3. AI 검증 결과 확인:
   - ✅ aiVerified: true → 이미 자동 승인됨
   - ⚠️ aiVerified: false → 수동 검토 필요
     → 고유번호증 사본 이미지 확인
     → 기관명 일치 여부, 문서 유형 확인
4. "승인" 클릭 → 초대 코드 자동 생성 + 이메일 발송
5. 이메일 발송 실패 시 → 수동으로 초대 코드 전달
```

### 2.2 기관 삭제

```
1. 기관 관리 → 대상 기관 → "삭제" 클릭
2. soft delete 적용 (status: 'deleted')
3. 소속 직원은 즉시 로그인 불가 (실시간 감지)
4. 30일 이내: "삭제된 기관" 탭에서 복구 가능
5. 30일 경과: autoPurgeOrgs 함수가 자동 영구 삭제 (매주 일요일 04:00 KST 실행)
```

### 2.3 기관 복구

```
1. 기관 관리 → "삭제된 기관" 탭
2. 대상 기관 → "복구" 클릭
3. status가 'approved'로 복원
4. 소속 직원이 다시 로그인 가능
```

---

## 3. 장애 대응

### 3.1 Cloud Functions 에러 발생 시

```bash
# 최근 에러 로그 조회
npm run health

# 또는 Firebase CLI로 직접 확인 (예: OCR 함수만)
firebase functions:log --only ocrDocument
```

**자주 발생하는 에러:**

| 에러 | 원인 | 조치 |
|------|------|------|
| `Gemini API quota exceeded` | AI API 일일 한도 초과 (ocrDocument·askAI 등) | Google Cloud Console → API 할당량 확인/증가 |
| `messaging/registration-token-not-registered` | FCM 토큰 만료 | 자동 삭제됨 (조치 불필요, `functions/src/utils/sendNotification.ts`) |
| `GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다` | `functions/.env`의 `GMAIL_USER` 누락 또는 호출 함수의 `secrets: [GMAIL_APP_PASSWORD]` 미선언 | `functions/src/utils/secretParams.ts` 주석 참고 → 수정 후 `firebase deploy --only functions` |

### 3.2 외부 API 장애 시

| API | 영향 | 대응 |
|-----|------|------|
| 공휴일 API (공공데이터 포털) | 신규/임시 공휴일 미반영 — 클라이언트는 Firestore 캐시(`system/holidays`)만 읽으므로 기존 데이터는 유지 | **대응 불필요** — `syncHolidaysScheduled`(매일 06:00 KST)가 다음 날 자동 재시도한다. WARNING 알림은 "오늘 못 받았다"는 기록일 뿐이다. ERROR로 올라오면(올해 캐시가 비었거나 7일 이상 갱신 실패) 포털 장애 공지를 확인하고 `system/holidays` 문서에 수동 입력 |

### 3.3 서비스 전체 장애 시

1. [Firebase Status](https://status.firebase.google.com/) 확인
2. Sentry 대시보드에서 에러 패턴 확인
3. 최근 배포가 원인이면 → [ROLLBACK.md](ROLLBACK.md) 절차대로 Rules → Functions → Hosting 순 롤백

---

## 4. 데이터 관리

### 4.1 스케줄 함수 현황

`functions/src/scheduler/` 기준 (모두 `timeZone: Asia/Seoul`):

| 함수 | 스케줄 (KST) | 하는 일 |
|------|-------------|---------|
| `backupFirestore` | 매주 일요일 03:00 | Firestore **전체** 관리형 export (`collectionIds: []`) → 기본 버킷의 `backups/firestore/YYYY-MM-DD/` |
| `autoPurgeOrgs` | 매주 일요일 04:00 | soft delete/탈퇴 30일 경과 기관 + 소속 users 영구 삭제 |
| `cleanupCertificateImages` | 매일 04:00 | 승인 30일 경과 기관의 고유번호증 사본 Storage 삭제 |
| `syncHolidaysScheduled` | 매일 06:00 | 공공데이터 공휴일 → `system/holidays` 캐싱 (실패한 날은 건너뛰고 다음 날 재시도) |
| `sendInactiveOrgAlimtalkScheduled` | 평일 14:00 | 미활동 기관 리마인드 알림톡 |
| `computeDashboardStats` | 6시간 간격 | 슈퍼관리자 대시보드 통계 사전 집계 (빈도 상향 금지 — [do-not-reintroduce R8](.agent/rules/do-not-reintroduce.md)) |

### 4.2 백업 확인·복구

- **자동 백업**: 위 `backupFirestore` — 매주 일요일 03:00 KST, 전체 컬렉션.
- **확인**: Firebase Console → Storage → **기본 버킷** → `backups/firestore/` 폴더에 최신 일요일 날짜 존재.
  - 대상 버킷은 코드에 하드코딩하지 않고 admin SDK 기본 버킷(`getStorage().bucket()`)에서 받아온다.
    한때 `${projectId}.appspot.com`으로 박혀 있었는데, 기본 버킷이 `.firebasestorage.app`인
    프로젝트에는 그 버킷이 없어서 export가 `PERMISSION_DENIED`로 실패한다.
  - 폴더 날짜는 **KST 기준**이라 실행일(일요일)과 일치한다.
    ⚠️ 이 교정 **이전에 만들어진 폴더는 UTC 기준**이라 토요일 날짜로 찍혀 있다 —
    과거 백업을 찾을 때는 하루 앞도 함께 본다.
- **복구**: 관리형 export 포맷이므로 `gcloud firestore import gs://<기본 버킷>/backups/firestore/<날짜>/` 로 복원한다.
  ⚠️ import는 기존 문서를 덮어쓴다 — 부분 복구가 필요하면 별도 프로젝트/에뮬레이터에 import 후 필요한 문서만 옮길 것.
- **수동 JSON 내보내기**: `npm run db-export` (`scripts/db-export.ts`).

#### 백업 실패 `PERMISSION_DENIED: The caller does not have permission` (2026-08-16)

**export 는 두 주체가 나눠 한다** — 함수 SA 가 `exportDocuments` 를 **호출**하고, 파일은
**Firestore 서비스 에이전트**가 버킷에 **쓴다.** 둘 중 하나만 권한이 없어도 위 오류가 뜨고,
문구는 늘 "caller" 라 원인을 호출자 쪽으로 오해하기 쉽다.

실제 원인은 **쓰는 쪽**이었다. `.firebasestorage.app` 기본 버킷은 예전 `.appspot.com` 과 달리
서비스 에이전트에게 스토리지 권한이 자동으로 붙지 않는다. 함수 SA
(`<번호>-compute@developer.gserviceaccount.com`)는 `roles/editor` 를 이미 갖고 있어
호출 권한은 처음부터 문제가 없었다.

```powershell
# 파일을 쓰는 주체 — 이것이 빠져 있었다
gcloud storage buckets add-iam-policy-binding gs://<기본 버킷> --member="serviceAccount:service-<프로젝트번호>@gcp-sa-firestore.iam.gserviceaccount.com" --role="roles/storage.admin"

# 호출 주체 — Editor 에 포함돼 있지만, Editor 회수에 대비해 명시적으로 부여해 둔다
gcloud projects add-iam-policy-binding <프로젝트ID> --member="serviceAccount:<번호>-compute@developer.gserviceaccount.com" --role="roles/datastore.importExportAdmin"

# 검증: 스케줄러 잡을 즉시 실행하고 backups/firestore/<오늘 KST 날짜>/ 생성 확인
gcloud scheduler jobs list --location=asia-northeast3 --project=<프로젝트ID>
gcloud scheduler jobs run <잡이름> --location=asia-northeast3 --project=<프로젝트ID>
```

`retryCount: 1` 이라 실패 알림은 **한 번의 실행에 두 건** 온다 — 두 건이라고 두 주가 실패한
것이 아니다. 며칠째 실패했는지는 알림 개수가 아니라 `backups/firestore/` 폴더 목록으로 본다.

---

## 5. 보안 관리

### 5.1 환경변수·시크릿 갱신

시크릿(비밀값)은 Secret Manager, 비밀이 아닌 설정은 `.env` — 분리 기준과 배포 충돌 주의사항은
`functions/src/utils/secretParams.ts` 주석과 [ADR-0001](docs/decisions/0001-deploy-env-and-secret-hardening.md) 참고.

| 키 | 위치 | 갱신 방법 |
|----|------|----------|
| `GEMINI_API_KEY` `TOSS_SECRET_KEY` `GMAIL_APP_PASSWORD` `ALIMTALK_PROXY_TOKEN` | Secret Manager | `firebase functions:secrets:set <키>` → `firebase deploy --only functions` (**`functions/.env`에 같은 키가 남아 있으면 배포가 400으로 실패**) |
| `GMAIL_USER` `ALIMTALK_PROXY_URL` `NEW_ORG_ALERT_EMAIL` `HOLIDAY_API_KEY` `DISCORD_WEBHOOK_URL` `SENTRY_DSN_FUNCTIONS` | `functions/.env` | 값 수정 → `firebase deploy --only functions` |
| `VITE_SENTRY_DSN` 등 `VITE_*` | 루트 `.env` (CI는 `ENV_FILE` 시크릿) | 값 수정 → 빌드+배포 |

### 5.2 Firebase 보안 규칙

```bash
# 현재 규칙 확인
cat firestore.rules
cat storage.rules

# 규칙만 배포
firebase deploy --only firestore:rules,storage
```

**핵심 원칙:**
- 슈퍼관리자: 모든 organizations 읽기/쓰기
- 기관관리자: 자기 기관 데이터만
- 직원: 자기 기관 읽기, 자기 기록만 쓰기
- 기관 간 데이터 완전 격리 — 격리 필드는 컬렉션별로 다름: 대부분 `orgId`, 일부(`organizations`·`users`·`classMatchings`)는 `organizationId` ([AGENTS_SHARED.md](AGENTS_SHARED.md) §4 매핑 참고)

---

## 6. 모니터링 도구

| 도구 | 대상 | URL |
|------|------|-----|
| Firebase Console | Firestore, Auth, Functions, Hosting | [console.firebase.google.com](https://console.firebase.google.com) |
| Sentry | 프론트엔드 런타임 에러 | Sentry 프로젝트 대시보드 |
| GitHub Actions | CI/CD 파이프라인 상태 | GitHub → Actions 탭 |
| Cloud Storage | 백업 데이터 | Firebase Console → Storage |

---

## 7. 유용한 명령어 모음

```bash
# 개발 서버 실행
npm run dev

# 전체 배포 (표준 경로는 master 푸시 → GitHub Actions 자동 배포)
fnm use 22 && npm run build && firebase deploy

# Functions만 배포
firebase deploy --only functions

# 보안 규칙만 배포
firebase deploy --only firestore:rules,storage

# Functions 로그 확인
firebase functions:log -n 50

# 보안 감사
npm run audit

# Functions 상태 점검
npm run health

# 단위 테스트
npm test

# E2E 테스트
npm run test:e2e
```
