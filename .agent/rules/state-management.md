---
description: Zustand v5 기반 상태 관리 코딩 가이드. 프론트엔드 전역 상태 스토어를 신설하거나 수정할 때 반드시 준수한다.
---

# 🧠 Zustand v5 상태 관리 가이드

이 문서는 **장애인 주간 활동 지원 관리 앱**에서 `zustand` (`^5.0.12`)를 활용하여 전역 상태를 설계하고 코딩할 때 지켜야 할 규칙이다.

---

## 1. Zustand v5 기본 원칙

React 19 및 PWA 환경에서 예측 가능하고 신속하게 반응하는 상태 관리를 위해 아래의 표준 구조를 준수한다.

### 1.1 `create` API 사용 규칙
- Zustand v5에서는 `create`를 직접 import하여 사용하며, selector를 생략할 경우 불필요한 리렌더링이 발생하므로 반드시 개별 필드 단주 선택(selection) 또는 `useShallow`를 조합한다.

```typescript
// ✅ 권장: 개별 필드 선택 또는 useShallow 사용
import { create } from 'zustand';

interface UIStore {
  sidebarOpen: boolean;
  theme: 'light' | 'dark';
  toggleSidebar: () => void;
}

export const useUIStore = create<UIStore>((set) => ({
  sidebarOpen: false,
  theme: 'light',
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
}));
```

---

## 2. 렌더링 최적화 규칙 (리렌더링 최소화)

Zustand는 컴포넌트가 스토어의 변경된 필드에만 반응하도록 정밀 제어할 수 있다.

### 2.1 Selector 패턴 의무화
- **절대 금지**: 스토어 객체 전체를 직접 구조 분해 할당하여 쓰는 행위.
```typescript
// ❌ 절대 금지 (스토어 내 어떤 값만 바뀌어도 이 컴포넌트가 리렌더링됨)
const { sidebarOpen, theme } = useUIStore();

// ✅ 권장 (개별 selector 분리)
const sidebarOpen = useUIStore((state) => state.sidebarOpen);
const theme = useUIStore((state) => state.theme);
```

### 2.2 `useShallow` 적극 활용
- 여러 상태 값을 배열이나 객체 형태로 한 번에 구독할 때는 반드시 `zustand/react/shallow`에서 제공하는 `useShallow`를 사용한다.
```typescript
import { useShallow } from 'zustand/react/shallow';

// ✅ 권장 (두 필드가 얕은 비교로 실질적으로 달라졌을 때만 리렌더링)
const { sidebarOpen, theme } = useUIStore(
  useShallow((state) => ({
    sidebarOpen: state.sidebarOpen,
    theme: state.theme,
  }))
);
```

---

## 3. PWA & 오프라인 지원을 위한 Persist 활용 규칙

활동 기록 데이터나 설정 데이터 캐시는 PWA 오프라인 사용 시 유지되어야 하므로 `persist` 미들웨어를 신중하게 적용해야 한다.

### 3.1 스토리지 분리 및 버전 관리
- 로컬 브라우저 영구 캐시가 필요한 스토어는 `localStorage` 또는 `indexedDB`에 캐시되도록 `persist`를 설정한다.
- 데이터 포맷이 마이그레이션될 때 클라이언트 크래시를 방지하기 위해 반드시 **`version`**과 **`migrate`** 함수를 포함한다.

```typescript
import { persist, createJSONStorage } from 'zustand/middleware';

interface OfflineCacheStore {
  offlineRecords: Record<string, unknown>[];
  addRecordOffline: (record: Record<string, unknown>) => void;
  _hasHydrated: boolean;
}

export const useOfflineCacheStore = create<OfflineCacheStore>()(
  persist(
    (set) => ({
      offlineRecords: [],
      addRecordOffline: (record) =>
        set((state) => ({ offlineRecords: [...state.offlineRecords, record] })),
      _hasHydrated: false,
    }),
    {
      name: 'disability-offline-cache', // 고유 Key
      storage: createJSONStorage(() => localStorage),
      version: 1, // 스키마 변경 시 올림
      onRehydrateStorage: () => (state) => {
        // Hydration 완료 플래그 세팅
        if (state) state._hasHydrated = true;
      },
    }
  );
);
```

### 3.2 SSR / Hydration 충돌 방지
- PWA는 서버사이드 혹은 로컬 정적 캐시가 최초 빌드될 수 있으므로, hydration이 완전히 완료되기 전까지는 UI가 오프라인 캐시 상태에 의존해 잘못 렌더링되거나 불일치하지 않도록 `_hasHydrated` 검사 등을 병행하여 로딩 상태를 제공한다.

---

## 4. 비동기 액션 & Firebase 실시간 구독 정리 패턴

Zustand 스토어 내부에서 Firebase Firestore `onSnapshot` 등을 연동하는 비동기 처리를 수행할 경우, 메모리 누수를 막기 위해 반드시 **구독 해제(unsubscribe)** 장치를 마련해야 한다.

### 4.1 구독 관리 모범 사례
```typescript
import { onSnapshot, collection, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';

interface RealtimeStore {
  records: Record<string, unknown>[];
  unsubscribeFn: (() => void) | null;
  subscribeRecords: (orgId: string) => void;
  unsubscribeRecords: () => void;
}

export const useRealtimeStore = create<RealtimeStore>((set, get) => ({
  records: [],
  unsubscribeFn: null,

  subscribeRecords: (orgId) => {
    // 이미 존재하는 구독이 있다면 먼저 정리
    get().unsubscribeRecords();

    // ⚠️ activityRecords 컬렉션의 org 필드명은 'orgId' 다 ('organizationId' 아님)
    const q = query(collection(db, 'activityRecords'), where('orgId', '==', orgId));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Record<string, unknown>));
      set({ records: data });
    });

    set({ unsubscribeFn: unsubscribe });
  },

  unsubscribeRecords: () => {
    const unsub = get().unsubscribeFn;
    if (unsub) {
      unsub();
      set({ unsubscribeFn: null });
    }
  }
}));
```

---

## 5. 에이전트 체크리스트

1. **상태 설계 단계**: 새로운 전역 상태가 필요한 경우 무작정 React Context를 파지 말고, Zustand 스토어를 구성하여 역할과 렌더링 영향을 최소화하는 방향으로 설계합니다.
2. **Selector 감사**: 프론트엔드 UI 컴포넌트를 작성할 때, `const state = useStore()` 와 같이 스토어 자체를 직접 바인딩한 부분이 있는지 점검하고, 개별 selector 및 `useShallow`로 치환하도록 제안하세요.
3. **Persist 미들웨어 관리**: `persist`를 쓸 때 `version` 관리가 누락되었는지 확인하고, 마이그레이션 전략을 물어보세요.
4. **구독 해제**: 실시간 Firebase 연동 훅이나 스토어가 언마운트되거나 파라미터가 바뀔 때 `unsubscribe`가 철저히 이루어지는지 소스 코드를 감사하세요.
