# ADR-0017: 인쇄·PDF 는 네이티브 인쇄로 일원화 — DOM 캡처 방식을 버린다

- **상태**: Accepted
- **날짜**: 2026-06-27 (전환), 2026-09-05 (기록)

## 맥락

활동기록지·월별 보고서를 종이로 내거나 PDF 로 보관하는 것은 이 서비스의 **핵심 산출물**이다
(지자체 제출·기관 보관용). 처음에는 "PDF 다운로드" 버튼을 만들고 `html2canvas` 로 화면을
비트맵으로 찍어 `html2pdf.js` 로 PDF 를 만들었다.

세 가지가 동시에 무너졌다:

1. **크기** — 비트맵 PDF 가 수십 MB 가 됐다(한 사례는 90MB). 첨부·보관 어느 쪽으로도 못 쓴다.
2. **색** — TailwindCSS v4 가 `oklch()` 팔레트를 내보내는데 html2canvas 가 그 색공간을
   해석하지 못해 색이 깨졌다.
3. **표 잘림** — `rowSpan` 이 있는 표에서 셀 내용이 잘렸다. 표 레이아웃을 CSS 로 아무리
   고쳐도(`table-layout: fixed` 등) 캡처 단계에서 다시 깨졌다.

3번을 쫓는 동안 알게 된 것: **헤드리스 환경에서 재현되지 않았다.** 실기기에서만 나타나
매번 실물 확인이 필요했고, 캐시 때문에 하드 리프레시까지 해야 했다. 즉 이 방식은 고칠 때마다
비용이 컸고, 고쳐도 다음 브라우저 업데이트에서 다시 깨질 구조였다.

## 결정

**DOM 캡처를 버리고 브라우저 네이티브 인쇄(`window.print()`)로 일원화한다.**

- 인쇄용 화면은 `src/components/admin/MonthlyActivity/PrintViewShell.tsx` 가 감싼다 — A4 `@page` 규칙 +
  인쇄 전용 CSS.
- 사용자가 "PDF 로 저장" 하려면 **인쇄 대화상자의 'PDF로 저장'** 을 쓴다. 앱에 별도의
  "PDF 다운로드" 버튼을 두지 않는다.
- `html2canvas` · `html2pdf.js` 의존성을 제거했다.

### 왜 이게 더 나은가

| | DOM 캡처 | 네이티브 인쇄 |
|---|---|---|
| 결과물 | 비트맵 (수십 MB) | **벡터 텍스트** (수백 KB, 검색·복사 가능) |
| 색 | oklch 미지원으로 깨짐 | 브라우저가 그대로 렌더 |
| 표·페이지 나눔 | 캡처 단계에서 잘림 | CSS `break-inside` 등 표준 제어 |
| 번들 | 라이브러리 두 개 | **0** |
| 디버깅 | 실기기에서만 재현 | 브라우저 인쇄 미리보기로 즉시 확인 |

### 감수한 것

- **"PDF 다운로드" 버튼이 없다.** 사용자가 인쇄 대화상자를 한 번 거쳐야 한다.
  안내 문구로 흡수했다 — 기능 손실이 아니라 경로 변경이다.
- 인쇄 결과가 **브라우저마다 미세하게 다르다.** 대신 어느 브라우저에서도 "화면에 보이는 대로"
  나오므로, 예전처럼 "우리 캡처 엔진에서만 깨지는" 문제가 사라졌다.

## 결과

- 산출물 크기가 수십 MB → 수백 KB 로 줄었다.
- 표 잘림·색 깨짐 계열의 버그가 사라졌다.
- 인쇄 레이아웃 문제는 이제 **CSS 문제**라 브라우저 개발자도구로 바로 고칠 수 있다.

## 남은 작업 / 주의

- **되돌리지 말 것** — [do-not-reintroduce.md](../../.agent/rules/do-not-reintroduce.md) **R1**.
  ESLint `no-restricted-imports` 와 `src/__tests__/doNotReintroduce.test.ts` 가 기계로 막는다.
- "PDF 다운로드 기능을 만들어 달라" 는 요청은 **인쇄 대화상자의 'PDF로 저장'** 으로 안내한다.
  서버 렌더링 PDF(puppeteer 등)를 새로 도입하려면 Cloud Functions 비용·콜드스타트를
  먼저 계산한다 — 지금 방식의 비용은 0이다.
- 새 인쇄 화면은 [add-print-view](../../.agent/skills/add-print-view/SKILL.md) 를 따른다.

## 관련

- `src/components/admin/MonthlyActivity/PrintViewShell.tsx`
- [do-not-reintroduce.md](../../.agent/rules/do-not-reintroduce.md) R1
