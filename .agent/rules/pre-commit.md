# Git 훅 (Husky)

Git 커밋·푸시 전에 자동으로 실행되는 검증 게이트. `Husky` + `lint-staged` + `commitlint`로 구현하며, `.husky/`에는 훅이 **3개** 있다: `pre-commit`, `commit-msg`, `pre-push`.

## 1. pre-commit — 검증 범위 (`.husky/pre-commit` 실제 내용 기준)

```
커밋 시도
   │
   ▼
1. npm run type-check        ← tsc --noEmit (전체 프론트엔드)
2. npm run check:agent-docs  ← 에이전트 문서/스킬 동기화 검사 (scripts/check-agent-docs.ts)
3. npx lint-staged           ← 스테이징된 파일만:
      *.{ts,tsx,js,jsx}
      ├── eslint --fix --max-warnings=0 --no-warn-ignored
      └── vitest related --run  (변경 파일 관련 테스트만)
      functions/src/**/*.ts
      ├── cd functions && npm run typecheck  (테스트 포함)
      └── cd functions && npx jest --findRelatedTests (emulator 제외)
```

> 빌드(`npm run build`)는 속도를 위해 훅에서 실행하지 않는다 — CI(`ci.yml`)와 배포 전 검증에서 수행.
> CI의 `paths-ignore`가 `.md` 전용 PR을 건너뛰므로, 문서 드리프트는 훅의 `check:agent-docs`가 로컬에서 잡는다.

> **functions 는 별도 항목이 필요하다.** 루트 `tsconfig.json` 이 `functions` 를 제외하므로
> 1번의 `type-check` 가 Cloud Functions 를 **건너뛴다**. `vitest related` 도 functions 파일에는
> no-op 다(그쪽은 Jest). 2026-09 이전에는 그래서 functions 의 타입 오류·깨진 테스트가
> 로컬 게이트를 그대로 통과했다.

## 2. commit-msg / pre-push (`.husky/` 실제 내용 기준)

| 훅 | 실행 내용 | 의미 |
|----|----------|------|
| `commit-msg` | `npx --no -- commitlint --edit "$1"` | 커밋 메시지를 Conventional Commits 형식으로 강제 (`commitlint.config.js` — `@commitlint/config-conventional`). `feat(scope): ...`, `fix: ...` 등 |
| `pre-push` | **master 로 가는 푸시 차단**(대상 ref 기준) → *(삭제 전용 푸시면 여기서 종료)* → `npm run check:shared-drift` → `npm run type-check` → `npm run build` → `npm run audit` → `npm run check:circular` → `npm run check:dead-code` | 커밋에서 생략한 **전체 빌드**를 푸시 전에 수행 + 커스텀 audit + 순환 의존성 검사. 실패 시 푸시 중단 |

> pre-push의 빌드가 마지막 로컬 방어선이다 — **master 푸시 = 프로덕션 배포**(`deploy.yml`)이므로 pre-push 실패를 우회하지 않는다.
>
> **master 직접 푸시 차단**: 이 저장소에는 아직 GitHub 브랜치 보호가 없다(공개 저장소라 걸 수는 있다).
> 즉 서버 쪽 그물이 없어, 실수로 master 에 푸시하면 PR 리뷰·CI 게이트를 건너뛴 코드가 그대로
> 라이브로 나간다. 의도적인 직접 푸시는 `ALLOW_MASTER_PUSH=1 git push` 로 명시한다.
> 판정은 **체크아웃된 브랜치가 아니라 푸시 대상 ref**(stdin 의 `<remote ref>`)로 한다 —
> 그래서 기능 브랜치에서의 `git push origin HEAD:master` 도 막히고, master 를 체크아웃한 채
> 머지된 브랜치를 지우는 `git push origin --delete feat/x` 는 통과한다. **삭제만 하는 푸시**는
> 올라가는 코드가 없어 뒤의 빌드 게이트를 건너뛴다. 계약은 `src/__tests__/config/prePushHook.test.ts`.
>
> `check:circular` 는 스크립트만 있고 **어떤 게이트에도 걸려 있지 않아 실질적으로 죽어 있었다**.
> 순환 import 는 빌드를 깨지 않고 런타임 초기화 순서 문제로만 드러나 진단이 비싸다.

## 3. `/git` 워크플로우와의 관계

| 검증 | 프리커밋 훅 | `/git` 워크플로우 |
|------|------------|-------------------|
| ESLint | ✅ 스테이징 파일만 | ✅ 전체 프로젝트 |
| TypeScript | ✅ 전체 type-check | ✅ (동일) |
| 관련 테스트 | ✅ `vitest related` | — |
| Build | ❌ (속도 위해 생략) | ✅ 전체 빌드 |
| Push | ❌ | ✅ |

## 4. 설치 상태

- **Husky**: `.husky/pre-commit` 파일로 관리 (`npm run prepare`로 재설치)
- **lint-staged**: `lint-staged.config.js` 로 관리 (함수형 — 스테이징 파일 목록이 길면 윈도우 cmd 명령줄 한도 때문에 전체 대상 실행으로 전환)
- **설치/재설치**: `/pre-commit` 워크플로우 참고
- `--no-verify`로 훅을 건너뛰지 않는다 (훅 실패 시 원인을 고친다)
