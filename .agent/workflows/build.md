---
description: 프로덕션 빌드 검증 (배포 없이 빌드만 실행)
---

// turbo-all

> ⚠️ **Node 24 LTS를 사용한다** — CI·배포 빌드와 같은 버전(Functions **런타임**은 1세대 `onUserDelete` 제약으로 `nodejs22`). (예전 "Node 24 Rollup 스택 오버플로우" 경고는 2026-12 Node 24.22 실측 빌드 통과로 해소)

1. Activate fnm + Switch to Node 24 LTS:
```
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression; fnm use 24
```
Working directory: `.`

2. Verify Node version (반드시 v24.x 확인):
```
node --version
```
Working directory: `.`

3. Build for production:
```
npm run build
```
Working directory: `.`
