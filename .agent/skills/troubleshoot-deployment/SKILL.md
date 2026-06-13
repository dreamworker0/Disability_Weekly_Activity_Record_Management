---
name: troubleshoot-deployment
description: Firebase 배포(Hosting, Functions, Rules) 실패 시 진단 및 해결 플로우차트
---

# 🔧 배포 트러블슈팅 가이드

Firebase 배포(Hosting, Functions, Firestore Rules)가 실패했을 때의 진단 플로우차트.

---

## 1. Hosting 배포 실패

```
빌드 실패?
├── 예 → npm run build 에러 확인
│   ├── TypeScript 에러 → npm run type-check로 에러 위치 특정 → 수정
│   ├── import 에러 → 파일 경로/이름 확인, 삭제된 파일 참조 확인
│   ├── Vite 플러그인 에러 → vite.config.js 확인
│   └── Out of Memory → NODE_OPTIONS=--max-old-space-size=4096
│
└── 아니오 → firebase deploy --only hosting 에러 확인
    ├── "not authorized" → firebase login --reauth
    ├── "quota exceeded" → Firebase 콘솔에서 할당량 확인
    └── "file not found" → dist/ 디렉토리 존재 여부 확인
```

## 2. Functions 배포 실패

```
빌드 실패? (cd functions && npm run build)
├── 예 → TypeScript 컴파일 에러
│   ├── 타입 에러 → functions/src/ 내 타입 수정
│   ├── import 에러 → ESM import 경로에 .js 확장자 확인
│   └── 의존성 에러 → cd functions && npm install
│
└── 아니오 → firebase deploy --only functions 에러 확인
    ├── "Failed to load function definition"
    │   └── index.ts에서 export 확인 (모든 함수 등록되어 있는가?)
    ├── "Detailed stack trace: Error: memory..."
    │   └── 메모리/타임아웃 설정 확인 (globalOptions 또는 개별 함수)
    ├── "Could not resolve source"
    │   └── functions/package.json의 main 필드 확인 → "main": "lib/index.js"
    ├── "Quota exceeded"
    │   └── Cloud Functions 할당량 확인, 불필요한 함수 정리
    └── "Precondition check failed"
        └── Node.js 버전 확인: fnm use 22 && node --version
```

## 3. Firestore Rules 배포 실패

```
firebase deploy --only firestore:rules 실패?
├── "Line X: ..." → 해당 줄 문법 에러 수정
│   ├── 세미콜론 누락
│   ├── 함수명 오타
│   └── match 경로 오류 (와일드카드 중첩 확인)
│
├── "rules file ... not found"
│   └── firebase.json의 firestore.rules 경로 확인
│
└── 인덱스 배포 실패
    └── firestore.indexes.json 문법 확인
        ├── 필드명 오타
        └── 중복 인덱스 제거
```

## 4. CI/CD (GitHub Actions) 실패

```
GitHub Actions 워크플로 실패?
├── "secret not found" → GitHub Secrets 설정 확인
│   └── FIREBASE_SERVICE_ACCOUNT, ENV_FILE 등
│
├── "npm ci failed" → package-lock.json 불일치
│   └── 로컬에서 npm install 후 lock 파일 커밋
│
├── "Node version mismatch" → .node-version 또는 워크플로 파일 확인
│
└── "firebase deploy failed in CI"
    ├── SA(서비스 계정) 권한 확인
    └── .env 시크릿 값이 올바른지 확인
```

## 5. 공통 진단 명령어

```bash
# Node.js 버전 확인
fnm use 22 && node --version

# Firebase CLI 인증 상태
firebase login:list

# 프로젝트 설정 확인
firebase projects:list
firebase use --add

# Functions 로그 확인 (배포 직후 에러)
firebase functions:log --limit 20

# 현재 배포된 규칙 확인
firebase firestore:rules:list
```

## 6. 에이전트 체크리스트

배포 실패 시:
- [ ] 에러 메시지를 정확히 읽고 위 플로우차트에서 해당 경로를 따라간다
- [ ] 로컬에서 빌드/린트/타입체크가 통과하는지 먼저 확인한다
- [ ] Node.js 22 환경인지 확인한다 (`fnm use 22`)
- [ ] 최근 변경된 파일이 에러의 원인인지 `git diff`로 확인한다
- [ ] 해결 후 반드시 동일 명령으로 재검증한다
