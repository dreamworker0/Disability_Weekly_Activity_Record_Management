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

# 락파일이 **포맷만** 바뀌었으면 되돌린다.
#
# npm 은 락파일을 자기 포맷으로 다시 쓴다. 커밋본이 다른 도구/버전 포맷이면 설치만 해도
# "8천 줄 추가·8천 줄 삭제, 의존성 변화 0" 짜리 diff 가 남아, 세션마다 커밋 여부를 판단하게
# 만들고 실수로 섞여 들어갈 위험도 생긴다(실제로 functions 락파일이 4칸 들여쓰기였다).
#
# 공백 외 차이가 있으면(= 진짜 의존성 변경) 손대지 않는다 — 그건 개발자가 의도한 변경이다.
for lock in package-lock.json functions/package-lock.json; do
  if ! git diff --quiet -- "$lock" && git diff --ignore-all-space --quiet -- "$lock"; then
    git checkout -- "$lock"
    echo "[session-start] $lock — 포맷만 바뀌어 되돌림"
  fi
done

# Firebase config 가 하나도 없으면 더미 .env.local 을 만든다.
#
# 왜 필요한가: firebaseAuth.ts 가 모듈 평가 시점에 getAuth() 를 동기 호출하는데,
# config 가 비면 auth/invalid-api-key 로 던져 앱이 부팅되지 못한다. 그러면
# 비로그인 화면만 보는 mock E2E(랜딩·로그인·신청·약관·FAQ)까지 전부 실패한다.
#
# 왜 더미로 충분한가: mock E2E 가 다루는 화면은 Firebase 와 실제로 통신하지 않는다.
# SDK 가 초기화만 되면 되므로 형식만 맞는 값이면 된다.
#
# 왜 실제 값을 넣지 않는가: 클라우드 세션에 프로덕션 config 를 두면 세션이
# 실서비스 Firestore 를 가리키게 된다. 실데이터가 필요한 작업은 더미가 아니라
# 에뮬레이터(`npm run test:e2e:emulator`)로 한다.
#
# 실제 값이 주입돼 있으면(VITE_FIREBASE_API_KEY 존재) 아무 것도 하지 않는다.
# .env.local 은 .gitignore 의 `*.local` 에 걸려 커밋되지 않는다.
if [ -z "${VITE_FIREBASE_API_KEY:-}" ] && [ ! -f .env.local ] && [ ! -f .env ]; then
  echo "[session-start] Firebase 환경변수 미주입 — mock E2E 용 더미 .env.local 생성"
  cat > .env.local <<'DUMMY_ENV'
# 세션 훅이 생성한 더미 값 — 실제 Firebase 프로젝트가 아니다.
# mock E2E/로컬 dev 에서 앱이 부팅되게 하는 용도로만 쓴다.
# 실데이터가 필요하면 에뮬레이터(npm run test:e2e:emulator)를 쓸 것.
VITE_FIREBASE_API_KEY=AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUM
VITE_FIREBASE_AUTH_DOMAIN=demo-local.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=demo-local
VITE_FIREBASE_STORAGE_BUCKET=demo-local.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=1234567890
VITE_FIREBASE_APP_ID=1:1234567890:web:abcdef1234567890
DUMMY_ENV
fi

echo "[session-start] 완료 (Node $(node -v))"
