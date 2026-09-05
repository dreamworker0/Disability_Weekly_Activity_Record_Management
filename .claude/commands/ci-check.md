---
description: 푸시 전 통합 품질 점검 — audit · lint · type-check · test · build
---

이 저장소의 통합 품질 점검을 수행한다. 절차의 정본은 `.agent/workflows/ci-check.md` 다 —
**그 파일을 읽고 거기 적힌 순서대로 실행한다.** 여기에 명령을 복사해 두지 않는다(두 벌이
되면 한쪽이 낡는다 — 이 저장소가 반복해서 겪은 실패 모드다).

실패하면 `.agent/agents.md` §2.4 의 자동 수정 흐름을 따른다: 원인을 분석해 고치고 재실행,
2회 재시도 후에도 실패하면 사용자에게 보고하고 멈춘다.

$ARGUMENTS
