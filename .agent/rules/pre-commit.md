# 프리커밋 훅 (Pre-commit Hook)

Git 커밋 전에 자동으로 실행되는 검증 게이트. `Husky` + `lint-staged`로 구현.

## 1. 검증 범위 (`.husky/pre-commit` 실제 내용 기준)

```
커밋 시도
   │
   ▼
1. npm run type-check        ← tsc --noEmit (전체 프론트엔드)
2. npm run check:agent-docs  ← 에이전트 문서/스킬 동기화 검사 (scripts/check-agent-docs.ts)
3. npx lint-staged           ← 스테이징된 *.{ts,tsx,js,jsx}만:
      ├── eslint --fix --max-warnings=0 --no-warn-ignored
      └── vitest related --run  (변경 파일 관련 테스트만)
```

> 빌드(`npm run build`)는 속도를 위해 훅에서 실행하지 않는다 — CI(`ci.yml`)와 배포 전 검증에서 수행.
> CI의 `paths-ignore`가 `.md` 전용 PR을 건너뛰므로, 문서 드리프트는 훅의 `check:agent-docs`가 로컬에서 잡는다.

## 2. `/git` 워크플로우와의 관계

| 검증 | 프리커밋 훅 | `/git` 워크플로우 |
|------|------------|-------------------|
| ESLint | ✅ 스테이징 파일만 | ✅ 전체 프로젝트 |
| TypeScript | ✅ 전체 type-check | ✅ (동일) |
| 관련 테스트 | ✅ `vitest related` | — |
| Build | ❌ (속도 위해 생략) | ✅ 전체 빌드 |
| Push | ❌ | ✅ |

## 3. 설치 상태

- **Husky**: `.husky/pre-commit` 파일로 관리 (`npm run prepare`로 재설치)
- **lint-staged**: `package.json`의 `lint-staged` 설정으로 관리
- **설치/재설치**: `/pre-commit` 워크플로우 참고
- `--no-verify`로 훅을 건너뛰지 않는다 (훅 실패 시 원인을 고친다)
