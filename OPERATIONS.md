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
| Firestore 백업 | Cloud Storage → `backups/firestore/YYYY-MM-DD/` — 매주 일요일 03:00 KST 실행이므로 주초에 최신 일요일 폴더 존재 확인. 백업이 확인되지 않으면 그 주 영구 삭제는 보류되고 ERROR 알림이 온다 (§4.2) |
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
4. 30일 이내: "삭제된 기관" 탭에서 복구 가능. [영구 삭제]를 누르면 30일을 기다리지 않고 즉시 파기된다
   (`purgeOrganizationNow` — 범위는 아래 5와 같다. 실패하면 기관이 목록에 남고, 다시 누르면 남은 것만 지운다)
5. 30일 경과: `weeklyMaintenance` 의 autoPurgeOrgs 단계가 자동 영구 삭제 (매주 일요일 03:00 KST)
   → 단, **같은 실행의 백업이 성공으로 확인된 경우에만** 실행된다. 확인 안 되면 그 주는
     보류되고 ERROR 알림이 온다 (§4.2 / ADR-0020)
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
| `[함수명] Claude 실패 — Gemini 로 넘김: …` (경고) | 주력 AI(Claude) 호출 실패·거절·시간 초과 — 기능은 Gemini 로 계속 동작 | 잦으면 Anthropic Console 에서 키·사용 한도·결제 확인. 상태 코드 401=키, 429=한도, 529=과부하 |
| `Gemini API quota exceeded` | 보조 AI 일일 한도 초과 (Claude 도 실패한 경우에만 드러남) | Google Cloud Console → API 할당량 확인/증가 |
| `messaging/registration-token-not-registered` | FCM 토큰 만료 | 자동 삭제됨 (조치 불필요, `functions/src/utils/sendNotification.ts`) |
| `GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다` | `functions/.env`의 `GMAIL_USER` 누락 또는 호출 함수의 `secrets: [GMAIL_APP_PASSWORD]` 미선언 | `functions/src/utils/secretParams.ts` 주석 참고 → 수정 후 `firebase deploy --only functions` |

### 3.2 외부 API 장애 시

| API | 영향 | 대응 |
|-----|------|------|
| 공휴일 API (공공데이터 포털) | 신규/임시 공휴일 미반영 — 클라이언트는 Firestore 캐시(`system/holidays`)만 읽으므로 기존 데이터는 유지 | **대응 불필요** — `nightlyMaintenance` 의 4번 작업 `syncHolidays`(매일 00:05 KST, §3 표)가 다음 날 자동 재시도한다. WARNING 알림은 "오늘 못 받았다"는 기록일 뿐이다. ERROR로 올라오면(올해 캐시가 비었거나 올해분을 7일 이상 갱신 실패 — 내년분 실패는 알리지 않는다) 포털 장애 공지를 확인하고 `system/holidays` 문서에 수동 입력 |

### 3.3 서비스 전체 장애 시

1. [Firebase Status](https://status.firebase.google.com/) 확인
2. Sentry 대시보드에서 에러 패턴 확인
3. 최근 배포가 원인이면 → [ROLLBACK.md](ROLLBACK.md) 절차대로 Rules → Functions → Hosting 순 롤백

---

## 4. 데이터 관리

### 4.1 스케줄 함수 현황

`functions/src/scheduler/` 기준 (모두 `timeZone: Asia/Seoul`):

`onSchedule` 함수 **하나가 Cloud Scheduler 작업 하나**다. 작업 수는 그 자체가 고정 요금이므로
(§4.3) 표를 실제 코드와 어긋나게 두지 말 것 — 여기 없는 스케줄러는 비용 점검에서 통째로 누락된다.

| 함수 | 스케줄 (KST) | 하는 일 |
|------|-------------|---------|
| `nightlyMaintenance` | 매일 00:05 | 새벽 정비 4건을 순차 실행 (아래 참고). `retryCount: 0` |
| `weeklyMaintenance` | 매주 일요일 03:00 | 주간 정비 3건을 순차 실행 (아래 참고). `retryCount: 1` |
| `archiveAccessLogs` | 매월 2일 03:10 | 접속기록 월간 아카이브 (ADR-0006) |
| `snapshotMonthlyBilling` | 매월 1일 01:00 | 청구 기준 재적 인원 스냅샷 (ADR-0009) |
| `computeDashboardStats` | 6시간 간격 | 슈퍼관리자 대시보드 통계 사전 집계. 활동기록 풀스캔은 하루 1회뿐 (ADR-0007 안 A). 빈도 상향 금지 — [do-not-reintroduce R8](.agent/rules/do-not-reintroduce.md) |

**묶인 정비 작업** (개별 스케줄 함수였다가 2026-08 통합 — 사유: `scheduler/maintenanceRunner.ts`):

| 러너 | 순서 | 작업 | 하는 일 |
|---|:--:|---|---|
| `nightlyMaintenance` | 1 | `syncTerminatedBeneficiaries` | 종결일 도달 이용자 비활성화 |
| | 2 | `reconcileRevokedAccess` | 차단·탈퇴 계정의 실제 잠금 대조 |
| | 3 | `cleanupCertificateImages` | 보존기간 경과 증빙서류 사본 Storage 삭제 |
| | 4 | `syncHolidays` | 공공데이터 공휴일 → `system/holidays` 캐싱 |
| `weeklyMaintenance` | 1 | `backupFirestore` | Firestore **전체** 관리형 export (`collectionIds: []`) → `backups/firestore/YYYY-MM-DD/`. **완료(LRO)까지 확인**한다 |
| | 2 | `autoPurgeOrgs` | soft delete/탈퇴 30일 경과 기관의 Storage·업무 데이터(이용자·활동기록·계획·바우처 등, `utils/orgDataPurge.ts`)·소속 users·기관 문서 영구 삭제. 접속기록·결제/청구 기록은 법정 보존이라 남긴다. **1번이 `succeeded` 로 확인된 경우에만 실행** |
| | 3 | `auditOrphanReferences` | 고아 참조 점검 (읽기 전용 — 백업과 무관하게 항상 실행) |

**순서는 의미가 있지만, 순서가 안전장치는 아니다.** 새벽 정비는 종결 반영이 먼저여야 하고
(뒤 작업이 이용 상태를 읽는다), 주간 정비는 백업이 영구 삭제보다 먼저여야 한다(되돌릴 근거).
다만 영구 삭제는 순서가 아니라 **명시적 선행 성공 조건**(`requires: ["backupFirestore"]` +
`confirmSuccess: backupSucceeded`)으로 묶여 있다 — 백업 성공이 확인되지 않으면 그 주 파기는
**보류**된다(ADR-0020). 작업마다 try/catch 로 격리해 하나가 실패해도 나머지가 돌고, 전부
돌린 뒤 실패가 있으면 집계 에러를 던져 실패 알림이 걸린다.
`functions/src/__tests__/maintenanceRunner.test.ts` 가 이 성질과 순서, 선행 조건 배선,
그리고 "두 러너에 같은 작업이 중복/누락되지 않음"을 고정한다.

> ⚠️ **개별 작업을 되살릴 때**는 `index.ts` 에 export 를 늘리기 전에 러너의 목록에서 빼야
> 한다. 양쪽에 있으면 같은 작업이 하루 두 번 돈다 — 파기·영구삭제 작업에서는 그게 사고다.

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

`weeklyMaintenance` 의 `retryCount: 1` 이라 실패 알림은 **한 번의 실행에 두 건** 온다 —
두 건이라고 두 주가 실패한 것이 아니다. 며칠째 실패했는지는 알림 개수가 아니라
`backups/firestore/` 폴더 목록으로 본다.

#### 백업 상태와 영구 삭제 보류 (ADR-0020, 2026-09 변경)

백업은 단독 함수가 아니라 `weeklyMaintenance` 의 첫 작업이고, **완료까지 확인**한다.
`exportDocuments` 는 장기 실행 작업(LRO)을 시작하고 즉시 돌아오므로, 예전처럼 그 응답만
보고 끝내면 "요청 접수"를 성공으로 읽게 된다.

| 상태 | 뜻 | `autoPurgeOrgs` |
|---|---|:--:|
| `succeeded` | export 완료 확인됨 | ✅ 실행 |
| `failed` | 요청 실패 또는 LRO 오류 종료 (예외 → 재시도·실패 알림) | ⛔ 보류 |
| `unknown` | 480초 마감 안에 완료를 확인하지 못함 | ⛔ 보류 |
| `running` | 이전 실행의 export 가 아직 진행 중 (새 export 를 걸지 않았다) | ⛔ 보류 |

> **이전 동작과의 차이**: 예전에는 백업이 실패한 주에도 영구 삭제가 그대로 진행됐다.
> 지금은 **백업 성공이 확인된 주에만** 진행된다. 파기가 미뤄지는 것은 되돌릴 수 있지만,
> 백업 없는 영구 삭제는 되돌릴 수 없다.

진행 중인 export 작업 이름은 Firestore 의 **`system/firestoreBackup`** 문서에 남는다
(`pending`). 재시도와 다음 주 실행은 그 작업부터 이어서 확인하며, 진행 중이면 새 export 를
**다시 걸지 않는다**(중복 비용·경로 충돌 방지). 이 문서를 사람이 미리 만들어 둘 필요는 없다 —
없으면 "진행 중 작업 없음"으로 본다.

#### 보류 알림을 받았을 때

알림 제목은 `🚨 Cloud Function Error: weeklyMaintenance`, 본문은
`autoPurgeOrgs 건너뜀 — 선행 조건 미충족: …` 이고 **사유가 그대로 실려 온다.**

| 알림 속 사유 | 원인 | 할 일 |
|---|---|---|
| `선행 작업 backupFirestore: …PERMISSION_DENIED…` 등 실패 문구 | export 요청 또는 LRO 실패 | 위 §4.2 의 IAM 절차 → 다음 주 실행에서 자동 해소. 급하면 스케줄러 잡 수동 실행 |
| `…백업 완료를 확인하지 못했습니다…` (`unknown`) | 480초 안에 끝나지 않음 | `backups/firestore/<날짜>/` 에 파일이 쌓이는지 확인. 정상이면 **조치 불필요** — 다음 실행이 이어서 확인하고 그때 파기가 진행된다 |
| `…이전 실행의 백업이 아직 진행 중입니다…` (`running`) | 앞 실행의 export 가 계속 중 | 같음. 며칠째 같은 알림이면 `system/firestoreBackup.pending` 의 작업을 `gcloud firestore operations describe <이름>` 으로 확인 |

보류가 **2주 이상 이어지면** 파기 의무(개인정보 보호법)가 밀리는 것이므로, 백업 문제를
먼저 해결한 뒤 스케줄러 잡을 수동 실행해 그 주 안에 파기를 마칠 것.

```powershell
gcloud scheduler jobs run <weeklyMaintenance 잡이름> --location=asia-northeast3 --project=<프로젝트ID>
```

#### 접속기록 아카이브 실패 `NOT_FOUND: bucket does not exist` (2026-09-01)

`archiveAccessLogs` 가 대상 버킷을 `${projectId}.appspot.com` 으로 **하드코딩**하고 있었다 —
위 백업 장애와 같은 원인인데, 2026-08 교정 때 `backupFirestore` 만 고치고 이 함수가 남았다.
같은 하드코딩이라도 오류 문구는 다르게 나온다: 백업 때는 `PERMISSION_DENIED`,
여기서는 `5 NOT_FOUND: Google Cloud Storage bucket does not exist` 다. 문구가 달라도
**버킷 이름을 확인하는 것이 먼저**다.

- **조치**: `buildArchiveUri(getStorage().bucket().name, yearMonth)` 로 기본 버킷에서 받아온다.
  회귀 테스트는 `functions/src/__tests__/auditLog.test.ts` 의 `buildArchiveUri` describe.
- **밀린 달 채우기**: 이 함수는 **월 1회**라 배포만으로는 실패한 달이 자동으로 채워지지 않는다.
  원본 접속기록은 Firestore 에 그대로 있으므로 아래처럼 직접 export 를 걸어 메운다.
  이 명령은 gcloud 가 Firestore Admin API 를 직접 부르므로 **함수 배포 전에 돌려도 된다.**

```powershell
# 수동 아카이브 — 스케줄러 함수가 하는 것과 같은 export
# ⚠️ 두 가지가 PowerShell 에서 조용히 어긋난다.
#   ⓐ 줄 이어쓰기: bash 의 `\` 는 "unrecognized arguments: \" 로 죽는다 → 반드시 한 줄.
#   ⓑ 쉼표 목록: 따옴표 없이 쓰면 PowerShell 이 배열로 보고 공백으로 이어 붙여 넘긴다.
#      그러면 `accessLogs auditReviews` 라는 없는 컬렉션 하나를 내보내는 셈이라
#      **매칭 0건인데도 export 는 성공**하고 폴더·메타데이터까지 생긴다 → 빈 아카이브를
#      성공으로 오인하게 된다. 값을 반드시 따옴표로 묶는다.
gcloud firestore export gs://<기본 버킷>/audit-archive/accessLogs/<YYYY-MM> --collection-ids="accessLogs,auditReviews" --project=<프로젝트ID>

# 검증 ①: 출력의 collectionIds 가 두 줄(accessLogs / auditReviews)로 나오는지 본다.
#          한 줄에 공백으로 붙어 있으면 위 ⓑ 에 걸린 것이다.
# 검증 ②: 폴더 존재가 아니라 **크기**로 본다 — 빈 export 도 폴더는 만든다.
gsutil du -sh gs://<기본 버킷>/audit-archive/accessLogs/<YYYY-MM>/
gsutil ls gs://<기본 버킷>/audit-archive/accessLogs/

# 빈 export 를 지우고 다시 걸 때 — Firestore export 는 이미 export 가 있는 경로를 거부한다
#   ERROR: INVALID_ARGUMENT: Path already exists: .../<YYYY-MM>.overall_export_metadata
# 잘못 만들어진 export 를 먼저 지운 뒤 재실행한다. 지우는 것은 GCS 사본뿐이고
# **Firestore 원본 접속기록은 그대로다.**
gsutil -m rm -r gs://<기본 버킷>/audit-archive/accessLogs/<YYYY-MM>
```

⚠️ 이 백필로 `<YYYY-MM>` 경로를 채우면, 같은 달을 대상으로 하는 **스케줄러 실행은
`Path already exists` 로 실패**한다(경로가 이미 찼으므로). 백필한 달의 정기 실행이 아직
남아 있다면 실패 알림이 한 번 올 수 있다 — 아카이브는 이미 있으므로 조치할 것은 없다.

⚠️ 서비스 에이전트(`service-<프로젝트번호>@gcp-sa-firestore.iam.gserviceaccount.com`)의 버킷
쓰기 권한은 위 §4.2 에서 이미 부여했다. 그게 빠져 있으면 버킷 이름을 고쳐도 이번엔
`PERMISSION_DENIED` 로 실패한다.

#### 접속기록 TTL 정책이 꺼져 있던 문제 (2026-09-02)

위 아카이브 장애를 조사하다 함께 발견했다. 접속기록 파기는 **Firestore TTL 정책 하나**에만
의존하는데(ADR-0006 — 스케줄러 코드 없음), 그 정책이 2026-08-02 설정 직후 해제된 뒤 약 한 달간
꺼진 채였다.

**이 고장은 저장소에서 보이지 않는다.** TTL 은 코드가 아니라 데이터베이스 설정이라 배포·테스트·
CI 어디에도 걸리지 않고, 내부관리계획에는 "적용·상태 ACTIVE" 로 적혀 있었다. 파기 대상이 아직
없어(로깅 시작 2026-08-03, 보존 2년) 실제 파기 누락은 없었지만, 방치됐다면 2028-08 부터
초과 보관이 됐다.

```powershell
# 확인 — 월 1회 접속기록 점검 때 함께 본다 (내부관리계획 §7.6)
gcloud firestore fields ttls list --project=<프로젝트ID>

# 0건이면 꺼진 것이다. 급할 때 즉시 재적용:
gcloud firestore fields ttls update expireAt --collection-group=accessLogs --enable-ttl --project=<프로젝트ID>
```

> **꺼졌던 원인은 배포였다 (2026-10-05 확인).** `deploy.yml` 의 `firestore:indexes --force` 가
> `firestore.indexes.json` 에 없는 필드 설정을 지운다. 지금은 TTL 이 그 파일의 `fieldOverrides` 에
> 선언돼 있어 배포가 다시 켠다. gcloud 로 켠 것은 다음 배포 전까지의 응급조치일 뿐이니,
> 0건이 다시 나오면 `fieldOverrides` 에서 선언이 빠지지 않았는지부터 본다.

`state: ACTIVE` 가 나오면 정상이다. 켜는 순간 `expireAt` 이 이미 지난 문서는 24시간 내 삭제되므로,
보존기간을 줄이는 방향의 변경과 함께 켜지 않는다.

### 4.3 요금 점검

청구액이 튀었을 때 **먼저 SKU 를 본다.** GCP 콘솔 → 결제 → 보고서에서 그룹화를 **SKU** 로 놓으면
어느 항목이 올랐는지 한 줄로 나온다. 이걸 건너뛰고 코드를 뒤지면 엉뚱한 곳을 고친다 —
아래 항목들은 성격이 전혀 달라서, 그래프 모양만으로도 후보를 좁힐 수 있다.

| 모양 | 성격 | 해당 항목 |
|---|---|---|
| **매일 같은 금액**(평평한 바닥) | 사용량과 무관한 고정비 | Cloud Scheduler 작업 수, Artifact Registry 이미지 보관, Cloud Storage 보관, Secret Manager 버전 |
| **날마다 들쭉날쭉** | 트래픽 비례 | Firestore read/write, 함수 호출·실행시간, 알림톡·AI 외부 호출 |

- **Cloud Scheduler**: 작업 3개까지 무료, 이후 **작업당 월 $0.10**. 현재 `onSchedule` 함수가
  6개이므로 3개가 과금된다(월 약 $0.30). 2026-08 통합 전에는 11개(8개 과금, 월 약 $0.80)
  였다. 스케줄러를 새로 추가하면 실행 빈도와 **무관하게** 이 고정비가 늘어나므로, 새 정기
  작업은 새 `onSchedule` 을 만들기 전에 `nightlyMaintenance`·`weeklyMaintenance` 에 작업으로
  얹을 수 있는지 먼저 볼 것.
- **Artifact Registry**: 함수 배포마다 컨테이너 이미지가 쌓인다. 함수가 41개라 배포 1회의
  적립량이 크다. 자동 정리 정책이 **기본으로 없으므로** 콘솔에서 정리 정책(예: 최신 3개 유지)을
  걸어 두지 않으면 배포할수록 고정비가 늘어난다.
- **Firestore read**: `computeDashboardStats` 가 하루 4회 전 컬렉션 풀스캔이라 활동기록 총량에
  비례해 늘어난다. 임계치와 이행 경로는 [ADR-0007](docs/decisions/0007-dashboard-full-scan-cost.md).

#### Storage 수명주기 정책 (`storage-lifecycle.json`)

이 파일은 **자동 배포되지 않는다** — `firebase deploy` 대상이 아니라서 저장소에만 있고,
버킷에 적용하는 것은 수동이다. 파일을 고쳤으면 반드시 아래를 실행해야 실제로 반영된다.

> 🚨 **`--lifecycle-file` 은 규칙을 추가하지 않고 파일 내용으로 전체를 교체한다.**
> 낡은 체크아웃에서 실행하면 **그 브랜치에 없는 규칙이 버킷에서 사라진다.** 2026-08-22 에
> 실제로 발생했다 — `feedbacks/` 90일 규칙이 들어오기 전 브랜치에서 적용해, 프로덕션에서
> 피드백 이미지 자동 파기가 조용히 없어졌다(개인정보 파기 규칙이 명령 한 줄로 풀렸다).
>
> **적용 전에 파일이 최신인지 확인한다.** 어느 브랜치에 있든 master 와 대조하면 된다:
>
> ```bash
> git fetch origin master
> git diff origin/master -- storage-lifecycle.json   # 의도한 차이만 보이는지 확인
> cat storage-lifecycle.json                          # 규칙 개수를 눈으로 확인
> ```
>
> 적용 **후**에도 규칙 개수를 대조한다. 줄어들었으면 무언가를 지운 것이다.

```bash
gcloud storage buckets update gs://<기본 버킷> --lifecycle-file=storage-lifecycle.json
# 확인 — gcloud storage 의 필드명은 lifecycle 이 아니라 lifecycle_config 다.
# 헷갈리면 gsutil 쪽이 확실하다(빈 출력이 "규칙 없음"인지 "필드명 오타"인지 구분된다).
gsutil lifecycle get gs://<기본 버킷>
```

현재 규칙: `temp/`·`temp_exports/`·`ocr_images/` 30일 삭제, `feedbacks/`·`backups/` 90일 삭제.

#### `backups/` 90일 — 기준은 용량이 아니라 파기 의무 ([ADR-0014](docs/decisions/0014-backup-retention-90-days.md))

```
gcloud storage du gs://<기본 버킷>/backups/ --summarize --readable-sizes
→ 43.17MiB
```

**요금 관점에서는 손댈 값이 없다.** 43MiB 는 Standard 클래스로 월 $0.001 수준이고,
Nearline·Coldline 으로 전환해도 절감액이 월 ₩1 미만이다. 반면 Coldline 은 복원할 때
검색 비용과 절차가 붙는다 — 재해복구는 그런 마찰을 더할 자리가 아니다. 그래서 한때
넣었던 전환 규칙을 걷어냈다. **용량을 근거로 이 경로를 다시 최적화하지 말 것.**

**남아 있는 문제는 요금이 아니라 파기다.** 앱은 개인정보를 의도적으로 지운다 —
`autoPurgeOrgs` 는 탈퇴·삭제 기관의 업무 데이터와 소속 users 를 30일 후 **영구 삭제**하고,
`cleanupCertificateImages` 는 증빙서류 사본을 파기하며, `accessLogs` 는 TTL 로 2년에
파기된다(ADR-0006, 법 제21조). 그런데 주간 전체 export 는 그 모든 것의 사본을
**기간 제한 없이** 들고 있다. 즉 앱이 파기한 데이터가 백업에 계속 살아 있다.

그래서 **90일 삭제**로 정했다. 가장 늦게 파기되는 경로가 `autoPurgeOrgs`(30일)이므로
최악의 경우 파기 데이터가 백업에 남는 기간이 약 120일로 분기 이내에 맞아떨어지고,
`feedbacks/` 와 같은 기간이라 정책이 하나로 설명된다. 30일은 택하지 않았다 — 2026-08 에
백업이 몇 주 연속 실패한 전례가 있어(§4.2), 실패를 늦게 알아차렸을 때 돌아갈 지점이
남지 않을 수 있다. 근거와 대가는 ADR-0014.

> ⚠️ 이 규칙을 **처음 적용하는 순간** 90일 초과 백업이 삭제된다. 되돌릴 수 없으므로,
> 보관해야 할 특정 시점이 있으면 먼저 다른 경로로 복사할 것.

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

규칙은 **master 머지로 자동 배포된다** — `deploy.yml` 의 `--only functions,firestore:rules,firestore:indexes,storage`.
(2026-09 이전에는 `storage` 가 빠져 있어 Storage 규칙만 수동 배포가 필요했다.)

```bash
# 현재 규칙 확인
cat firestore.rules
cat storage.rules

# 긴급 수동 배포 (자동 경로가 막혔을 때만)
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
fnm use 24 && npm run build && firebase deploy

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
