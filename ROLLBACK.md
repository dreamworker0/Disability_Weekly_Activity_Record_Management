# 🔄 배포 롤백 전략

> 프로덕션 장애 발생 시 안전하게 이전 상태로 되돌리는 절차.
> 최종 갱신 2026-09-02 (8월 변경 반영: App Check Firestore enforce · 인덱스 자동 배포 · 스케줄러 통합 · Secret Manager).

---

## 0. 먼저 읽을 것 — 이 저장소의 롤백을 어렵게 만드는 4가지

| # | 사실 | 결과 |
|---|---|---|
| 0-1 | **master 푸시 = 프로덕션 배포**, 그런데 `CI` → `Deploy` **2단 체인**이다 (`deploy.yml` 은 CI *run 완료*에 걸려 있다) | revert 도 PR 로 올려야 해서(master 직접 푸시는 브랜치 보호가 거부) **배포까지 15분 이상** 걸린다. 급하면 **Console 롤백이 훨씬 빠르다**(§1 방법 A) |
| 0-2 | 배포가 `--only functions,firestore:rules,firestore:indexes,storage --force` 다 | 파일에서 사라진 **함수·인덱스가 확인 없이 삭제**된다. 되돌리려면 revert + 재배포뿐 (§2-3, §4) |
| 0-3 | **Cloud Firestore App Check enforce 가 켜져 있다** (2026-08-19, [ADR-0008](docs/decisions/0008-appcheck-auth-unknown-origin.md)) | App Check 가 죽으면 **앱 전체가 즉시 장애**다. 이건 코드 롤백으로 안 낫는다 → §5 |
| 0-4 | `storage.rules` 도 **자동 배포된다** (`deploy.yml` 의 `--only` 에 `storage` 포함) | 코드 롤백(revert + 재배포)으로 Storage 규칙도 함께 되돌아간다. 급하면 §3 의 수동 배포 |

> Firebase 프로젝트 ID: `disability-record-app` (`.firebaserc`)

---

## 장애 시 롤백 순서

> **Rules → Functions → Hosting** 순서로 롤백한다.
> 데이터 접근 규칙이 가장 먼저 안전해야 하고, 프론트엔드는 마지막에 복구한다.

```
0. App Check enforce 가 원인인지 먼저 배제   (전체 장애면 여기부터 — §5)
1. Firestore/Storage Rules 롤백              (데이터 보호 최우선)
2. Cloud Functions 롤백                       (서버 로직 복구)
3. Hosting 롤백                               (프론트엔드 복구)
```

---

## 1. Firebase Hosting 롤백

### 방법 A: Firebase Console (가장 빠름 — 장애 중에는 이걸 쓴다)
1. [Firebase Console](https://console.firebase.google.com) → Hosting
2. **릴리즈 기록**에서 이전 버전 옆 `⋮` 클릭
3. **"롤백"** 선택 → 즉시 반영 (캐시 무효화 포함)

### 방법 B: CLI
```bash
firebase hosting:rollback --project disability-record-app
```

### 방법 C: 이전 커밋으로 재배포
```bash
git log --oneline -5                    # 이전 정상 커밋 확인
git checkout <commit-hash>              # 해당 커밋으로 이동
npm run build                           # 빌드
firebase deploy --only hosting          # Hosting만 배포
git checkout master                     # 원래 브랜치로 복귀
```

> ⚠️ **방법 C 는 `.env` 가 필요하다.** CI 는 `ENV_FILE` 시크릿으로 `.env` 를 만들지만 로컬에는 없을 수 있다.
> 특히 `VITE_RECAPTCHA_V3_SITE_KEY` 가 빠진 채 빌드하면 App Check 가 **경고만 남기고 조용히 꺼진다** —
> 그 빌드를 올리면 Firestore enforce 때문에 전체 장애가 된다(§5). 배포 전 `.env` 를 확인할 것.

---

## 2. Cloud Functions 롤백

### 방법 A: 이전 커밋에서 재배포 (추천)
```bash
git log --oneline -5                    # 이전 정상 커밋 확인
git checkout <commit-hash>              # 해당 커밋으로 이동
cd functions && npm ci && npm run build # 의존성 설치 + 빌드
cd .. && firebase deploy --only functions --project disability-record-app
git checkout master                     # 원래 브랜치로 복귀
```

### 방법 B: GCP Console에서 트래픽 전환
1. [Cloud Console](https://console.cloud.google.com) → Cloud Functions
2. 해당 함수 선택 → **수정 버전** 탭
3. 이전 버전으로 트래픽 100% 전환

### 2-1. 특정 함수만 롤백
```bash
firebase deploy --only functions:ocrDocument,functions:joinOrganization
```

> ⚠️ **스케줄러 개별 작업은 함수가 아니다.** 러너로 통합돼 있어 `--only functions:syncHolidays` 는
> **없는 함수**라 실패한다 — 러너 이름으로 지정해야 한다(`functions/src/scheduler/maintenanceRunner.ts`).

| 배포 단위(함수) | 안에 든 작업 |
|---|---|
| `nightlyMaintenance` (매일 00:05 KST) | `syncTerminatedBeneficiaries` · `reconcileRevokedAccess` · `cleanupCertificateImages` · `syncHolidays` |
| `weeklyMaintenance` | `backupFirestore` · `autoPurgeOrgs` · `auditOrphanReferences` |
| `archiveAccessLogs` | (독립) |
| `computeDashboardStats` | (독립) |
| `snapshotMonthlyBilling` | (독립) |

> 현재 배포된 목록은 항상 `firebase functions:list --project disability-record-app` 로 확인한다 — 이 표보다 그쪽이 정본이다.

### 2-2. Secret Manager — 코드가 아니라 **값**이 원인일 수 있다

`GMAIL_APP_PASSWORD`·`ALIMTALK_PROXY_TOKEN`·`GEMINI_API_KEY`·`TOSS_SECRET_KEY` 는
`defineSecret` 으로 Secret Manager 에서 온다(`functions/src/utils/secretParams.ts`).

- **옛 커밋으로 롤백할 때**: 그 커밋이 참조하는 시크릿이 지금도 존재해야 한다. 없으면 배포가 실패한다.
  ```bash
  firebase functions:secrets:access GEMINI_API_KEY --project disability-record-app   # 값 확인
  firebase functions:secrets:set GEMINI_API_KEY --project disability-record-app      # 새 버전 등록
  ```
- **값 자체가 범인인 실사례**: `GEMINI_API_KEY` 값 앞에 BOM(`U+FEFF`)이 섞여 askAI·OCR·자동승인 등
  Gemini 전 기능이 **오류 없이 조용히** 죽었다(2026-07-29). 코드는 정상이었다.
  → 시크릿을 다시 넣을 때 **줄바꿈·BOM 이 섞이지 않게** 하고, `utils/cleanSecret.ts` 가 걸러 주는지 확인한다.

### 2-3. **함수 삭제는 롤백으로 안 돌아온다**

배포가 `--force` 라, 코드에서 export 가 사라진 함수는 **확인 프롬프트 없이 삭제**된다
(실사례: 2026-09-02 `sendBulkReminder`·`sendInactiveOrgAlimtalkScheduled`).

```bash
# revert 후 재배포만이 복구 경로다. master 는 직접 푸시가 거부되므로 PR 로 올린다.
git switch -c revert/<이름> origin/master
git revert -m 1 <삭제한-머지-커밋>
git push -u origin HEAD
gh pr create --base master --fill   # PR CI → 머지 → master CI → Deploy (15분 이상)
```

Hosting 롤백·트래픽 전환으로는 **되살아나지 않는다.** 삭제된 함수는 배포로만 복구된다.

---

## 3. Firestore / Storage Rules 롤백

### 방법 A: Firebase Console (가장 빠름)
1. Firebase Console → Firestore → **규칙** 탭
2. **규칙 기록** 클릭 → 이전 버전 선택
3. **되돌리기** 버튼

### 방법 B: Git에서 이전 규칙 복원
```bash
git log --oneline -- firestore.rules    # 이전 정상 버전 확인
git checkout <commit-hash> -- firestore.rules
firebase deploy --only firestore:rules --project disability-record-app
```

### Storage Rules — **자동 배포 대상이 아니다**
```bash
git checkout <commit-hash> -- storage.rules
firebase deploy --only storage --project disability-record-app
```

> `deploy.yml` 은 `--only functions,firestore:rules,firestore:indexes,storage` 를 배포한다 — revert 커밋이
> master 에 들어가면 Storage 규칙도 함께 되돌아간다. 위 명령은 CI 를 기다릴 수 없을 때의 수동 경로다.
> 또한 **GCS 수명주기 규칙 적용이 Storage 규칙을 "교체"하는 사고**가 있었다(낡은 체크아웃에서 적용) —
> 수명주기를 건드린 뒤에는 `storage.rules` 가 의도한 내용인지 반드시 다시 확인한다.

---

## 4. Firestore 인덱스 롤백 — **즉시 복구가 안 된다**

`deploy.yml` 이 `firestore:indexes` 를 `--force` 로 배포하므로,
`firestore.indexes.json` 에서 지운 인덱스는 **바로 삭제**된다(로그: `firestore: Deleting N indexes...`).

```bash
git checkout <commit-hash> -- firestore.indexes.json
firebase deploy --only firestore:indexes --project disability-record-app
```

> ⚠️ **인덱스 생성은 즉시 끝나지 않는다** — 컬렉션 크기에 따라 수 분~수십 분 빌드된다.
> 그 사이 해당 쿼리는 `FAILED_PRECONDITION` 으로 실패하고, 화면에는 "not-found" 나 빈 목록으로 보인다.
> 그래서 인덱스가 필요한 쿼리를 되살리는 롤백은 **Rules·Functions 보다 먼저** 시작해 두는 편이 낫다.
> 진행 상황은 Firebase Console → Firestore → **색인** 탭에서 본다.

---

## 5. App Check 가 원인인 전체 장애 — 코드 롤백으로 낫지 않는다

**2026-08-19 부터 Cloud Firestore 에 App Check enforce 가 켜져 있다**([ADR-0008](docs/decisions/0008-appcheck-auth-unknown-origin.md)).
App Check 토큰이 발급되지 않으면 **모든 Firestore 요청이 거부**된다 — 로그인은 되는데 화면이 전부 비거나
`permission-denied` 가 쏟아지는 모양으로 나타난다.

가장 흔한 원인은 **빌드에 `VITE_RECAPTCHA_V3_SITE_KEY` 가 없었던 것**이다. 그러면 `src/lib/firebase.ts` 가
App Check 를 비활성화한 채 **빌드는 통과시킨다** — 화면에는 아무 표시가 없다. 다만 프로덕션 빌드에서는
`[AppCheck] 프로덕션 빌드에서 App Check 가 비활성 상태입니다` 를 **Sentry 로 올리므로**, 그 이벤트가 있는지
먼저 확인하면 원인 판정이 빠르다. `deploy.yml` 의 `.env` 검증이 이 오설정을 막고 있지만,
**수동 배포(§1 방법 C)에는 그 검증이 없다.**

### 조치 순서

1. **증상 확인** — Firebase Console → App Check → Cloud Firestore 의 "확인되지 않음" 비율이 급증했는가.
2. **enforce 를 끈다** (가장 빠른 지혈) — Console → App Check → Cloud Firestore → **적용 해제**.
   코드 배포가 아니므로 **즉시** 반영된다.
3. 그 다음에 원인을 고친다 — `.env` 의 `VITE_RECAPTCHA_V3_SITE_KEY` 확인 → 정상 빌드 재배포.
4. 복구를 확인한 뒤 enforce 를 다시 켠다.

> Authentication·Storage 는 아직 enforce 하지 않는다(ADR-0008 — 원인 미규명). 그쪽을 켜는 것은 별 건이다.

---

## 6. 접속기록(법정 의무)을 건드리는 롤백 — 주의

접속기록은 **2년 이상 보관이 법정 의무**다([ADR-0006](docs/decisions/0006-personal-data-audit-logging.md),
개인정보보호 고시 제8조 1항 — 이 앱은 민감정보를 처리해 이용자 수와 무관하게 2년 트랙이다).

- 파기는 **Firestore TTL 정책**(`expireAt` 필드)이 담당한다. 스케줄러 코드가 아니다 →
  **코드 롤백으로 TTL 이 바뀌지 않는다.** 반대로 Console 에서 TTL 정책이 꺼지면 코드는 정상인데 파기가 멈춘다
  (실사례: TTL 이 한 달간 꺼져 있었다 — 색인만 보고 정상이라 판단하지 말 것).
- `firestore.rules` 를 되돌릴 때 접속기록 컬렉션의 **`expireAt` 쓰기 제한**이 함께 풀리지 않는지 확인한다 —
  열어 두면 자기 흔적의 파기 시점을 스스로 바꿀 수 있다.
- 월간 아카이브는 `audit-archive/accessLogs` 로 나간다(운영 백업 `backups/firestore` 와 분리).
  `backups/` 는 **90일 삭제** 수명주기다([ADR-0014](docs/decisions/0014-backup-retention-90-days.md)) —
  90일보다 오래된 상태로 되돌리려면 백업이 아니라 아카이브를 봐야 한다.

---

## 7. 배포 전 체크리스트

배포 전에 아래 항목을 확인하여 롤백 필요성을 최소화한다:

- [ ] `npm run build` 성공
- [ ] `npx vitest run` 전체 테스트 통과
- [ ] `cd functions && npm run build && npm test` Functions 빌드+테스트 통과
- [ ] `npx tsc --noEmit` 타입 체크 통과
- [ ] Firestore Rules 변경 시 → `firebase deploy --only firestore:rules` 먼저 단독 배포
- [ ] **함수를 지우거나 이름을 바꿨는가?** → 배포가 `--force` 로 즉시 삭제한다(§2-3). 의도한 것인지 확인
- [ ] **인덱스를 지웠는가?** → 그 인덱스를 쓰는 쿼리가 같은 커밋에서 함께 사라지는지 확인(§4)
- [ ] **`.env` 에 `VITE_RECAPTCHA_V3_SITE_KEY` 가 있는가?** (수동 배포 시 — §5)

> **💡 Tip**: 표준 배포는 master 푸시 → GitHub Actions **CI → Deploy 2단 체인**이다.
> `.github/**` 만 바뀐 커밋과 `**.md` 만 바뀐 커밋은 `deploy.yml` 의 diff 게이트에 걸려 **배포가 일어나지 않는다.**
> `/deploy` 워크플로우 참고.

---

## 8. 장애 대응 커뮤니케이션

| 단계 | 행동 |
|------|------|
| **감지** | Sentry 알림 또는 사용자 피드백으로 장애 확인 |
| **분류** | **전체 장애인가?** → App Check(§5) 를 먼저 배제. 일부 기능인가? → 해당 계층만 |
| **판단** | Cloud Functions 로그 확인 (`/logs` 워크플로우) |
| **롤백** | §0 순서에 따라 영향 범위에 맞게 롤백 — 급하면 Console 이 CI 보다 빠르다 |
| **확인** | 서비스 정상 동작 확인 (주요 기능 수동 테스트) + `firebase functions:list` 로 함수 존재 확인 |
| **원인 분석** | 장애 원인 파악 후 수정 → 재배포 |
