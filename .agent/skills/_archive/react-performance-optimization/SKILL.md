---
name: react-performance-optimization
description: React.memo 및 렌더링 성능 최적화 적용 가이드
---

# React 성능 최적화 가이드

성능 최적화는 렌더링 비용이 확실히 크거나 병목이 발견된 곳에 선별적으로 적용합니다.

## 1. React.memo 적용 기준
무분별하게 모든 컴포넌트를 `React.memo`로 감싸는 것은 메모리 낭비와 불필요한 비교 연산을 초래합니다. 다음의 경우에만 적용하세요:
* **긴 리스트의 개별 아이템 컴포넌트**: 목록(예: 활동 기록 리스트, 사용자 목록)의 길이가 길고, 개별 아이템 내부가 복잡할 때 적용.
* **무거운 렌더링 컴포넌트**: 차트, 대규모 테이블 등 렌더링에 비용이 많이 드는 컴포넌트.

## 2. Props 참조(Reference) 안정성 확보
`React.memo`를 사용하더라도 props의 참조가 매 렌더링마다 바뀌면 최적화 효과가 사라집니다. 객체나 함수를 props로 넘길 때는 주의해야 합니다.
* **useCallback**: 부모에서 생성하여 자식에게 넘기는 콜백 함수는 `useCallback`으로 감싸줍니다.
* **useMemo**: 부모에서 파생되어 넘겨지는 복잡한 객체/배열은 `useMemo`로 참조를 고정합니다.

```tsx
// ✅ Good: 리스트 렌더링 시 콜백을 useCallback으로 감쌈
const handleUpdate = useCallback((id: string) => {
  // 업데이트 로직
}, []);

return (
  <ul>
    {items.map(item => (
      <ListItem key={item.id} data={item} onUpdate={handleUpdate} />
    ))}
  </ul>
);
```

## 3. 상태 구조 최적화
전역 상태나 너무 상위에 위치한 로컬 상태는 하위 트리의 무의미한 렌더링을 유발합니다.
* 상태를 최대한 하위로 분리(Colocate)하여, 변경된 컴포넌트만 리렌더링되게 설계하세요.
