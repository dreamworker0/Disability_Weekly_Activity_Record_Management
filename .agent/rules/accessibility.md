---
description: 장애인 주간 활동 지원 관리 앱 접근성(Accessibility) 가이드. 장애인 서비스 앱인 만큼 WCAG 2.1 AA 수준의 접근성을 유지한다.
---

# ♿ 접근성 (Accessibility) 가이드

이 문서는 **장애인 주간 활동 지원 관리 앱**의 웹 접근성 규칙이다.
장애인 서비스를 위한 앱이므로 접근성은 선택이 아닌 **필수**다.

---

## 1. 인터랙티브 요소 필수 속성

### 1.1 버튼
```tsx
// ✅ 텍스트가 있는 버튼 — aria-label 불필요
<button className="btn-primary">저장</button>

// ✅ 아이콘만 있는 버튼 — aria-label 필수
<button className="btn-icon btn-ghost" aria-label="메뉴 열기">
  <Menu className="w-5 h-5" />
</button>

// ❌ 아이콘 버튼에 aria-label 누락
<button className="btn-icon"><X className="w-5 h-5" /></button>
```

### 1.2 링크
```tsx
// ✅ 텍스트가 있는 링크
<a href="/settings">설정으로 이동</a>

// ✅ 아이콘 링크 — aria-label 필수
<a href="/notifications" aria-label="알림 목록">
  <Bell className="w-5 h-5" />
</a>
```

### 1.3 폼 요소
```tsx
// ✅ label과 연결
<label htmlFor="beneficiary-name">수급자 이름</label>
<input id="beneficiary-name" type="text" className="input" />

// ✅ label이 시각적으로 불필요한 경우 — aria-label 사용
<input type="search" aria-label="수급자 검색" className="input" />

// ❌ label 없이 input만 배치
<input type="text" className="input" />

// ❌ 레이블이 **보이기만** 하고 연결돼 있지 않다 — 가장 흔한 형태다
<label className="label">이름</label>
<input type="text" name="applicantName" placeholder="홍길동" />
```

#### `placeholder` 는 레이블이 아니다

accname 명세에서 `placeholder` 는 입력 이름 계산의 **최후 폴백**이라, 위의 ❌ 예시도
접근 가능한 이름은 "홍길동" 으로 계산된다. 그래서 `toHaveAccessibleName()` 같은 검사만으로는
**통과한다** — 실제로 `/apply` 폼 다섯 칸이 이 상태였고(2026-09 발견), 스크린리더는
"이름" 대신 예시값을 읽었다. placeholder 는 **입력을 시작하면 사라지므로** 무엇을 적던
칸인지 다시 확인할 수 없고, 음성 입력 사용자가 필드를 지목할 근거도 못 된다.

이름의 출처는 반드시 넷 중 하나여야 한다: `<label for>` · 조상 `<label>` ·
`aria-label` · `aria-labelledby`. `e2e/accessibility.spec.ts` 가 이것을 기계로 검사한다.

#### 같은 레이블을 두 입력이 공유하지 않는다

```tsx
// ❌ 시작·종료가 한 레이블 아래 — 어느 칸인지 지목할 수 없다
<label>결석 기간</label>
<input type="date" /> ~ <input type="date" />

// ✅ 묶음 제목은 <span>, 각 칸에 고유한 이름
<span className="label">결석 기간</span>
<input type="date" aria-label="결석 시작일" /> ~ <input type="date" aria-label="결석 종료일" />
```

---

## 2. 시맨틱 HTML

### 2.1 랜드마크
```tsx
<header>  {/* 상단 헤더 */}
<nav>     {/* 사이드바, 탭 바 */}
<main>    {/* 메인 콘텐츠 */}
<aside>   {/* 사이드 패널 */}
<footer>  {/* 하단 */}
```

### 2.2 헤딩 계층
- 페이지당 `<h1>` **1개**만 사용
- `<h1>` → `<h2>` → `<h3>` 순서 유지 (레벨 건너뛰기 금지)

### 2.3 리스트
- 반복되는 항목은 `<ul>` / `<ol>` + `<li>`로 구성
- 수급자 목록, 활동 기록 목록 등

---

## 3. 키보드 접근성

### 3.1 포커스 관리
```tsx
// ✅ 모달 열릴 때 포커스 이동
useEffect(() => {
  if (isOpen) {
    const firstInput = modalRef.current?.querySelector('input, button');
    (firstInput as HTMLElement)?.focus();
  }
}, [isOpen]);

// ✅ 모달 닫힐 때 트리거 버튼으로 포커스 복귀
```

### 3.2 포커스 트랩 — `ModalShell` 이 이미 한다 (2026-09-02)

새 모달은 [`src/components/common/ModalShell.tsx`](../../src/components/common/ModalShell.tsx) 로 감싼다.
아래가 **opt-in 없이 항상** 걸린다 — 모달마다 선택 사항으로 두면 빠뜨리는 곳이 생긴다.

| 항목 | 동작 |
|---|---|
| `role="dialog"` + `aria-modal="true"` | 스크린리더가 배경을 읽지 않는다 |
| 열릴 때 포커스 이동 | 카드 안 첫 포커스 대상으로. 없으면 카드 자체로 |
| 포커스 트랩 | Tab/Shift+Tab 이 카드 안에서 순환 |
| 닫힐 때 포커스 복귀 | 모달을 연 그 요소로. 안 하면 포커스가 body 로 떨어진다 |

```tsx
<ModalShell isOpen={isOpen} onClose={onClose} closeOnEsc ariaLabelledBy="my-modal-title">
    <h2 id="my-modal-title">계획틀 편집</h2>
    …
</ModalShell>
```

- **ModalShell 마크업을 쓸 수 없는 전체 화면 대화상자**(인쇄 미리보기 `PrintViewShell` — 바깥 div 에
  인쇄 CSS 가 걸려 있다, 이미지 라이트박스)는 `role="dialog"`·`aria-modal`·`tabIndex={-1}` 을 직접 달고
  [`useDialogFocus(ref, isOpen)`](../../src/hooks/useDialogFocus.ts) 로 같은 포커스 동작을 얻는다
  (ModalShell 도 내부에서 이 훅을 쓴다).
- **열리는 순간 포커스를 잡는 `autoFocus` 를 모달 안에 두지 않는다.** 훅은 열린 직후의
  `document.activeElement` 를 "모달을 연 요소" 로 기억하는데, `autoFocus` 가 먼저 모달 안 입력으로
  포커스를 옮기면 그 입력을 기억해 **닫을 때 포커스 복귀가 깨진다**. 첫 포커스는 훅이 옮긴다.
  (모달이 열린 뒤 나타나는 인라인 편집 입력의 `autoFocus` 는 괜찮다.)
- `src/__tests__/config/modalDialogSemantics.test.ts` 가 **`fixed inset-0` 오버레이마다 dialog 역할**을,
  그리고 자유 입력 모달 목록이 **`closeOnEsc`·`closeOnBackdrop` 을 켜지 않았음**을 강제한다
  (2026-09 — 한때 모달 17개가 손으로 짠 div 라 dialog 시맨틱·포커스 트랩이 없었다).
  자유 입력 모달을 새로 만들면 그 목록에 추가한다.

- **제목을 `ariaLabelledBy` 로 연결한다.** 제목 요소에 id 를 달기 어려우면 `ariaLabel`.
- **`onClose` 가 있으면 `closeOnEsc` 를 함께 넘긴다.** 트랩이 걸린 뒤에는 ESC 가 없으면
  키보드 사용자가 '닫기' 버튼까지 Tab 으로 가야 한다(WCAG 2.1.2 는 만족하지만 번거롭다).

  > **예외 — 자유 입력을 받는 모달은 `closeOnEsc`·`closeOnBackdrop` 을 **둘 다** 끈다 (2026-09-12).**
  > 사용자가 길게 타이핑하는 모달에서 ESC 한 번이나 카드 바깥 빈 곳 클릭 한 번에 내용이
  > 날아가면, 얻는 편의보다 잃는 것이 크다(초안 보존 장치가 없다). 둘 다 "실수로 누르기 쉬운"
  > 경로라 한쪽만 끄면 의미가 없다. `BulkAbsenceModal`(결석 사유 자유 입력)이 운영 판단으로
  > 이 예외에 해당하며, 닫는 경로는 **명시적인 것만** 남긴다 — 헤더 '닫기'(X)와 '취소' 버튼.
  >
  > `onClose` 는 계속 넘긴다 — 나중에 누군가 `closeOnEsc` 를 켤 때 핸들러가 없어 **조용히
  > 아무 일도 안 하는** 것보다 낫다.
  > **WCAG 2.1.2 는 여전히 만족한다** — 카드 안 '닫기'·'취소' 버튼이 Tab 으로 닿고 트랩이
  > 그 둘을 포함해 순환한다. ESC 는 편의이지 유일한 탈출구가 아니다.
  >
  > 끌 때는 **왜 껐는지를 코드 주석과 테스트로 함께 남긴다.** 아래 체크리스트만 보고
  > 되살리는 것을 막아야 한다 — `BulkAbsenceModal.a11y.test.tsx` 의 "ESC 로는 닫히지
  > 않는다"·"화면 전체를 덮는 backdrop 닫기 버튼이 아예 없다"가 그 역할을 한다.
  >
  > ⚠️ **jsdom 에서 헛도는 단정 두 가지**(둘 다 작성 중 실제로 겪었다):
  > - `toHaveValue` 만 보면 **언마운트된 분리 노드도 value 를 유지해 통과**한다 →
  >   `toBeInTheDocument` 를 함께 볼 것.
  > - "배경을 클릭해 본다" 는 레이아웃이 없어 형제인 투명 버튼에 닿지 않아 **`closeOnBackdrop`
  >   이 켜져 있어도 통과**한다 → ModalShell 은 배경 닫기를 그 버튼 하나로만 구현하므로
  >   **버튼의 부재**를 단정하는 것이 완전하고, 실제 클릭 검증은 브라우저에서 한다.
- **ModalShell 안에 또 `role="dialog"` 를 두지 않는다.** 다이얼로그가 중첩돼 스크린리더가
  "다이얼로그 안의 다이얼로그" 로 읽는다(ReleaseNotesModal 이 실제로 그랬다).
- ModalShell 을 쓰지 않는 모달(`ConfirmModal`·`UserManual`·`StaffHandoverModal`)은 각자
  `role="dialog"` 를 직접 달고 있다 — 그쪽을 손볼 때는 포커스 처리도 직접 확인해야 한다.

### 3.3 커스텀 컴포넌트
```tsx
// ✅ 클릭 가능한 div — role + tabIndex + onKeyDown
<div
  role="button"
  tabIndex={0}
  onClick={handleClick}
  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleClick(); }}
  aria-label="수급자 선택"
>
  ...
</div>

// ❌ onClick만 있는 div
<div onClick={handleClick}>...</div>
```

---

## 3.4 본문 바로가기와 동작 최소화 (2026-09-02)

`src/index.css` 에 두 가지가 전역으로 들어가 있다. **새 레이아웃을 만들면 스킵 링크를 함께 넣는다.**

### 스킵 링크 (WCAG 2.4.1)

키보드·스크린리더 사용자가 사이드바/헤더 링크를 전부 지나지 않고 본문으로 건너뛴다.
세 레이아웃(`AdminLayout`·`SuperAdminLayout`·`EmployeeLayout`)에 배선돼 있다.

```tsx
// 루트 컨테이너의 **첫 자식** — 탭 순서 맨 앞이어야 뜻이 있다
<a href="#main-content" className="skip-link">본문으로 바로가기</a>
…
// 목표 지점에 tabIndex={-1} 필수 — 없으면 주소만 바뀌고 포커스는 그대로 남는 브라우저가 있다
<main id="main-content" tabIndex={-1}>
```

`.skip-link` 는 `transform: translateY(-200%)` 로 화면 밖에 두고 `:focus` 에서 내려온다.
`display: none` 으로 숨기면 **포커스를 받을 수 없어 무의미하다.**

### 동작 최소화 (WCAG 2.3.3)

`@media (prefers-reduced-motion: reduce)` 에서 애니메이션·트랜지션·스크롤 동작을 끈다.
전정기관 장애·멀미·주의력 문제가 있는 사용자의 OS 설정을 따르는 것이다.

- 지속시간을 `0` 이 아니라 `0.01ms` 로 둔다 — `0` 이면 `transitionend`/`animationend` 가
  발화하지 않는 브라우저가 있어 그 이벤트를 기다리는 코드가 멈춘다.
- **스피너(`.animate-spin`)는 예외로 남긴다** — "불러오는 중" 을 전달하는 유일한 수단이고,
  멈추면 화면이 굳은 것처럼 보인다. WCAG 2.3.3 은 '필수적이지 않은' 동작을 대상으로 한다.

---

## 4. 색상 & 대비

### 4.1 최소 대비비
- **텍스트**: 4.5:1 (WCAG AA)
- **큰 텍스트** (18px+ 또는 14px+ 굵게): 3:1
- **UI 컴포넌트** (보더, 아이콘): 3:1

### 4.2 색상만으로 정보 전달 금지
```tsx
// ✅ 색상 + 텍스트/아이콘으로 상태 표시
<span className="badge-success">✅ 승인</span>
<span className="badge-danger">❌ 반려</span>

// ❌ 색상만으로 상태 구분
<span className="text-green-600">●</span>
<span className="text-red-600">●</span>
```

---

## 5. 린트가 잡아주는 것 vs 직접 확인해야 하는 것

`eslint.config.js`에 **`jsx-a11y` flat recommended 프리셋이 활성**되어 있다 (`jsxA11y.flatConfigs.recommended` — js/jsx·ts/tsx 블록 모두). 단, 일부 규칙은 프로젝트 사정으로 조정되어 있으므로 "린트 통과 = 접근성 OK"가 아니다.

**린트가 자동으로 잡는 것** (recommended 프리셋 — `alt-text`, `anchor-is-valid`, `aria-props`, `role-has-required-aria-props` 등):
- 잘못된 `aria-*` 속성명·값, 이미지 `alt` 누락, 무효한 anchor 등

**경고(warn)로 완화된 것** — 빌드는 막지 않으므로 그냥 넘기지 말 것:
- `jsx-a11y/click-events-have-key-events` — 클릭 가능한 요소의 키보드 핸들러 누락
- `jsx-a11y/no-static-element-interactions` — `<div onClick>` 같은 비시맨틱 인터랙션

**2026-10 에 다시 켠 것(error)** — 꺼져 있던 동안 쌓인 위반을 모두 고친 뒤 복원했다:
- `jsx-a11y/label-has-associated-control` — 당시 65건/24파일. 고친 방식이 곧 규칙이다:
  label 옆에 컨트롤이 **하나**면 `htmlFor` + `id`(`useId()` 로 만든다 — 하드코딩 id 는 컴포넌트가 두 번 그려지면 겹친다),
  label 이 버튼 묶음·체크박스 여러 개·읽기 전용 표시를 가리키면 **label 이 아니다** → `<span id>` + 기존 컨테이너에
  `role="group" aria-labelledby`. label 로 감싼 체크박스에 글자가 없으면 체크박스에 `aria-label`.
- `jsx-a11y/interactive-supports-focus` · `jsx-a11y/no-noninteractive-element-interactions`
- `jsx-a11y/aria-role` — `ignoreNonDOM: true`. `<UserManual role="admin">` 처럼 **우리 컴포넌트의 `role` prop**(사용자 권한)은 ARIA role 이 아니다.

**꺼져 있어(off) 반드시 직접 확인해야 하는 것**:
- `jsx-a11y/no-autofocus` — 사용자가 **방금 연** 모달·드롭다운의 첫 입력에만 쓴다(근거는 `eslint.config.js` 주석). 페이지 로드 시 포커스를 빼앗는 용도로는 쓰지 않는다.

**린트로는 아예 검출 불가 — 항상 수동 확인**:
- 아이콘 전용 버튼의 `aria-label` (버튼에 자식이 있으면 린트는 통과함 — §1.1)
- 색상 대비비 (§4.1), 색상 단독 정보 전달 (§4.2), 헤딩 계층 (§2.2)

### jest-axe 가 CI 에서 잡는 것 (2026-09-02 확대)

| 파일 | 대상 |
|---|---|
| `src/__tests__/components/a11y.smoke.test.tsx` | ModalShell·ConfirmModal(확인/입력)·SearchableSelect·SlotTimeInput·YouTubeEmbed·OfflineBanner·Skeleton·MyStatsSummary |
| `src/__tests__/components/ModalShell.a11y.test.tsx` | 다이얼로그 시맨틱 + **포커스 이동·복귀·트랩** (axe 로는 안 잡히는 항목) |
| `src/__tests__/components/StaffMultiSelect.a11y.test.tsx` | 반편성 담당인력 선택 |
| `src/__tests__/components/BulkAbsenceModal.a11y.test.tsx` | 결석 일괄 등록 — 다이얼로그 시맨틱·레이블 연결·탭 역할·**포커스 트랩/복귀** |
| `src/__tests__/components/BulkUploadShell.a11y.test.tsx` | 일괄 업로드 — **오류 안내 연결**(`role="alert"` + `aria-describedby`) |
| `src/__tests__/components/PrintViewShell.a11y.test.tsx` | 인쇄 미리보기 — 다이얼로그 시맨틱·제목 연결·열릴 때 포커스 이동·아이콘 버튼 이름 |
| `src/__tests__/config/modalDialogSemantics.test.ts` | (정적) 전체 화면 오버레이의 dialog 역할 · 자유 입력 모달의 ESC/바깥 클릭 닫기 금지 |

#### 비동기로 나타나는 오류는 연결까지 해야 한다 (2026-09)

업로드 오류 목록은 파일을 고르고 업로드를 누른 **뒤에** 뜬다. 그 순간 포커스는 업로드
버튼에 그대로 있으므로, 평범한 `<div>` 면 스크린리더는 **아무 말도 하지 않는다** —
화면에는 빨간 상자가 떠 있는데 사용자는 "눌렀는데 아무 일도 안 일어난다" 로 겪는다.

```tsx
// ✅ 나타나는 순간 읽히고(alert), 컨트롤로 돌아와도 다시 읽힌다(describedby)
<button aria-describedby={hasErrors ? ERROR_ID : undefined}>…</button>
{errors.length > 0 && <div id={ERROR_ID} role="alert">…</div>}
```

`role="alert"` 은 **한 번 읽고 끝**이라 그것만으로는 부족하다. `aria-describedby` 가 없으면
사용자가 나중에 "무엇이 잘못됐더라" 를 다시 확인할 방법이 없다. 둘 다 둔다.

> ⚠️ **`aria-invalid` 는 role 을 확인하고 쓴다.** 값을 입력받는 위젯(textbox·combobox 등)의
> 속성이라 `role="button"`(드롭존 버튼 등)에는 달 수 없다 —
> `jsx-a11y/role-supports-aria-props` 가 막는다. 입력 칸이면 달고, 버튼이면 describedby 만 쓴다.

#### 숨긴 file input 에도 이름을 단다

드롭존 버튼이 프로그램적으로 여는 `<input type="file" className="hidden">` 도 이름이
없으면 "편집 안 함, 파일" 로만 읽힌다. `aria-label` 을 단다 — jsdom 은 스타일시트를
적용하지 않아 axe 가 이 요소를 보이는 것으로 판정하므로, 컴포넌트 테스트에서 실제로 잡힌다.

### E2E 가 CI 에서 잡는 것 (2026-09 강화)

`e2e/accessibility.spec.ts` 는 **비로그인 화면(랜딩·`/apply`)** 만 다룬다. 옛 검사는
`id || aria-label || placeholder || name` 중 하나만 있으면 통과시켰는데, `id`·`name` 은
접근 가능한 이름을 **만들지 않는다**(연결된 `<label for>` 가 있어야 이름이 된다).
지금은 Playwright 내장 `toHaveAccessibleName()` 으로 브라우저가 계산한 실제 이름을 보고,
**이름의 출처가 placeholder 뿐인 입력**을 따로 걸러 낸다(§1.3).

> **로그인 뒤 화면은 E2E 에 두지 않는다.** 인증 E2E(`test:e2e:emulator`)는 `ci.yml` 상
> **master push 에서만** 돌아, 거기 두면 접근성 회귀가 머지된 뒤에야 보인다. 모든 PR 에서
> 도는 컴포넌트 테스트(위 표)로 검증한다. 새 라이브러리는 쓰지 않는다 —
> `@axe-core/playwright` 는 설치돼 있지 않고(D15), 컴포넌트 단위는 `jest-axe` 로 충분하다.

- 매처(`toHaveNoViolations`)는 `src/__tests__/setup.ts` 에서 전역 등록돼 있다.
- **새 공통 컴포넌트를 만들면 `a11y.smoke.test.tsx` 에 한 줄 추가한다.**
- ⚠️ **대비비(`color-contrast`)는 jsdom 에서 판정되지 않는다** — 실제 렌더 색이 없다.
  **대비비를 자동으로 검증하는 곳은 현재 없다** — Storybook 은 스토리가 하나도 없어 2026-09-02 에
  제거했다(a11y 애드온도 함께). 색상 토큰을 바꿀 때는 실기기·브라우저 확장(axe DevTools 등)으로
  직접 재는 것이 유일한 경로다. "axe 초록 = 접근성 OK" 가 아니다.
- ⚠️ 이 확대로 실제 위반 하나가 드러났다: `ConfirmModal` 의 입력형 다이얼로그에서
  `<label>` 이 `htmlFor` 없이 떠 있어 어떤 input 도 가리키지 않았다(스크린리더가
  "편집, 빈 텍스트" 만 읽었다). 커버리지를 넓히면 이런 것이 나온다.

---

## 6. 에이전트 체크리스트

새 컴포넌트를 만들거나 UI를 수정할 때 (인터랙티브 요소의 접근성 속성은 [.agent/agents.md **D17**](../agents.md) 위반 사항):

- [ ] 아이콘 버튼에 `aria-label` 있는가?
- [ ] 폼 요소에 `label` 또는 `aria-label` 있는가?
- [ ] 클릭 가능한 `<div>`에 `role="button"` + `tabIndex={0}` + 키보드 핸들러 있는가?
- [ ] 모달을 `ModalShell` 로 감쌌는가? (포커스 트랩·복귀는 그쪽이 한다 — §3.2)
- [ ] `ModalShell` 에 `ariaLabelledBy`(또는 `ariaLabel`)를 넘겼는가?
- [ ] `closeOnEsc`·`closeOnBackdrop` — 자유 입력을 받는 모달인가? 그렇다면 **둘 다 끄고 사유를 주석·테스트로 남긴다** (§3.2 예외). 아니면 `onClose` 와 함께 넘긴다
- [ ] 닫기를 끈 모달이라면 **모든 단계·탭에** 명시적 닫기 버튼이 있는가? (확인 단계에 '취소'가 없는 모달은 헤더 X 가 유일한 탈출구다)
- [ ] 새 레이아웃이면 스킵 링크 + `id="main-content" tabIndex={-1}` 을 넣었는가? (§3.4)
- [ ] 새 공통 컴포넌트면 `a11y.smoke.test.tsx` 에 추가했는가? (§5)
- [ ] 색상만으로 정보를 전달하고 있지 않은가?
- [ ] 헤딩 계층이 올바른가?
