---
name: deploy-gh-actions
description: GitHub Actions 배포 파이프라인 상태 확인·감시·실패 진단 (로컬은 gh CLI, 클라우드 세션은 GitHub MCP)
---

# GitHub Actions 배포 감시·진단

CI/CD는 **이미 구축되어 있다** (`.github/workflows/`): `ci.yml`(PR 검증), `deploy.yml`(master push 시
Hosting+Functions+Rules 전체 배포, WIF 인증), `lighthouse.yml`. (`preview.yml` 은 2026-10-03 제거)
이 워크플로우는 푸시/머지 후 배포가 실제로 성공했는지 **에이전트가 직접 확인·진단**하는 절차다.

> **클라우드 세션(Claude Code on the web)에는 `gh` CLI 가 없다.** 아래 명령 대신 GitHub MCP
> 도구를 쓴다 — 대응표와 함정은 [deploy-guard §2.1](../rules/deploy-guard.md) 참고.
> 또한 `deploy.yml` 은 CI 성공을 받아 도는 `workflow_run` 트리거라 **감시할 실행이 CI → Deploy 둘**이다.

## 1. 최근 실행 상태 확인

// turbo
```bash
gh run list --limit 5
```

## 2. 진행 중인 배포 실시간 감시

```bash
gh run watch <run-id>
```

## 3. 실패 시 원인 진단

// turbo
```bash
gh run view <run-id> --log-failed
```

- 원인을 분석해 수정 → 커밋 → 푸시 → 다시 1번부터. 사용자에게 에러 로그 복사를 요청하지 않는다.

## 주의사항

- `deploy.yml`은 `paths-ignore: ['.github/**', '**.md']` — **문서 전용 커밋은 배포를 유발하지 않는다.**
- dependabot 의존성 bump도 master 머지 시 배포를 유발한다 (GH Actions 자체 bump는 제외).
- 시크릿(`ENV_FILE` 등) 구성이 깨지면 빌드는 성공해도 런타임 장애가 난다 —
  시크릿 변경은 `docs/decisions/0001-deploy-env-and-secret-hardening.md` 참고.
