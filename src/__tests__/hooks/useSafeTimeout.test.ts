/**
 * useSafeTimeout — 언마운트 때 스스로 취소되는 타이머.
 *
 * ## 무엇을 막는가
 *
 * 정리 없는 `setTimeout(() => setX(...), ms)` 는 컴포넌트가 `ms` 안에 사라져도 살아남아
 * **없어진 트리에 setState** 를 건다. 2026-09-13 CI 에서 이게 실제로 터졌다 — 테스트
 * 1,393건이 전부 통과한 **뒤에**:
 *
 * ```
 * ReferenceError: window is not defined
 *  ❯ dispatchSetState (react-dom)
 *  ❯ Timeout._onTimeout src/hooks/useActivityRecordModal.ts:416
 * ```
 *
 * 여기서 고정하는 것은 "타이머가 남지 않는다" 는 **관찰 가능한 사실**이다(구현이 아니라).
 * `vi.getTimerCount()` 로 대기 중인 타이머 수를 직접 센다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSafeTimeout } from '../../hooks/useSafeTimeout';

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('useSafeTimeout', () => {
    it('시간이 지나면 콜백이 실행된다 (평범한 setTimeout 처럼)', () => {
        const fn = vi.fn();
        const { result } = renderHook(() => useSafeTimeout());

        act(() => { result.current(fn, 150); });
        expect(fn).not.toHaveBeenCalled();

        act(() => { vi.advanceTimersByTime(150); });
        expect(fn).toHaveBeenCalledTimes(1);
    });

    /** 이 파일의 핵심 — 이것이 CI 를 깨뜨리던 상황이다. */
    it('언마운트되면 아직 남은 타이머가 발화하지 않는다', () => {
        const fn = vi.fn();
        const { result, unmount } = renderHook(() => useSafeTimeout());

        act(() => { result.current(fn, 150); });
        unmount();

        act(() => { vi.advanceTimersByTime(1000); });
        expect(fn).not.toHaveBeenCalled();
    });

    it('언마운트 후 대기 중인 타이머가 하나도 남지 않는다', () => {
        const { result, unmount } = renderHook(() => useSafeTimeout());

        act(() => {
            result.current(vi.fn(), 150);
            result.current(vi.fn(), 2000);
            result.current(vi.fn(), 3000);
        });
        expect(vi.getTimerCount()).toBe(3);

        unmount();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('여러 개를 걸면 각자 제 시간에 발화한다', () => {
        const early = vi.fn();
        const late = vi.fn();
        const { result } = renderHook(() => useSafeTimeout());

        act(() => {
            result.current(early, 100);
            result.current(late, 2000);
        });

        act(() => { vi.advanceTimersByTime(100); });
        expect(early).toHaveBeenCalledTimes(1);
        expect(late).not.toHaveBeenCalled();

        act(() => { vi.advanceTimersByTime(1900); });
        expect(late).toHaveBeenCalledTimes(1);
    });

    /**
     * 이미 발화한 id 를 목록에 남겨 두면 오래 사는 화면에서 죽은 id 가 계속 쌓인다.
     * 밖에서 볼 수 있는 신호는 "발화 뒤 언마운트해도 아무 일이 없다" 는 것이다.
     */
    it('이미 발화한 타이머는 언마운트 때 다시 건드리지 않는다', () => {
        const fn = vi.fn();
        const { result, unmount } = renderHook(() => useSafeTimeout());

        act(() => { result.current(fn, 100); });
        act(() => { vi.advanceTimersByTime(100); });
        expect(fn).toHaveBeenCalledTimes(1);

        unmount();
        act(() => { vi.advanceTimersByTime(1000); });
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it('리렌더돼도 같은 함수를 돌려준다 (의존성 배열에 넣어도 안전하다)', () => {
        const { result, rerender } = renderHook(() => useSafeTimeout());
        const first = result.current;

        rerender();

        expect(result.current).toBe(first);
    });
});
