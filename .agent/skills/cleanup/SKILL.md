---
name: cleanup
description: 프로젝트 코드 정리 체크리스트 — 미사용 코드, 패키지, 임시 파일 탐색 가이드
---

# 코드 정리 스킬 (Cleanup)

프로젝트의 불필요한 코드, 패키지, 파일을 **식별하고 판단**하는 가이드.

> 실행 명령어 시퀀스는 `/cleanup` 워크플로우를 사용한다.

## 0. ⛔ 필수 선행: 재도입 금지 목록(R 목록) 대조

무언가를 **지우기 전에도, 되살리기 전에도** [.agent/rules/do-not-reintroduce.md](../../rules/do-not-reintroduce.md)와 먼저 대조한다. 정리 작업의 최대 리스크는 "빠져 보이는 코드/옵션/의존성"이 사실은 장애·비용 사고 후 **의도적으로 제거된 결정**이라는 점이다.

> 실제 사고: 2026-07 광범위 리팩터 스윕이 "정리" 명목으로 R4(`ocrDocument`의 `minInstances: 1`)를 재도입해 Cloud Run 상시 워밍 비용이 되살아났다. 제거된 코드는 버그가 아니라 결정이다.

대조가 필요한 3가지 상황:

1. **"죽은" 코드를 삭제할 때** — 주석·설정이 R 목록의 방어 장치일 수 있다 (예: `vite.config.js`의 `includeAssets` 금지 주석, `ocrDocument.ts`의 `minInstances: 0` 주석). 이런 주석/설정은 정리 대상이 아니라 이중 방어 장치다.
2. **"빠진" 코드·기능을 복원할 때** — 오프라인 큐(R9), 강제 롱 폴링(R3), html2canvas PDF(R1) 등은 복원이 아니라 재도입 위반이다.
3. **의존성을 제거하거나 추가/업그레이드할 때** — `xlsx`(R6→`@e965/xlsx`), functions의 firebase-admin 14(R5), `googleapis`(R7) 등 표와 대조 후 진행한다.

하나라도 R 목록에 걸리면 작업을 멈추고 해당 행의 "대안/증거 위치"를 따른다.

## 1. 정리 대상 판단 기준

| 대상 | 제거 O | 제거 X | 비고 |
|------|--------|--------|------|
| 어느 컴포넌트에서도 import하지 않는 export 함수 | ✅ | | `rg "함수명" src/`로 확인 |
| 주석 처리된 코드 블록 | ✅ | | Git 히스토리에 남아있으므로 안전 |
| 디버깅용 `console.log` | ⚠️ 판단 | | `console.error`는 에러 로깅이므로 유지 |
| `*_test.*`, `test-*` 일회성 스크립트 | ✅ | | `__tests__/` 안의 정식 테스트는 유지 |
| `*.bak`, `*.tmp`, `*.log` 파일 | ✅ | | |
| depcheck가 보고하는 unused dependency | ⚠️ 판단 | | 아래 §2 참고 |
| 빌드에 필요한 devDependency | | ❌ | autoprefixer, postcss, tailwindcss 등 |

## 2. depcheck false positive 목록

`depcheck`가 보고하지만 실제로는 필요한 패키지들:

```
autoprefixer       ← PostCSS 플러그인 (빌드 시 자동 호출)
postcss             ← TailwindCSS 빌드 체인
tailwindcss         ← CSS 프레임워크
@eslint/*           ← ESLint flat config에서 사용
globals             ← ESLint config에서 사용
eslint-plugin-*     ← ESLint 플러그인
@types/*            ← TypeScript 타입 정의
husky               ← Git 훅 (prepare 스크립트)
lint-staged         ← 프리커밋 훅
```

## 3. 판단이 어려울 때

- **라이브러리**: `package.json`에는 있지만 직접 import하지 않는 경우 → 빌드 도구 체인에서 쓰이는지 확인
- **export 함수**: 현재 미사용이지만 향후 확장 예정인 경우 → 사용자에게 확인
- **타입 정의**: 사용처가 없어 보이는 interface → re-export 체인을 추적

## 자동 검출 — 손으로 찾지 말 것

`npm run check:dead-code`(knip)가 **미사용 파일과 미사용 의존성**을 찾아 준다. CI·pre-push
게이트이므로 새 죽은 코드는 들어오는 즉시 막힌다. 설정은 `knip.json`.

- **exports 는 게이트에서 제외했다** — 같은 심볼을 named/default 양쪽으로 내보내는 파일이
  많아 오탐이 잦다. 필요하면 `npx knip --include exports` 로 참고용으로만 본다.
- **오탐을 만나면 `knip.json` 의 `ignore` 에 넣되 이유를 PR 본문에 남긴다.** 지금 들어 있는
  것: 빌드 생성 사본(`faqData`·`beneficiaryReferences`), 그리고
  `src/hooks/useAdminBadges.ts`(참조가 없지만 개선 프롬프트 §6 이 "의도적으로 최적화된 것"
  으로 지목해 판단을 보류했다 — 되살릴 계획이 없으면 지울 것).

## 검증

```bash
npm run lint && npm run type-check && npm run build && npm test
npm run check:circular   # 제거로 import 그래프가 꼬이지 않았는지
npm run check:agent-docs # 문서가 지운 파일을 계속 가리키지 않는지
```

**제거 전에 반드시 [do-not-reintroduce.md](../../rules/do-not-reintroduce.md) 와 대조한다.**
"쓰이지 않는 것 같은 코드" 가 실은 과거 사고로 남겨 둔 것일 수 있다 —
2026-07 리팩터가 정확히 그렇게 R4 를 되살렸다. 반대로 **무언가를 제거했다면** 그것이 사고
때문이었을 경우 같은 PR 에서 그 표에 행을 추가하고, 검증 열에 기계 검사를 링크한다
(`src/__tests__/doNotReintroduce.test.ts`).

빌드가 통과해도 안심하지 않는다 — 죽은 코드 제거의 전형적 사고는 **런타임에만 드러나는**
동적 참조(문자열 키·`export *` 체인) 삭제다.
