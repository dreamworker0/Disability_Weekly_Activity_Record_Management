import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    initInstallPromptCapture,
    subscribeInstallState,
    canInstallSnapshot,
    installedSnapshot,
    promptInstall,
    __resetInstallStateForTest,
} from '@/lib/pwaInstall';

/** beforeinstallprompt 를 흉내 낸다 — jsdom 에는 이 이벤트 타입이 없다. */
function fireBeforeInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
    // cancelable: 실제 beforeinstallprompt 와 동일하게 — 이게 없으면 preventDefault 가
    // 무시돼 defaultPrevented 가 false 로 남는다(jsdom 기본값은 cancelable: false).
    const event = new Event('beforeinstallprompt', { cancelable: true }) as unknown as BeforeInstallPromptEvent & {
        prompt: ReturnType<typeof vi.fn>;
    };
    Object.assign(event, {
        platforms: ['web'],
        userChoice: Promise.resolve({ outcome, platform: 'web' }),
        prompt: vi.fn().mockResolvedValue(undefined),
    });
    window.dispatchEvent(event);
    return event;
}

describe('pwaInstall — 설치 프롬프트 저장소', () => {
    beforeEach(() => {
        __resetInstallStateForTest();
        initInstallPromptCapture();
    });

    it('이벤트를 받으면 설치 가능 상태가 된다', () => {
        expect(canInstallSnapshot()).toBe(false);
        fireBeforeInstallPrompt();
        expect(canInstallSnapshot()).toBe(true);
    });

    it('브라우저 기본 배너를 막기 위해 preventDefault 를 호출한다', () => {
        const event = fireBeforeInstallPrompt();
        expect(event.defaultPrevented).toBe(true);
    });

    // ⭐ 이 저장소의 존재 이유: 이벤트는 페이지당 한 번뿐인데 React 마운트는
    //    Auth 확인 뒤라 늦다. 구독이 늦어도 이미 지나간 이벤트를 받아야 한다.
    it('이벤트가 구독보다 먼저 와도 나중에 구독한 쪽이 상태를 읽을 수 있다', () => {
        fireBeforeInstallPrompt();

        const listener = vi.fn();
        subscribeInstallState(listener);

        expect(canInstallSnapshot()).toBe(true);
    });

    it('상태가 바뀌면 구독자에게 알린다', () => {
        const listener = vi.fn();
        subscribeInstallState(listener);

        fireBeforeInstallPrompt();
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('구독을 해제하면 더 이상 알리지 않는다', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeInstallState(listener);
        unsubscribe();

        fireBeforeInstallPrompt();
        expect(listener).not.toHaveBeenCalled();
    });

    it('여러 번 init 해도 리스너는 한 번만 등록된다', () => {
        initInstallPromptCapture();
        initInstallPromptCapture();

        const listener = vi.fn();
        subscribeInstallState(listener);
        fireBeforeInstallPrompt();

        expect(listener).toHaveBeenCalledTimes(1);
    });

    describe('promptInstall', () => {
        it('보관된 프롬프트가 없으면 unavailable 이다', async () => {
            await expect(promptInstall()).resolves.toBe('unavailable');
        });

        it('사용자가 수락하면 accepted 를 돌려준다', async () => {
            const event = fireBeforeInstallPrompt('accepted');

            await expect(promptInstall()).resolves.toBe('accepted');
            expect(event.prompt).toHaveBeenCalled();
        });

        it('사용자가 거절하면 dismissed 를 돌려준다', async () => {
            fireBeforeInstallPrompt('dismissed');
            await expect(promptInstall()).resolves.toBe('dismissed');
        });

        // 브라우저는 소비된 프롬프트의 재사용을 무시한다 — 남겨두면 배너가
        // 눌러도 아무 일 없는 상태로 계속 떠 있게 된다.
        it('한 번 띄운 프롬프트는 버린다', async () => {
            fireBeforeInstallPrompt();
            await promptInstall();

            expect(canInstallSnapshot()).toBe(false);
            await expect(promptInstall()).resolves.toBe('unavailable');
        });

        it('prompt() 가 던져도 화면을 깨뜨리지 않는다', async () => {
            const event = fireBeforeInstallPrompt();
            (event.prompt as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('already used'));

            await expect(promptInstall()).resolves.toBe('dismissed');
        });
    });

    describe('appinstalled', () => {
        it('설치가 끝나면 installed 가 되고 프롬프트는 비워진다', () => {
            fireBeforeInstallPrompt();
            window.dispatchEvent(new Event('appinstalled'));

            expect(installedSnapshot()).toBe(true);
            expect(canInstallSnapshot()).toBe(false);
        });

        it('설치 완료도 구독자에게 알린다', () => {
            const listener = vi.fn();
            subscribeInstallState(listener);

            window.dispatchEvent(new Event('appinstalled'));
            expect(listener).toHaveBeenCalledTimes(1);
        });
    });
});
