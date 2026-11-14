import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

// public/sw-purge.js 는 index.html 이 모든 방문자에게 싣는 비모듈 스크립트다.
// 처음 온 브라우저마다 무조건 새로고침하던 버그(인증 E2E 간헐 실패의 원인)가 돌아오지 않게 지킨다.
const SRC = readFileSync(resolve(__dirname, '../../public/sw-purge.js'), 'utf8');

function runPurge({ controlled, stored }: { controlled: boolean; stored?: string }) {
    const store = new Map<string, string>(stored ? [['sw_purge_v', stored]] : []);
    const localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
    };
    const unregister = vi.fn();
    const navigator = {
        serviceWorker: {
            controller: controlled ? {} : null,
            getRegistrations: () => Promise.resolve([{ unregister }]),
        },
    };
    const location = { reload: vi.fn() };
    const timers: Array<() => void> = [];
    const setTimeout = (cb: () => void) => { timers.push(cb); };

    const run = new Function('window', 'navigator', 'location', 'localStorage', 'indexedDB', 'setTimeout', SRC);
    run({}, navigator, location, localStorage, undefined, setTimeout);
    timers.forEach((cb) => cb());

    return { reload: location.reload, store };
}

describe('public/sw-purge.js', () => {
    it('서비스워커가 제어하지 않는 첫 방문에서는 새로고침하지 않는다', () => {
        const { reload, store } = runPurge({ controlled: false });
        expect(reload).not.toHaveBeenCalled();
        expect(store.get('sw_purge_v')).toBe('4');
    });

    it('옛 서비스워커가 제공한 페이지면 퍼지 후 새로고침한다', () => {
        const { reload } = runPurge({ controlled: true });
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('이미 퍼지한 브라우저는 아무것도 하지 않는다', () => {
        const { reload } = runPurge({ controlled: true, stored: '4' });
        expect(reload).not.toHaveBeenCalled();
    });
});
