/**
 * pwaUpdate — 서비스워커 교체 신호를 React 밖(main.tsx)에서 안(UpdatePrompt)으로 전달한다.
 *
 * main.tsx 는 React 를 마운트하기 전부터 `controllerchange` 를 들어야 한다(이벤트를 놓치지 않도록).
 * 예전에는 그 자리에서 바로 `location.reload()` 했는데, 다른 탭이 새 버전을 적용해도 이 탭이
 * 새로고침돼 **작성 중인 내용이 사라질 수 있었다.** 이제 이벤트만 보내고, 화면(UpdatePrompt)이
 * 새로고침이 필요하다고 안내한다. 이 탭에서 [새로고침]을 누른 경우는 vite-plugin-pwa 가 직접 새로고침한다.
 */
export const SW_CONTROLLER_CHANGED_EVENT = 'pwa:controller-changed';

/** main.tsx 에서 한 번 부른다 — controllerchange 를 window 이벤트로 바꿔 보낸다 */
export function forwardServiceWorkerControllerChange(): void {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.dispatchEvent(new Event(SW_CONTROLLER_CHANGED_EVENT));
    });
}

/** 새 SW 설치·활성화를 기다리는 최대 시간. 넘기면 그냥 새로고침한다(아무것도 못 하는 것보다 낫다). */
const SW_APPLY_TIMEOUT_MS = 10_000;

function waitForInstalled(worker: ServiceWorker, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
        if (worker.state !== 'installing') return resolve();
        const timer = setTimeout(resolve, timeoutMs);
        worker.addEventListener('statechange', () => {
            if (worker.state !== 'installing') {
                clearTimeout(timer);
                resolve();
            }
        });
    });
}

/**
 * 새 버전을 **지금 이 탭에 적용하고** 새로고침한다 — 배포 전 화면이라 새 파일이 꼭 필요할 때 쓴다.
 *
 * 그냥 `location.reload()` 하면 안 되는 이유: registerType 'prompt' 라 새 SW 는 사용자가 누를 때까지
 * '대기' 상태이고, 그동안 새로고침은 **예전 SW 가 예전 프리캐시 index.html** 로 처리한다. 화면은 그대로
 * 예전 해시의 청크를 찾아 같은 오류가 반복된다. 그래서 새 SW 를 찾아(update) 설치를 기다리고,
 * SKIP_WAITING(src/sw.ts)으로 활성화된 뒤(controllerchange) 새로고침한다 — UpdatePrompt 의
 * [새로고침]과 같은 순서다. SW 가 없거나 새 SW 가 없으면 그냥 새로고침한다.
 */
export async function applyUpdateAndReload(timeoutMs = SW_APPLY_TIMEOUT_MS): Promise<void> {
    const reload = () => window.location.reload();
    if (!('serviceWorker' in navigator)) return reload();
    try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) return reload();
        if (!reg.waiting) {
            await reg.update().catch(() => undefined);
            if (reg.installing) await waitForInstalled(reg.installing, timeoutMs);
        }
        const waiting = reg.waiting;
        if (!waiting) return reload();

        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            reload();
        };
        navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
        setTimeout(finish, timeoutMs);
        waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch {
        reload();
    }
}
