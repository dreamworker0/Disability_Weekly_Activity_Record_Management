import { useSyncExternalStore } from 'react';
import {
    subscribeInstallState,
    canInstallSnapshot,
    installedSnapshot,
    promptInstall,
} from '../lib/pwaInstall';

/**
 * PWA 설치 프롬프트 상태를 구독한다.
 *
 * `beforeinstallprompt` 캡처는 진입점에서 이미 끝나 있고(`src/lib/pwaInstall.ts`),
 * 이 훅은 그 저장소를 읽기만 한다. 마운트가 이벤트보다 늦어도 보관된 값을
 * 받으므로 "배너가 뜰 때도 있고 안 뜰 때도 있는" 문제가 생기지 않는다.
 */
export function usePwaInstall() {
    const canInstall = useSyncExternalStore(subscribeInstallState, canInstallSnapshot, () => false);
    const installed = useSyncExternalStore(subscribeInstallState, installedSnapshot, () => false);

    // promptInstall 은 모듈 함수라 렌더마다 참조가 바뀌지 않는다(메모이제이션 불필요).
    return { canInstall, installed, promptInstall };
}
