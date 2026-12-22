---
description: 클라우드 세션(Claude Code on the web)에서 작업할 때의 환경 제약과 함정. 로컬 터미널과 다른 점만 모았다.
---

# ☁️ 클라우드 세션 작업 규칙

Claude Code on the web(원격 컨테이너) 세션에서만 해당하는 제약이다. 로컬 터미널 작업에는 적용되지 않는다.
`$CLAUDE_CODE_REMOTE=true` 로 환경을 판별할 수 있다.

아래 내용은 모두 이 저장소에서 **실측으로 확인**한 것이다(2026-08, Node 22.22.2 / 4 vCPU).

## 1. 컨테이너는 일회성

- 세션이 끝나거나 유휴 상태로 회수되면 **커밋·푸시하지 않은 작업은 사라진다.** 로컬처럼 "나중에 이어서"가 없다.
- `node_modules` 도 세션마다 비어 있다 → `.claude/hooks/session-start.sh`(SessionStart 훅)가 루트 + `functions` 의존성을 자동 설치한다.
  훅은 `CLAUDE_CODE_REMOTE=true` 일 때만 돌고 로컬에서는 no-op다. 훅이 실패했으면 `npm ci` + `npm ci --prefix functions` 를 직접 돌린다.

## 2. 빌드가 만드는 추적 파일을 커밋하지 말 것 (D21)

`npm run build`(정확히는 `prebuild`)는 **git 이 추적하는** 파일을 환경변수 기준으로 다시 쓴다:

| 파일 | 생성 주체 | 저장소에 커밋된 상태 |
|---|---|---|
| `public/firebase-messaging-sw.js` | `scripts/generate-sw-config.ts` | Firebase config 가 **빈 문자열**인 플레이스홀더 |

커밋하면 특정 환경의 config 가 박힌 채로 저장소에 남아, CI 가 `ENV_FILE` 시크릿으로 채우는 전제가 깨진다.
빌드 후에는 반드시 원복한다:

```bash
git checkout -- public/firebase-messaging-sw.js
```

`public/og-image.png` 등 브랜드 PNG 는 과거 매 빌드 재생성되어 같은 문제를 일으켰으나,
2026-08 부터 `scripts/generate-brand-assets.ts` 가 소스 SVG 해시 매니페스트
(`scripts/brand-assets.manifest.json`) 기반으로 멱등해져 **SVG 를 실제로 수정했을 때만** 다시
생성된다. 빌드 후 og-image 가 변경으로 뜬다면 SVG 를 건드렸다는 뜻이므로, 재생성된 PNG 와
매니페스트를 같은 커밋으로 올리면 된다. 단, 클라우드 세션은 로컬과 폰트가 달라 og-image 의
텍스트 렌더링이 어긋날 수 있으니 **SVG 수정·재생성은 가급적 로컬에서** 할 것.

> ⚠️ 위 "SVG 를 건드렸을 때만" 은 **2026-08-22 까지 Windows 에서 성립하지 않았다.** 매니페스트는
> SVG 의 바이트 해시를 기록하는데, `.gitattributes` 가 없어서 Windows Git 기본값
> (`core.autocrlf=true`)이 SVG 를 CRLF 로 체크아웃했다. 바이트가 달라 해시가 매번 어긋나
> **빌드마다 PNG 가 재생성**됐다(실측: 기록된 해시는 LF 기준이고 CRLF 해시와 전부 불일치).
> 그래서 Windows 에서는 SVG 를 건드리지 않아도 og-image·매니페스트가 변경으로 떴다.
>
> `* text=auto eol=lf` 를 담은 `.gitattributes` 로 막았다. **매니페스트를 절대 CRLF 환경에서
> 재생성해 커밋하지 말 것** — CRLF 해시가 기록되면 이번에는 Linux·CI 가 매번 재생성하는
> 쪽으로 뒤집힌다. 어느 쪽이든 안정되지 않으므로 정규화가 전제다.
>
> **이미 체크아웃된 작업 트리는 `.gitattributes` 추가만으로 바뀌지 않는다.** 2026-09-02 실측: 정규화 커밋
> 이후에도 로컬 src 518개 파일 전부 CRLF 가 남아 `zodConfig.test` 가 로컬에서만 실패했다(CI 는 초록).
> Windows 에서 한 번 `git rm --cached -r . && git reset --hard` 로 재체크아웃하면 LF 로 맞춰진다.
> `git ls-files --eol` 로 확인한다.

`git status` 로 확인하는 습관을 들일 것 — 커밋 직전에야 발견하면 스테이징을 되돌려야 한다.

### 락파일 포맷 churn (2026-08 해결)

`npm install` 은 락파일을 자기 포맷으로 다시 쓴다. `functions/package-lock.json` 이 4칸
들여쓰기로 커밋돼 있어서, 세션 훅이 설치만 해도 **의존성 변화 0 인 8천 줄 diff** 가 남았다.
npm 표준 포맷(2칸)으로 한 번 정규화해 원인을 없앴고, 세션 훅에도 안전장치를 뒀다 —
설치 후 락파일이 **공백만** 바뀌었으면 되돌린다(진짜 의존성 변경은 그대로 둔다).

그래도 `git status` 에 락파일이 뜬다면 그건 진짜 의존성 변경이니 내용을 확인하고 커밋할 것.

## 3. 주입된 환경변수는 핵심 6개뿐

**환경변수는 하나도 주입돼 있지 않다고 전제하라.** 2026-08 실측에서 `VITE_` 변수가 0개였다
(이전 판 문서는 "Firebase 핵심 6개는 주입됨"이라고 적고 있었으나 실제와 달랐다).
환경마다 다를 수 있으므로 단정하지 말고 `env | grep VITE_` 로 확인하는 것이 정확하다.

| 코드가 읽는 변수 | 없을 때 |
|---|---|
| `VITE_FIREBASE_API_KEY` · `AUTH_DOMAIN` · `PROJECT_ID` · `STORAGE_BUCKET` · `MESSAGING_SENDER_ID` · `APP_ID` | **앱이 부팅되지 않는다** — 아래 참고 |
| `VITE_FIREBASE_MEASUREMENT_ID`(Analytics) · `VITE_FIREBASE_VAPID_KEY`(FCM 푸시) · `VITE_RECAPTCHA_V3_SITE_KEY`(App Check) · `VITE_SENTRY_DSN` · `VITE_TOSS_CLIENT_KEY`(결제) | 해당 기능만 초기화되지 않는다 (앱은 정상 동작) |

- **Firebase 핵심 6개가 비면 화면이 아예 안 뜬다.** `firebaseAuth.ts` 가 모듈 평가 시점에
  `getAuth()` 를 동기 호출하는데 config 가 비면 `auth/invalid-api-key` 로 던진다.
  `main.tsx` 는 config 를 먼저 확인해 이 경우 **"서비스를 시작할 수 없습니다" 안내 화면**을
  띄우므로(흰 화면이 아니다), 그 화면이 보이면 코드 버그가 아니라 환경 설정 문제다.
- **세션 훅이 자동으로 처리한다**: `.claude/hooks/session-start.sh` 가 `VITE_FIREBASE_API_KEY` 도
  `.env`/`.env.local` 도 없을 때 **더미 `.env.local`** 을 만든다. mock E2E 가 다루는 비로그인
  화면은 Firebase 와 통신하지 않으므로 형식만 맞으면 충분하다. 실제 값이 있으면 건드리지 않는다.
- **더미를 실제 값으로 바꾸지 말 것.** 클라우드 세션이 프로덕션 Firestore 를 가리키게 되어
  실서비스 데이터를 건드릴 위험이 생긴다. 실데이터 플로우는 에뮬레이터로 검증한다
  (`npm run test:e2e:emulator`). 굳이 실 프로젝트가 필요하면 프로덕션이 아닌 별도 dev 프로젝트를 쓴다.
- FCM 푸시·App Check·Sentry·결제 UI를 **클라우드 세션에서 실제로 동작시켜야 하면** 환경 설정에 해당 변수를 추가해야 한다. 없는 상태의 실패를 코드 버그로 오진하지 말 것.
- Vite 는 `VITE_` 접두사가 붙은 OS 환경변수도 그대로 읽으므로, 환경 설정에 값을 넣었다면 `.env.local` 은 필요 없다.
- **배포 산출물은 영향받지 않는다**: `ci.yml`·`deploy.yml` 은 `ENV_FILE` 시크릿으로 `.env` 를 만들어 빌드한다.

## 4. 앱 화면을 사용자 브라우저로 직접 볼 수 없다

`npm run dev`(localhost:5173)는 컨테이너 안에서만 열린다. 사용자에게 화면을 보여주는 방법은
**Playwright 스크린샷**이다 — 세션 안에서 캡처해 전달한다. 로그인·실데이터가 필요한 화면은 에뮬레이터 E2E 로 띄운다 → [run-app 스킬](../../.claude/skills/run-app/SKILL.md)

> PR 프리뷰 채널(`preview.yml`)은 **2026-10-03 제거했다.** PR 브랜치 코드를 빌드한 같은 잡이
> 운영 배포 키(`FIREBASE_SERVICE_ACCOUNT`)를 받고 있었고, Hosting 관리 권한은 프리뷰 채널뿐
> 아니라 라이브 사이트에도 배포할 수 있다(채널 전용 역할이 없다). 운영 배포가 키 없는 WIF 로
> 옮겨 가면서 마지막 키 사용처였다. 되살리지 말 것 — 필요하면 별도 프로젝트·별도 SA 로 설계한다.

## 5. Playwright 브라우저는 프리설치본을 쓴다

- 이미지에 Chromium 이 프리설치돼 있고(`/opt/pw-browsers/chromium`), `playwright.config.js` / `playwright.emulator.config.ts` 가 그 경로가 있을 때만 `executablePath` 로 지정한다.
- **`npx playwright install` 을 실행하지 말 것.** 프리설치 빌드 번호가 `@playwright/test` 의 기대값과 달라 기본 탐색이 실패하는데, 해결책은 재다운로드가 아니라 위 경로 지정이다.

## 6. 4 vCPU — 병렬 테스트가 로컬보다 잘 흔들린다

- **빌드와 테스트를 동시에 돌리지 말 것.** 실측: 동시 실행 시 단위 테스트 771건 중 1건이 실패했고, 단독 재실행에서는 전부 통과했다.
- 재시도 설정이 다르다: mock E2E 는 비CI 에서 `retries: 1`, **에뮬레이터 E2E 는 `retries: 0`** — 1회 flake 로 바로 빨간불이 된다.
  실패를 회귀로 판정하기 전에 해당 스펙만 단독 재실행한다:

```bash
npx firebase emulators:exec --only auth,firestore --project demo-e2e-disability \
  "npx playwright test --config playwright.emulator.config.ts --retries=2 --grep <테스트명>"
```

- 위 명령은 자동 허용 대상이 아니라 실행 전에 승인을 묻는다(`emulators:exec` 은 임의 명령을 실행하므로
  `.claude/settings.json` 에서 뺐다). 승인할 사람이 없는 자율 세션에서는 자동 허용된
  `npm run test:e2e:emulator` 로 전체를 한 번 더 돌려 같은 스펙이 또 실패하는지 본다.
- `npm run test:e2e:emulator -- --retries=2` 는 통하지 않는다 — `--` 뒤 인자가 Playwright 가 아니라 `firebase` 로 전달된다.
- CI(ubuntu-latest)는 `retries: 2` 라서 같은 flake 가 초록으로 지나간다. **로컬 빨강 ≠ CI 빨강**임을 감안할 것.

## 7. `gh` CLI 가 없다

Actions 감시·실패 진단은 GitHub MCP 도구로 한다 → [deploy-guard §2.1](deploy-guard.md)

## 8. D19(승인 대기)는 자율 세션에서 적용 범위가 좁아진다

[agents.md D19](../agents.md)는 "사용자에게 질문한 뒤 승인 없이 임의 단계 진행 금지"다. 그런데
클라우드 세션은 사용자가 실시간으로 답할 수 없는 채로 도는 경우가 많아(자율 실행), D19 를 문자
그대로 적용하면 세션이 답 없는 질문에 걸려 멈춘다. **자율 세션에서는 D19 를 아래에만 적용한다:**

- **파괴적이거나 되돌리기 어려운 작업** — 실데이터 조작, 프로덕션 배포, 대량 삭제, force-push 등
- **요청 범위를 벗어나는 스코프 변경**
- **기존 테스트 assertion 변경** ([agents.md §2.4](../agents.md))

원 요청에서 자연히 따라오는 **가역적 단계는 질문 없이 진행**하되, 완료 보고에 판단 근거를
1줄 남긴다(agents.md §5.5). 사용자가 지켜보며 바로 답할 수 있는 대화형 세션에서는 D19 를
원래대로 적용한다.
