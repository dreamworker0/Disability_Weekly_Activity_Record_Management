#!/bin/bash
# 클라우드 세션(Claude Code on the web) 시작 시 의존성을 설치한다.
#
# 클라우드 컨테이너는 일회성이라 세션마다 node_modules 가 비어 있고, 그 상태에서는
# type-check·lint·test·build 가 전부 실패한다. 이 훅이 없으면 매 세션 첫 수 분을
# 수동 설치에 쓰게 된다.
#
# 로컬(윈도우/맥)에서는 아무 것도 하지 않는다 — 이미 설치돼 있는 node_modules 를
# 세션마다 다시 건드릴 이유가 없다.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"

# npm ci 가 아니라 npm install 을 쓴다: 훅 완료 후 컨테이너 상태가 캐시되므로,
# 이미 설치된 node_modules 를 지우고 처음부터 받는 ci 보다 재개가 빠르다.
echo "[session-start] 루트 의존성 설치…"
npm install --no-audit --no-fund

echo "[session-start] Cloud Functions 의존성 설치…"
npm install --no-audit --no-fund --prefix functions

echo "[session-start] 완료 (Node $(node -v))"
