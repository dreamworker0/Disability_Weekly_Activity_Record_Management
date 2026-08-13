/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface Navigator {
    standalone?: boolean;
}

interface BeforeInstallPromptEvent extends Event {
    readonly platforms: Array<string>;
    readonly userChoice: Promise<{
        outcome: 'accepted' | 'dismissed';
        platform: string;
    }>;
    prompt(): Promise<void>;
}

interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
}

// window.deferredPrompt 전역은 제거됐다 — 설치 프롬프트는 src/lib/pwaInstall.ts 가
// 단독으로 보관하고 usePwaInstall() 로 구독한다. 전역에 다시 얹지 말 것.
