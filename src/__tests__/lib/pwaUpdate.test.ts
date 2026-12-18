/**
 * applyUpdateAndReload — 대기 중인 새 SW 를 활성화한 **뒤에** 새로고침한다.
 * 그냥 새로고침하면 예전 SW 가 예전 index.html 을 내줘 같은 오류가 반복된다(VoucherUploadModal).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { applyUpdateAndReload } from '../../lib/pwaUpdate';

const reload = vi.fn();
let controllerChange: (() => void) | undefined;

function stubServiceWorker(reg: Partial<ServiceWorkerRegistration> | undefined) {
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: vi.fn(async () => reg),
            addEventListener: vi.fn((type: string, cb: () => void) => {
                if (type === 'controllerchange') controllerChange = cb;
            }),
        },
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    controllerChange = undefined;
    vi.stubGlobal('location', { ...window.location, reload });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe('applyUpdateAndReload', () => {
    it('대기 중인 SW 가 있으면 SKIP_WAITING 을 보내고, 활성화(controllerchange)된 뒤에 새로고침한다', async () => {
        const waiting = { postMessage: vi.fn() };
        stubServiceWorker({ waiting: waiting as unknown as ServiceWorker, update: vi.fn() });

        await applyUpdateAndReload();

        expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
        expect(reload).not.toHaveBeenCalled();
        controllerChange?.();
        expect(reload).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(20_000);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('대기 중인 SW 가 없으면 새 SW 를 찾아 보고, 그래도 없으면 그냥 새로고침한다', async () => {
        const update = vi.fn(async () => undefined);
        stubServiceWorker({ waiting: null, installing: null, update } as unknown as Partial<ServiceWorkerRegistration>);

        await applyUpdateAndReload();

        expect(update).toHaveBeenCalled();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('활성화 신호가 오지 않아도 제한 시간이 지나면 새로고침한다', async () => {
        stubServiceWorker({ waiting: { postMessage: vi.fn() } as unknown as ServiceWorker, update: vi.fn() });

        await applyUpdateAndReload(5_000);
        vi.advanceTimersByTime(5_000);

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('서비스워커가 없는 브라우저는 바로 새로고침한다', async () => {
        await applyUpdateAndReload();
        expect(reload).toHaveBeenCalledTimes(1);
    });
});
