---
description: 푸시·머지 후 GitHub Actions 배포를 감시하고 실패를 스스로 진단한다
---

머지 후 배포가 실제로 성공했는지 확인한다. 절차의 정본은
`.agent/workflows/deploy-gh-actions.md` 이고, 함정과 명령 대응표는
`.agent/rules/deploy-guard.md` §2.1 이다 — **두 문서를 읽고 그대로 따른다.**

기억할 것 세 가지:

- **감시할 실행이 둘이다.** `deploy.yml` 은 CI 성공을 받아 도는 `workflow_run` 트리거라
  CI → Deploy 순서로 두 런이 생긴다. CI 만 보고 "배포 완료" 라고 보고하지 않는다.
- **실패는 스스로 진단한다.** 사용자에게 에러를 복사해 달라고 요청하지 않는다.
  로컬은 `gh run view --log-failed`, 클라우드 세션은 GitHub MCP 의 `get_job_logs`
  (`failed_only`)를 쓴다.
- **연속 머지는 배포를 조용히 건너뛴다.** master CI 는 `cancel-in-progress` 라, 앞 CI 가
  끝나기 전에 다음을 머지하면 앞 CI 가 취소되고 그 배포는 트리거되지 않는다.
  **머지는 한 번에 하나**, 앞 CI 가 성공한 뒤 다음을 머지한다.
  `Deploy: skipped` 는 정상(문서 전용)일 수도, 비정상(CI 취소)일 수도 있으니 그 커밋의
  CI 결론을 함께 본다 → `.agent/rules/deploy-guard.md` §2.

$ARGUMENTS
