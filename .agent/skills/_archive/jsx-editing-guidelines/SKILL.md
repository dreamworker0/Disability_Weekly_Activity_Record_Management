---
name: jsx-editing-guidelines
description: JSX/TSX 파일의 컴포넌트 구조를 수정할 때 태그 닫기 오류 및 형제 요소(Adjacent JSX elements) 오류를 방지하기 위한 가이드라인
---

# JSX/TSX 편집 가이드라인 (jsx-editing-guidelines)

React 컴포넌트 파일(.jsx, .tsx)을 `replace_file_content`나 `multi_replace_file_content` 도구로 수정할 때 흔히 발생하는 파싱 에러(Adjacent JSX elements must be wrapped in an enclosing tag, 닫히지 않은 태그 등)를 예방하기 위한 지침입니다.

## 1. 인접한 JSX 엘리먼트 감싸기
JSX 문법 상 여러 개의 엘리먼트를 반환하거나 렌더링해야 할 경우, 반드시 단일 부모 요소로 감싸져 있어야 합니다.
새로운 요소들을 기존 요소 옆에 추가할 때 이 점을 간과하기 쉽습니다.

**[잘못된 예]**
```tsx
  // 교체 내용
  <div>요소 1</div>
  <div>요소 2</div>
```

**[올바른 예]**
```tsx
  // 교체 내용 (Fragment 사용)
  <>
    <div>요소 1</div>
    <div>요소 2</div>
  </>
```

## 2. 편집 범위(StartLine, EndLine) 넉넉히 잡기
편집 시 교체 대상의 범위를 너무 좁게 잡으면, 닫는 태그(`</div>`, `</>`)가 유실되거나 중복 삽입될 수 있습니다.

- **기존 코드를 지우거나 대체할 때:** 
  반드시 여는 태그와 그에 매칭되는 닫는 태그까지 교체 대상(`TargetContent`)에 포함하여, 온전한 블록 단위로 교체하는 것을 권장합니다.
- **새로운 블록을 삽입할 때:**
  삽입하려는 위치의 바로 위/아래의 부모 태그가 무엇인지, 그 태그들이 제대로 닫히고 있는지 교체 전에 반드시 확인해야 합니다.

## 3. 중복 코드 방지
이전에 수정한 블록과 비슷한 코드가 연달아 위치한 경우, `TargetContent`가 의도하지 않은 위치에 매칭되거나, 코드를 잘못 붙여넣어 영역 전체가 중복될 수 있습니다.

- 파일의 `TargetContent` 주변 5~10줄을 항상 여유있게 포함시켜서 해당 위치가 정확히 수정 의도에 부합하는 곳인지 식별되도록 하세요.
- 교체 작업 후에는 에러 로그가 없는지 즉시 확인해야 합니다.
