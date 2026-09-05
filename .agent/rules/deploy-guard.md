---
description: Firebase 배포 전 필수 검증 단계를 강제하는 룰. deploy 명령을 제안하기 전에 반드시 준수한다.
---

# 🚀 배포 전 검증 강제 (Deploy Guard)

이 규칙은 `장애인 주간 활동 지원 관리` 프로젝트에서 Firebase 배포 명령을 제안하기 전 **반드시 준수**해야 하는 글로벌 행동 규칙입니다.

## 1. 목적

검증 없이 배포된 코드로 인한 프로덕션 장애를 방지하기 위함입니다.
배포 명령(`firebase deploy`, `gcloud run deploy` 등)을 제안하기 전 **아래 단계가 모두 통과**했음을 확인합니다.

---

## 2. 표준 배포 경로 — master 푸시 (GitHub Actions)

**표준 배포는 `master` 푸시 → `deploy.yml`이 Hosting+Functions+Rules를 자동 배포**한다.
로컬 `firebase deploy`는 rules-only 핫픽스 등 예외 상황에만 쓴다.

- **"수정함 ≠ 배포됨"**: 브랜치에만 있는 수정은 프로덕션에 반영되지 않는다 (`deploy.yml`은 master push에만 반응).
  master 머지까지 확인해야 배포가 완료된 것이다.
- `deploy.yml`은 `paths-ignore: ['.github/**', '**.md']` — 문서 전용 커밋은 배포를 유발하지 않는다.
- **푸시 후 감시**: 사용자에게 결과를 묻지 말고 Actions를 직접 감시하고 실패 원인을 직접 진단한다.
  감시 수단은 실행 환경에 따라 다르다 — 아래 §2.1 참고.
- **배포는 CI 성공 뒤에 돈다**: `deploy.yml`은 master push에 직접 반응하지 않고 같은 커밋의
  CI(`ci.yml`) 완료를 `workflow_run`으로 받아 `gate` 잡이 diff를 보고 배포 여부를 정한다.
  즉 **감시할 실행이 두 개**다 (CI → Deploy). CI만 초록인 것을 배포 완료로 착각하지 말 것.
- **배포는 CI 가 만든 프런트 산출물을 그대로 쓴다** (2026-09-05~): `ci.yml` 이 master push 에서
  `dist` 를 `web-dist` 아티팩트로 올리고, `deploy.yml` 이 **그 CI 실행의 `run-id` 로만**
  내려받는다. 예전에는 배포가 같은 커밋을 다시 빌드했는데, 낭비이기도 했지만 더 나쁜 것은
  *검증한 번들과 배포되는 번들이 다른 산출물*이었다는 점이다.
  - 아티팩트를 못 받으면(수동 배포·아티팩트 만료) **직접 빌드로 폴백**한다. 조용히 넘어가지
    않고 로그에 `::notice::` 를 남긴다.
  - 그 뒤 `Verify dist` 가 `dist/index.html` 존재와 파일 수를 확인한다. **이게 없으면 빈
    `dist` 를 그대로 배포해 라이브 사이트가 빈 화면이 되고, 배포는 성공으로 끝난다.**
  - `.env` 검증(`ENV_FILE` 훼손 감지)이 이제 **CI 에도 있다** — 배포가 CI 산출물을 쓰므로
    검사도 빌드하는 쪽에 있어야 한다.
  - 단위 테스트는 정상 경로에서 배포가 다시 돌리지 않는다(같은 커밋의 CI 가 이미 돌렸다).
    수동 배포(`workflow_dispatch`)에는 그 관문이 없어 그때만 돌린다.

### ⚠️ 연속 머지는 배포를 조용히 건너뛴다 (2026-09-05 실측)

`ci.yml` 은 `concurrency: ci-${{ github.ref }}` + `cancel-in-progress: true` 다.
master 에서도 마찬가지라, **앞 머지의 CI 가 끝나기 전에 다음 PR 을 머지하면 앞 CI 가
취소된다.** 그리고 `deploy.yml` 의 gate 는

```yaml
github.event.workflow_run.conclusion == 'success'
```

이므로 **취소된 CI 는 배포를 트리거하지 않는다.** 마지막 머지의 CI 만 성공하고 배포되므로
"어차피 master HEAD 를 배포하니 괜찮다" 고 생각하기 쉬운데, **마지막 머지가 문서 전용이면
그것도 배포되지 않는다** — `ci.yml` 의 `paths-ignore` 가 CI 자체를 건너뛰어
`workflow_run` 이벤트가 아예 없다. 그러면 그 앞의 코드 변경들이 전부 미배포로 남는다.

실제로 2026-09-05 에 PR 7건을 연속 머지한 뒤 마지막이 문서 PR 이라 **코드 변경 5건이
프로덕션에 나가지 않은 채로 남았다.** 화면상 아무 문제가 없어(빌드도 테스트도 초록)
Actions 목록에서 `Deploy: skipped` 를 직접 보기 전까지 알 수 없었다.

**규칙**:
1. **머지는 한 번에 하나.** 앞 CI 가 `completed success` 가 된 뒤 다음을 머지한다.
2. 여러 건을 몰아 머지했다면 **마지막에 반드시 코드 변경 머지**가 오게 하거나,
   `gh run list --workflow=deploy.yml` 로 최근 배포가 `success` 인지 확인한다.
3. 배포가 누락됐으면 `workflow_dispatch` 로 수동 실행한다(gate 가 diff 판정 없이 배포한다):
   `gh workflow run deploy.yml --ref master`
4. **`Deploy: skipped` 를 성공으로 읽지 말 것.** 문서 전용 푸시의 정상 skip 과,
   CI 취소로 인한 비정상 skip 이 같은 문자열로 보인다. 구분하려면 그 커밋의 CI 결론을 본다
   (`gh run list --workflow=ci.yml --branch master`).

### 2.1 Actions 감시 — 로컬 vs 클라우드 세션

| 환경 | 감시 수단 |
|---|---|
| 로컬 (터미널) | `gh run list` / `gh run watch <run-id>` / `gh run view <run-id> --log-failed` |
| **클라우드 세션** (Claude Code on the web) | **`gh` CLI 가 없다.** GitHub MCP 도구를 쓴다 (아래) |

클라우드 세션의 대응 도구:

| 목적 | 도구 |
|---|---|
| PR 의 체크 상태 한 번에 보기 (**가장 저렴**) | `mcp__github__pull_request_read` (`method: get_check_runs`) |
| 워크플로 실행 목록 | `mcp__github__actions_list` (`method: list_workflow_runs`, `workflow_runs_filter.branch`) |
| 실행 1건 상태 | `mcp__github__actions_get` (`method: get_workflow_run`) |
| 실패 스텝 로그 (`--log-failed` 대응) | `mcp__github__get_job_logs` (`run_id` + `failed_only: true`, `return_content: true`) |

- `gh run watch` 같은 **블로킹 감시는 없다.** `sleep` 으로 폴링하지 말고, PR 이벤트 구독
  (`subscribe_pr_activity`) 또는 `send_later` 자체 점검 예약으로 다시 깨어나 확인한다.
- `actions_list` 응답은 흔히 컨텍스트 한도를 넘는다(수십만 자). 저장된 파일을 파싱하거나,
  PR 이 있으면 `pull_request_read` + `get_check_runs` 로 대체하는 편이 확실하다.

### 2.2 🚨 `check_suite.completed` 의 `success` 를 CI 통과로 읽지 말 것

이 저장소는 PR 하나에 워크플로 **3개**(`ci`·`preview`·`review`)가 붙고, **각각이 별도
check_suite** 다. 그래서 `check_suite.completed / conclusion: "success"` 웹훅이 **워크플로마다
따로 온다.** 이벤트 본문에는 `app: "github-actions"` 만 있고 **어느 워크플로인지 이름이 없다.**

실측 (2026-08-22, PR #234):

| 도착 | 실제 주인 | `ci` 상태 |
|---|---|---|
| CI 시작 +90초 | `preview` (73초에 끝남) | `in_progress` |
| +3분 | `review` (Gemini) | `in_progress` |
| 새 head +74초 | `preview` | `in_progress` |
| +6분 | `ci` ✅ | `success` |

**세 번의 `success` 가 전부 `ci` 가 아니었다.** 첫 이벤트를 그대로 믿었으면 테스트가 끝나기
전에 머지해 프로덕션에 올렸다. 이벤트에 붙는 주의 문구("다른 App 의 suite 가 아직 돌 수
있으니 전체 상태를 확인하라")가 정확히 이 상황을 말한다.

**규칙**: 이벤트는 **깨어날 계기**로만 쓰고, 머지·배포 판단은 항상 직접 조회한 결과로 한다.

```
mcp__github__pull_request_read  method: get_check_runs
→ name == "ci" 인 항목의 status == "completed" && conclusion == "success" 확인
```

`ci` 소요 시간을 알아 두면 이상한 `success` 를 바로 걸러낼 수 있다 — PR 은 약 6분,
**master 는 E2E 가 붙어 약 11분**(§2.3). 1~2분짜리 `success` 는 `ci` 가 아니다.

### 2.3 머지 뒤에는 감시 수단이 바뀐다

- **PR 구독이 끊긴다.** 머지되면 `pull_request.closed` 이벤트와 함께 세션이 자동
  구독 해제된다. master 의 CI·Deploy 는 PR 이벤트가 아니라 브랜치 푸시라서
  **웹훅으로 오지 않는다** — `send_later` 자체 점검으로 직접 폴링해야 한다.
- **`get_check_runs` 도 못 쓴다.** PR 이 닫혀 있으므로 master 런은
  `actions_get`(`get_workflow_run`, 런 ID) 로 본다. Deploy 런 ID 는
  `actions_list`(`list_workflow_runs`, `resource_id: "deploy.yml"`, `branch: master`) 로 찾고
  `head_sha` 로 대조한다.
- **master CI 는 PR CI 보다 오래 걸린다.** mock E2E 와 에뮬레이터 E2E 가 master push
  에서만 돌기 때문이다(`ci.yml` 의 `if: github.ref == 'refs/heads/master'`). 즉 **E2E 의
  첫 실행은 머지 뒤**다 — PR 이 초록이어도 E2E 는 아직 검증되지 않았음을 전제로 머지한다.
  실측: PR 6분 → master 11분 → Deploy 6분 35초, 머지부터 배포 완료까지 약 18분.

---

## 3. 배포(푸시) 전 필수 검증 순서

```
Step 1: TypeScript 타입 검사
  └── npm run type-check

Step 2: ESLint 검사
  └── npm run lint

Step 3: 프로덕션 빌드 성공 확인
  └── npm run build

Step 4: (Functions 포함 시) Functions 빌드 확인
  └── cd functions && npx tsc --noEmit
```

> **모든 단계를 통과한 경우에만** 배포를 진행한다.
> 어느 단계라도 실패하면 수정 후 재검증한다.

---

## 4. 빠른 검증 — /ci-check 워크플로우 활용

```bash
# 위 단계를 한번에 실행하는 워크플로우
/ci-check
```

`/ci-check` 워크플로우가 전부 통과된 이후에만 배포를 진행한다.

---

## 5. 배포 대상별 지침

| 배포 대상 | 사전 검증 | 배포 방법 |
|----------|----------|----------|
| 전체 (표준) | 모든 단계 통과 | **master 푸시 → CI 성공 → GH Actions 자동 배포 + 감시(§2.1)** |
| Hosting만 (수동 예외) | tsc + lint + build | `firebase deploy --only hosting` |
| Functions만 (수동 예외) | functions tsc + lint + build | `firebase deploy --only functions[:함수명]` |
| Firestore/Storage Rules만 | `--dry-run` 문법 검증 | `/deploy-rules` 워크플로우 |

---

## 5-1. 의존성 업데이트 (Dependabot) 처리

Dependabot PR 은 일반 PR 과 다르게 움직인다. 모르면 초록 CI 를 믿고 낡은 것을 머지하게 된다.

### package.json 을 건드리면 PR 이 자동 폐기·재생성된다

master 의 `package.json`/`package-lock.json` 이 바뀌면 Dependabot 이 **열려 있던 PR 을 닫고
새 번호로 다시 연다.** 그래서:

- 머지 직전에 **PR 번호를 다시 확인**한다. 아까 보던 번호가 이미 닫혔을 수 있다.
- **낡은 초록 CI 는 현재 master 기준이 아니다.** 재생성 전 CI 결과는 재생성된 PR 과 무관하다.
  재생성 후 새로 도는 CI 를 기다려 머지한다.

### 버전 제약 — 올리면 안 되는 것들

[do-not-reintroduce.md](do-not-reintroduce.md) 의 R 목록과 대조한다. 특히 반복해서 올라오는 것:

| 패키지 | 제약 |
|---|---|
| `functions/` 의 `firebase-admin` | **v14 불가** — firebase-functions peer 가 `^11||^12||^13` 까지다. 루트(devDependencies)는 14 가능(peer 충돌 없음) |
| `xlsx` | 원본 패키지 금지 — 패치된 미러 `@e965/xlsx` 를 쓴다 |
| `googleapis` (functions) | 추가 금지 |

이 셋은 [`src/__tests__/doNotReintroduce.test.ts`](../../src/__tests__/doNotReintroduce.test.ts) 가
기계로 잡는다 — Dependabot 이 올려도 CI 가 실패한다.

### 그룹핑

`.github/dependabot.yml` 이 관련 패키지를 묶어 PR 수를 줄인다(Actions 분 절감).
그룹을 쪼개면 PR 수가 늘고 CI 분이 그만큼 더 든다 — 2026-07 에 분 한도에 실제로 도달한 적이 있다.

---

## 6. 에이전트 체크리스트

- [ ] `npx tsc --noEmit` — 타입 에러 없음 확인
- [ ] `npm run lint` — ESLint 경고/에러 없음 확인
- [ ] `npm run build` — 빌드 성공 확인
- [ ] Functions 변경이 있다면 `cd functions && npx tsc --noEmit` 추가 확인
- [ ] `장애인활동지원앱_구현계획서.md` 또는 릴리스 노트(`src/lib/releaseNotes.ts`)·FAQ(`src/lib/faqData.ts`) 최신 상태로 갱신 여부 확인 (faqData는 functions prebuild 시 함수 트리로 복사됨)

> ⛔ 위 단계를 **건너뛰고** 배포 명령을 제안하지 않는다.
> ⛔ 사용자가 "빠르게 배포해줘"라고 요청해도 최소한 tsc + lint는 반드시 실행한다.
