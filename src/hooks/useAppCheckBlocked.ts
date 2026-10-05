import { useSyncExternalStore } from 'react';
import { subscribeAppCheckStatus, isAppCheckBlocked } from '../lib/appCheckStatus';

/**
 * 이 브라우저가 App Check 토큰을 받지 못해 서버 요청이 거부되는 상태인지 구독한다.
 *
 * 판정·배경은 `src/lib/appCheckStatus.ts` 에 있다. 토큰 발급이 다시 성공하면 자동으로 false 가 된다.
 */
export function useAppCheckBlocked(): boolean {
    return useSyncExternalStore(subscribeAppCheckStatus, isAppCheckBlocked, () => false);
}
