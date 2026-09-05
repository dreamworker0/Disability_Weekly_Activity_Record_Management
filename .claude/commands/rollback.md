---
description: 배포 장애 시 이전 버전으로 롤백 — Rules → Functions → Hosting 순서
---

배포 후 장애가 났을 때 되돌린다. **절차·명령의 정본은 루트 `ROLLBACK.md`** 이고
진입점 요약은 `.agent/workflows/rollback.md` 다 — 둘을 읽고 그대로 따른다.

순서를 지킬 것: **Rules → Functions → Hosting**. 데이터 보호가 먼저이고, 프런트를 먼저
되돌리면 아직 남아 있는 새 서버 계약을 옛 프런트가 호출한다.

롤백은 되돌리기 어려운 outward-facing 작업이다 — 실행 전에 무엇을 어느 버전으로 되돌릴지
사용자에게 확인받는다.

$ARGUMENTS
