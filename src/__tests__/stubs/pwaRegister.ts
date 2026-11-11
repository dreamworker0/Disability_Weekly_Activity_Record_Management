/**
 * `virtual:pwa-register` 테스트용 대체 모듈 (vitest.config.js alias).
 * 실제 모듈은 vite-plugin-pwa 가 빌드 때 만든다. 동작이 필요한 테스트는 vi.mock 으로 덮어쓴다.
 */
export function registerSW(): (reloadPage?: boolean) => Promise<void> {
    return async () => undefined;
}
