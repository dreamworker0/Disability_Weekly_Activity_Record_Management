/**
 * 토스트 알림 — React 트리 밖(lib 유틸)이나 훅 내부에서 쓰는 진입점.
 *
 * **왜 react-hot-toast 가 아닌가**: 이 앱에는 `<Toaster />` 가 어디에도 마운트되어 있지 않다.
 * 그래서 `react-hot-toast` 의 `toast.*` 호출은 **아무것도 렌더하지 않는 무음 no-op** 이었다
 * (2026-07-29 반별 매칭 저장 알림이 전혀 안 뜨는 것으로 발견, 저장소 전체 32곳). 실제 렌더는
 * `useToastStore` + `ToastProviderWrapper` 한 쌍만 담당한다.
 *
 * 컴포넌트·훅에서 새로 작성하는 코드는 `useToast()` 를 쓰는 편이 관례에 맞다.
 * 이 모듈은 (a) React 트리 밖 유틸, (b) 훅 호출이 불가능한 모듈 스코프 함수를 위한 것이다.
 * zustand 스토어의 `getState()` 는 React 렌더 사이클과 무관하게 동작한다.
 */
import { useToastStore, type ToastOptions } from '../store/useToastStore';

const show = (type: 'success' | 'error' | 'info' | 'warning') =>
    (message: string, options?: number | ToastOptions) =>
        useToastStore.getState().showToast(message, type, options);

export const toast = {
    success: show('success'),
    error: show('error'),
    info: show('info'),
    warning: show('warning'),
};

/** `toast` 라는 이름이 가려질 때 쓰는 별칭 */
export const notify = toast;
