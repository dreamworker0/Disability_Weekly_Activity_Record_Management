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

### 3.2 포커스 트랩
- 모달, 드로어 열린 상태에서 Tab 키가 모달 외부로 나가지 않도록
- `tabIndex={-1}` + `onKeyDown` 처리 또는 라이브러리 활용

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

## 5. 에이전트 체크리스트

새 컴포넌트를 만들거나 UI를 수정할 때:

- [ ] 아이콘 버튼에 `aria-label` 있는가?
- [ ] 폼 요소에 `label` 또는 `aria-label` 있는가?
- [ ] 클릭 가능한 `<div>`에 `role="button"` + `tabIndex={0}` + 키보드 핸들러 있는가?
- [ ] 모달에 포커스 트랩 있는가?
- [ ] 색상만으로 정보를 전달하고 있지 않은가?
- [ ] 헤딩 계층이 올바른가?
