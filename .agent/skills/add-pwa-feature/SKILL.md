---
name: "add-pwa-feature"
description: "서비스워커/프리캐시/오프라인 UX/설치·업데이트 프롬프트 등 PWA 관련 기능을 추가·수정할 때 사용하는 패턴 가이드. 과거 SW 장애(R2)·오프라인 큐 제거(R9) 지뢰를 반드시 대조한다"
---

# PWA 기능 추가 스킬

이 앱은 현장(복지관 외부·지하 등) 사용이 많아 오프라인/저속 네트워크 대응이 핵심이다. 단, **PWA 영역은 과거 실제 장애 2건(R2 프리캐시 중복, R9 자체 오프라인 큐)의 진원지**이므로, 코드를 만지기 전에 이 문서와 [do-not-reintroduce](../../rules/do-not-reintroduce.md)를 먼저 대조한다.

> ⛔ **자체 오프라인 쓰기 큐(IndexedDB/dexie.js 초안 포함) 금지 — R9.** 과거의 자체 큐(`offlineSync.ts` 등)는 실사용 경로가 없어 2026-06-06 제거됐다. "오프라인에서도 저장되게 해줘" 요청의 정답은 큐 신설이 아니라 §3의 기존 3종 세트(네이티브 퍼시스턴스 + OfflineBanner + `useRetry`)다.

---

## 1. 이 저장소의 SW/PWA 구성이 실제로 흐르는 방식

서비스워커는 **2개**이고 생성 경로가 서로 다르다:

| SW | 소스 | 생성 방식 |
|---|---|---|
| 앱 SW (`dist/sw.js`) | `src/sw.ts` (Workbox) | `vite-plugin-pwa`의 `injectManifest` 전략 — 빌드 시 `src/sw.ts`를 컴파일하고 `self.__WB_MANIFEST`에 프리캐시 목록 주입 |
| FCM SW (`public/firebase-messaging-sw.js`) | `public/firebase-messaging-sw.template.js` | `prebuild`(= `tsx scripts/generate-sw-config.ts`)가 `.env`의 `VITE_FIREBASE_*` 값을 템플릿에 치환해 생성 |

- **FCM SW를 고칠 때는 템플릿을 수정한다.** `public/firebase-messaging-sw.js`는 빌드 산출물이라 직접 고쳐도 다음 빌드에서 덮어써진다.
- 앱 SW 설정(`vite.config.js`의 `VitePWA` 블록): `registerType: 'prompt'`(2026-11 — 새 버전은 사용자가 눌러야 적용, 아래 §4), `manifest: false`(→ `public/manifest.json`을 직접 사용), `strategies: 'injectManifest'`.
- 프리캐시 대상은 `injectManifest.globPatterns`(js/css/html/svg/png/woff2/webp). 특정 화면에서만 쓰는 무거운 청크(`excel-*`, `recharts-*`, `xlsx-*`, `image-*`)는 `globIgnores`로 프리캐시에서 빼고 `src/sw.ts`의 런타임 캐싱에 맡긴다 (초기 SW 설치 용량 최적화).
- `src/sw.ts`가 담당하는 것: 프리캐시(`precacheAndRoute`) + SPA 네비게이션 폴백(`/__/auth/` denylist) + 런타임 캐싱(Google Fonts `CacheFirst`, Firebase Storage `StaleWhileRevalidate`) + navigation preload 비활성화.

## 2. ⛔ R2 지뢰 — 프리캐시 중복 리비전 (2026-06-12 장애)

`vite-plugin-pwa`의 **`includeAssets` 옵션은 재도입 금지**다 (`vite.config.js` 41행 주석 참고). `globPatterns`가 이미 svg·png를 프리캐시하는데 `includeAssets`까지 켜면, 이미지 최적화 플러그인(`ViteImageOptimizer`)이 dist 파일을 재작성할 때 **같은 URL이 서로 다른 리비전으로 이중 등록**되어 SW가 `add-to-cache-list-conflicting-entries`로 죽는다. 2026-06-12에 실제로 전 사용자 SW 평가 실패 장애를 일으켰다.

**빌드 후처리 플러그인(이미지 변환·파일 재작성류)을 새로 추가했다면** 반드시 빌드 후 `dist/sw.js`의 프리캐시 목록에서 중복 URL을 검사한다:

```bash
npm run build
# 중복 URL 검사 — 출력이 없어야 정상 (minify 여부에 따라 url:" / "url":" 둘 다 검사)
grep -oE '"?url"?:"[^"]*"' dist/sw.js | sort | uniq -d
```

## 3. 오프라인 UX — 이미 있는 3종 세트를 조합한다 (새로 만들지 않는다)

쓰기 큐·동기화 로직을 새로 설계하지 말 것. 이 저장소의 오프라인 처리는 다음 세 층으로 끝난다:

1. **Firestore 네이티브 오프라인 퍼시스턴스** — `src/lib/firebase.ts`에서 `persistentLocalCache`(25MB 제한 + `persistentMultipleTabManager`)로 초기화. IndexedDB 사용 불가 기기는 `memoryLocalCache`로 자동 폴백. 오프라인 중의 쓰기는 SDK가 큐잉했다가 재연결 시 자동 반영한다.
   (같은 파일의 `experimentalAutoDetectLongPolling: true`는 자동 감지다 — **강제 롱 폴링은 R3 금지**.)
2. **전역 상태 표시** — `src/components/common/OfflineBanner.tsx`(상단 고정 배너 + 재연결 안내), `src/components/common/NetworkStatusManager.tsx`(온/오프라인 전환 토스트). 화면별 상태가 따로 필요하면 `navigator.onLine` + `online`/`offline` 이벤트 훅을 `src/hooks/`에 작성한다.
3. **재시도** — 네트워크 실패 가능성이 있는 비동기 호출은 `useRetry().runWithRetry(key, asyncFn, opts)`로 감싼다 (`src/hooks/useRetry.ts` — 재시도 토스트/백오프/타임아웃 내장).

동시편집 충돌 가드(`expectedUpdatedAt`)를 포함한 상세 원칙은 [offline-first 룰](../../rules/offline-first.md) 참고.

## 4. 설치·업데이트 프롬프트

- **설치**: 캡처는 **`src/lib/pwaInstall.ts` 한 곳**이 맡는다. `src/main.tsx`가 진입 즉시 `initInstallPromptCapture()`를 부르고, 화면(`InstallPrompt.tsx` 배너 / `InstallGuideModal.tsx` 설치 안내)은 `usePwaInstall()`로 **구독**한다. 매니페스트는 `public/manifest.json`을 직접 관리한다 (플러그인 생성 아님).

  ⚠️ **컴포넌트에서 `beforeinstallprompt`를 직접 듣지 말 것.** 이 이벤트는 페이지당 한 번뿐인데 `main.tsx`는 Auth 확인(동적 import + `authReady` + `onAuthStateChanged`)이 끝나야 React를 마운트한다. 그 사이에 이벤트가 지나가면 나중에 붙는 리스너는 영영 못 받아 **배너가 뜨다 말다 한다.** 저장소를 구독하면 늦게 마운트돼도 보관된 값을 그대로 받는다. `window.deferredPrompt` 전역도 같은 이유로 제거됐다 — 되살리지 말 것.
- **업데이트**: `src/components/common/UpdatePrompt.tsx`가 `virtual:pwa-register`의 `registerSW`를 사용한다. `onNeedRefresh`에서 **새로고침 안내 배너**만 띄우고, 사용자가 [새로고침]을 누르면 `updateSW(true)`(→ `src/sw.ts` 의 SKIP_WAITING → 플러그인이 그 탭만 새로고침, iOS Safari 실패 시 `location.reload()` 폴백). 10분 간격 + 탭 복귀 시 `registration.update()`로 새 버전을 **확인만** 한다.
  ⚠️ **자동 적용·`controllerchange` 즉시 새로고침으로 되돌리지 말 것.** 2026-11 까지는 `autoUpdate` 였는데 커스텀 SW 가 스스로 skipWaiting 하지 않아 설치형 PWA 에서 새 버전이 모든 창을 닫기 전까지 적용되지 않았고, 바로 활성화하게 바꾸면 활동기록을 **작성하던 중에 새로고침**된다. 다른 탭이 먼저 적용한 경우 `main.tsx` 는 `lib/pwaUpdate.ts` 로 신호만 넘기고 같은 배너가 새로고침을 안내한다. 등록 로직을 다른 곳에 중복 작성하지 않는다.

## 5. 체크리스트

- [ ] [do-not-reintroduce](../../rules/do-not-reintroduce.md) 대조 — 특히 R2(`includeAssets`), R3(강제 롱 폴링), R9(자체 오프라인 큐)
- [ ] 오프라인 쓰기는 네이티브 퍼시스턴스에 위임 — IndexedDB/dexie 큐 초안을 만들지 않았는가
- [ ] FCM SW 변경은 `public/firebase-messaging-sw.template.js`에 (생성본 직접 수정 금지)
- [ ] 무거운 신규 청크는 `globIgnores` + `src/sw.ts` 런타임 캐싱 검토 (프리캐시 비대 방지)
- [ ] 빌드 후처리 플러그인을 추가했다면 `dist/sw.js` 중복 프리캐시 검사 (§2)
- [ ] 네트워크 실패 경로에 `useRetry().runWithRetry` 적용, UI는 OfflineBanner/토스트로 표시
- [ ] `e2e/offline-pwa.spec.ts` 등 관련 E2E가 깨지지 않는지 확인

## 검증

```bash
npm run build
node -e "const s=require('fs').readFileSync('dist/sw.js','utf8');const m=[...s.matchAll(/\"url\":\"([^\"]+)\"/g)].map(x=>x[1]);const dup=m.filter((u,i)=>m.indexOf(u)!==i);console.log(dup.length?'중복 프리캐시: '+dup:'중복 없음')"
npm run test:e2e   # 오프라인·설치 프롬프트 등 비로그인 경로
```

**`dist/sw.js` 중복 프리캐시 검사는 생략하지 않는다** — 2026-06-12 에 중복 리비전으로
SW 평가가 실패해 앱 전체가 뜨지 않은 적이 있다(R2). 빌드 후처리 플러그인을 추가했다면 특히.
