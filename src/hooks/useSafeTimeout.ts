import { useCallback, useEffect, useRef } from 'react';

/**
 * useSafeTimeout — 언마운트 때 스스로 취소되는 `setTimeout`.
 *
 * ## 왜 필요한가
 *
 * 훅 안에서 `setTimeout(() => setX(...), ms)` 를 정리 없이 걸면, 컴포넌트가 `ms` 안에
 * 사라져도 타이머는 살아남아 **없어진 트리에 setState** 를 건다.
 *
 * 이 저장소는 이 부류를 이미 한 번 겪었다 — `auth/useUserSync.ts` 의 주석이 그 기록이다
 * ("좀비 타이머가 만료되며 옛 사용자로 재구독해 권한 에러가 무한 반복된다"). 그때는 그
 * 한 곳만 고쳤고, 같은 모양이 다섯 파일에 그대로 남아 있었다.
 *
 * ## 무엇이 이걸 드러냈나
 *
 * 2026-09-13 CI 에서 **테스트 1,393건이 전부 통과한 뒤** 실행이 실패했다:
 *
 * ```
 * ReferenceError: window is not defined
 *  ❯ dispatchSetState (react-dom)
 *  ❯ Timeout._onTimeout src/hooks/useActivityRecordModal.ts:416
 * ```
 *
 * 테스트가 끝나 jsdom 이 정리된 뒤 150ms 타이머가 뒤늦게 발화해 React 가 `window` 를
 * 찾다가 터진 것이다. vitest 4 는 이 에러를 삼켰고 **vitest 5 가 잡아내면서** 보이게
 * 됐다(버그를 만든 게 아니라 드러낸 것). 타이머 발화와 정리 사이의 경쟁이라 간헐적으로
 * 터지고, master 푸시가 곧 배포인 이 저장소에서는 **배포 파이프라인이 무작위로 빨강**이
 * 된다는 뜻이다.
 *
 * ## 쓰는 법
 *
 * ```ts
 * const setSafeTimeout = useSafeTimeout();
 * setSafeTimeout(() => setCopied(false), 2000);
 * ```
 *
 * 반환값은 타이머 id 라 개별 취소도 가능하지만, 대부분은 언마운트 자동 취소면 충분하다.
 * 이미 정리 코드를 갖춘 곳(`useAuth` 의 `clearTimeout`, `useDebouncedMonthEffect`,
 * `useUserSync` 의 Set)은 그대로 두었다 — 동작하는 것을 굳이 갈아 끼우지 않는다.
 */
export function useSafeTimeout() {
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

    useEffect(() => {
        // ref.current 를 정리 시점에 읽으면 그때의 값이 달라질 수 있다 — 지금 값을 잡아 둔다.
        const pending = timers.current;
        return () => {
            for (const id of pending) clearTimeout(id);
            pending.clear();
        };
    }, []);

    return useCallback((fn: () => void, ms: number) => {
        const id = setTimeout(() => {
            // 이미 발화한 타이머는 목록에서 빼 둔다 — 안 그러면 오래 사는 화면에서
            // 죽은 id 가 계속 쌓인다.
            timers.current.delete(id);
            fn();
        }, ms);
        timers.current.add(id);
        return id;
    }, []);
}
