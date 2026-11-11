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
