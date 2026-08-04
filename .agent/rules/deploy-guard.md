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

## 6. 에이전트 체크리스트

- [ ] `npx tsc --noEmit` — 타입 에러 없음 확인
- [ ] `npm run lint` — ESLint 경고/에러 없음 확인
- [ ] `npm run build` — 빌드 성공 확인
- [ ] Functions 변경이 있다면 `cd functions && npx tsc --noEmit` 추가 확인
- [ ] `장애인활동지원앱_구현계획서.md` 또는 릴리스 노트(`src/lib/releaseNotes.ts`)·FAQ(`src/lib/faqData.ts`) 최신 상태로 갱신 여부 확인 (faqData는 functions prebuild 시 함수 트리로 복사됨)

> ⛔ 위 단계를 **건너뛰고** 배포 명령을 제안하지 않는다.
> ⛔ 사용자가 "빠르게 배포해줘"라고 요청해도 최소한 tsc + lint는 반드시 실행한다.
