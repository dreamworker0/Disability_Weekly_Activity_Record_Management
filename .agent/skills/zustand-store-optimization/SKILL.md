---
name: zustand-store-optimization
description: "Zustand v5 스토어 작성·렌더링 성능 최적화(useShallow·개별 셀렉터·persist 버전관리) 패턴. 전역 UI 상태를 추가하거나 불필요한 리렌더 병목을 해결할 때 참고."
---

# 🚀 Zustand v5 상태 관리 및 성능 최적화 패턴 (zustand-store-optimization)

이 가이드는 Zustand v5 (`^5.0.12`)를 **React 19**와 **Firebase Firestore 실시간 데이터 흐름**에 연동할 때 렌더링 성능을 극대화하고 오프라인 및 PWA 환경에서 완벽하게 작동하게 하는 구체적인 코딩 패턴을 담고 있습니다.

---

## 1. 렌더링 병목 해결 패턴 (useShallow)

Zustand에서 여러 필드를 동시에 다룰 때, 얕은 비교(`shallow comparison`)를 통해 불필요한 컴포넌트 리렌더링을 차단합니다.

### 1.1 개별 selector VS useShallow 비교

#### 비효율적인 방식 (리렌더링 폭탄)
```tsx
// ❌ store 내의 loading이 바뀌어도 이 컴포넌트가 다시 렌더링됩니다.
const { sidebarOpen, theme } = useUIStore();
```

#### 고성능 개선 방식 (useShallow)
```tsx
import { useShallow } from 'zustand/react/shallow';
import { useUIStore } from '../../hooks/useUIStore';

export default function SidebarContainer() {
  // ✅ useShallow는 sidebarOpen과 theme의 실제 값이 이전과 다를 때만 리렌더링을 유발합니다.
  const { sidebarOpen, theme } = useUIStore(
    useShallow((state) => ({
      sidebarOpen: state.sidebarOpen,
      theme: state.theme,
    }))
  );

  return (
    <aside className={`sidebar ${sidebarOpen ? 'open' : 'closed'} ${theme}`}>
      {/* 컴포넌트 컨텐츠 */}
    </aside>
  );
}
```

---

## 2. Firebase 구독 상태 레이싱 조건 방지 패턴

PWA 앱이 오프라인에서 온라인으로 전환되거나, 사용자의 기관 정보(organizationId)가 전환될 때 실시간 Firestore Snapshot 구독이 중복 생성되거나 이전 구독이 겹치는 레이싱 현상을 원천 방지하는 스토어 구조입니다.

### 2.1 안전한 비동기 구독 관리 스토어 예제

```typescript
import { create } from 'zustand';
import { onSnapshot, collection, query, where, Unsubscribe } from 'firebase/firestore';
import { db } from '../../lib/firebase';

interface ActivityRecordState {
  records: Record<string, unknown>[];
  loading: boolean;
  error: string | null;
  activeUnsubscribe: Unsubscribe | null;
  
  // Actions
  subscribeToRecords: (orgId: string) => void;
  unsubscribeFromRecords: () => void;
  clearStore: () => void;
}

export const useActivityRecordStore = create<ActivityRecordState>((set, get) => ({
  records: [],
  loading: false,
  error: null,
  activeUnsubscribe: null,

  subscribeToRecords: (orgId) => {
    // 1. [MUST] 기존에 실행 중인 구독이 있다면 즉시 안전하게 정리
    const currentUnsub = get().activeUnsubscribe;
    if (currentUnsub) {
      currentUnsub();
      set({ activeUnsubscribe: null });
    }

    set({ loading: true, error: null });

    const q = query(
      collection(db, 'activityRecords'),
      where('orgId', '==', orgId) // ⚠️ activityRecords 의 org 필드명은 'orgId' ('organizationId' 아님)
    );

    try {
      // 2. 신규 구독 등록
      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const loadedRecords = snapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          } as Record<string, unknown>));
          
          set({
            records: loadedRecords,
            loading: false,
            error: null,
          });
        },
        (err) => {
          console.error('Firestore 구독 에러:', err);
          set({
            error: '실시간 데이터를 동기화하지 못했습니다.',
            loading: false,
          });
        }
      );

      // 3. 현재의 구독 취소 함수를 스토어에 보존
      set({ activeUnsubscribe: unsubscribe });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  unsubscribeFromRecords: () => {
    const currentUnsub = get().activeUnsubscribe;
    if (currentUnsub) {
      currentUnsub();
      set({ activeUnsubscribe: null, records: [], loading: false });
    }
  },

  clearStore: () => {
    get().unsubscribeFromRecords();
    set({ records: [], error: null, loading: false });
  }
}));
```

#### 컴포넌트 / 훅 연동 패턴
```typescript
import { useEffect } from 'react';
import { useActivityRecordStore } from './useActivityRecordStore';

export function useActivityRecords(orgId: string) {
  const subscribe = useActivityRecordStore((state) => state.subscribeToRecords);
  const unsubscribe = useActivityRecordStore((state) => state.unsubscribeFromRecords);
  const records = useActivityRecordStore((state) => state.records);
  const loading = useActivityRecordStore((state) => state.loading);

  useEffect(() => {
    if (orgId) {
      subscribe(orgId);
    }
    // 컴포넌트 언마운트 또는 orgId 변경 시 반드시 클린업 수행
    return () => unsubscribe();
  }, [orgId, subscribe, unsubscribe]);

  return { records, loading };
}
```

---

## 3. PWA를 위한 Persist 미들웨어 직렬화 커스텀 및 예외 제어

PWA에서 Zustand 상태를 localStorage/indexedDB 등에 저장할 때, `Zod` 등의 스키마 검증과 결합하여 캐시 오염으로 인한 앱 크래시를 원천 차단하는 마이그레이션 패턴입니다.

### 3.1 Zod 검증 기반의 Persist 구조

```typescript
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { z } from 'zod';

// 수급자 로컬 즐겨찾기 스키마 정의
const favoriteBeneficiarySchema = z.object({
  id: z.string(),
  name: z.string(),
  organizationId: z.string(),
  addedAt: z.string(),
});

const favoritesStoreSchema = z.object({
  favorites: z.array(favoriteBeneficiarySchema),
});

interface FavoritesState {
  favorites: z.infer<typeof favoriteBeneficiarySchema>[];
  addFavorite: (beneficiary: z.infer<typeof favoriteBeneficiarySchema>) => void;
  removeFavorite: (id: string) => void;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set) => ({
      favorites: [],
      addFavorite: (beneficiary) =>
        set((state) => ({
          favorites: [
            ...state.favorites.filter((f) => f.id !== beneficiary.id),
            {
              id: beneficiary.id,
              name: beneficiary.name,
              organizationId: beneficiary.organizationId,
              addedAt: new Date().toISOString(),
            },
          ],
        })),
      removeFavorite: (id) =>
        set((state) => ({
          favorites: state.favorites.filter((f) => f.id !== id),
        })),
    }),
    {
      name: 'disability-favorites-cache',
      storage: createJSONStorage(() => localStorage),
      version: 2, // 데이터 구조 변경 시 버전을 변경
      
      // 스토리지에서 파싱한 이전 버전 데이터를 검증 및 마이그레이션
      migrate: (persistedState: unknown, version: number) => {
        if (version < 2) {
          const legacy = persistedState as { favorites?: Array<Record<string, unknown>> };
          const legacyFavorites = legacy?.favorites || [];
          const updatedFavorites = legacyFavorites.map((f) => ({
            id: (f.id || f.uid || '') as string,
            name: (f.name || '알 수 없는 사용자') as string,
            organizationId: (f.organizationId || '') as string,
            addedAt: (f.addedAt || new Date().toISOString()) as string,
          }));
          return { favorites: updatedFavorites };
        }
        return persistedState;
      },

      // 오염된 캐시가 로컬스토리지에 들어왔을 때 런타임 크래시를 방지하기 위한 검증 가드
      onRehydrateStorage: () => (state) => {
        if (state) {
          const check = favoritesStoreSchema.safeParse(state);
          if (!check.success) {
            console.error('로컬스토리지 데이터 손상 감지. 캐시를 리셋합니다:', check.error);
            // 비상 탈출구: 손상된 캐시 즉시 초기화
            state.favorites = [];
          }
        }
      },
    }
  )
);
```

---

## 4. 에이전트 체크리스트

1. **Selector 감사**: Zustand 스토어를 사용하는 모든 코드를 생성하거나 수정할 때, 개별 필드 바인딩 혹은 `useShallow`가 적용되어 있는지 검사하세요.
2. **구독 클린업 의무**: Firebase snapshot 등 비동기 리스너를 스토어에 바인딩하는 로직이 있다면, 이전 리스너의 `unsubscribe`가 선행된 후에 신규 리스너가 등록되는지 확인하세요.
3. **PWA 로컬 캐싱 안전 장치**: 스토리지 캐싱(`persist`) 적용 시 `version` 및 마이그레이션 전략이 마련되어 있는지 체크하세요.
