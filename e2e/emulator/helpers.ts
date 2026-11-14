import type { Page } from '@playwright/test';
import { E2E_USERS } from './constants';

type Role = keyof typeof E2E_USERS;

interface E2EWindow {
    __E2E__?: {
        signIn: (email: string, password: string) => Promise<unknown>;
        signOut: () => Promise<void>;
    };
}

/**
 * 에뮬레이터 Auth로 시드 계정 로그인.
 * Google 팝업 대신 window.__E2E__ (에뮬레이터 모드 전용, src/lib/firebase.ts) 를 통해
 * signInWithEmailAndPassword 를 호출한다 — onAuthStateChanged 이후의
 * 실제 인증 파이프라인(useUserSync, Custom Claims, AuthGuard 라우팅)을 그대로 통과한다.
 */
export async function signInAs(page: Page, role: Role): Promise<void> {
    const { email, password } = E2E_USERS[role];
    await signInWithCredentials(page, email, password);

    // AuthGuard(requireGuest)가 역할별 대시보드로 보낼 때까지 대기
    await page.waitForURL(role === 'admin' ? /\/admin/ : /\/employee/, { timeout: 20000 });
}

/**
 * 임의 계정으로 에뮬레이터 로그인 (superAdmin 등 시드 계정 외 자격증명용).
 * 리다이렉트 대기는 호출자가 한다 — 역할별 도착지가 다르기 때문.
 *
 * 로그인 경로를 여기 하나로 모아 둔다: 스펙마다 이 로직을 복사하면 재시도 조건이 빠져
 * 병렬 실행에서 간헐 실패한다(실제로 refactor-smoke 가 그렇게 깨졌다).
 */
export async function signInWithCredentials(page: Page, email: string, password: string): Promise<void> {
    await page.goto('/login');

    // 재시도하는 두 가지 일시적 실패:
    //  - 로그인 도중 페이지가 리로드되어 evaluate 컨텍스트 파괴. 2026-11 까지의 실제 범인은 Vite 재최적화보다
    //    public/sw-purge.js 였다 — 첫 방문 브라우저마다 1초 뒤 무조건 새로고침했다(지금은 SW 가 제어할 때만).
    //    이 재시도는 리로드가 /login 에서 났을 때만 덮어 준다. 대시보드 도착 후의 리로드는 못 막으므로
    //    로그인 직후 evaluate 가 깨지면 재시도를 늘리지 말고 리로드 원인을 찾을 것(README '주의' 5).
    //  - 막 기동된 Auth 에뮬레이터에 병렬 워커가 몰리며 발생하는 auth/network-request-failed
    for (let attempt = 1; ; attempt++) {
        try {
            await page.waitForFunction(
                () => Boolean((window as E2EWindow).__E2E__),
                undefined,
                { timeout: 15000 }
            );
            await page.evaluate(
                async ({ email, password }) => {
                    // waitForFunction 을 통과한 뒤에도 리로드가 끼어들면 이 컨텍스트에는 __E2E__ 가 없다.
                    // 그대로 `!` 로 접근하면 TypeError 가 나서 아래 일시적 실패 판정을 빠져나가므로,
                    // 재시도 대상임이 분명한 메시지로 바꿔 던진다.
                    const e2e = (window as E2EWindow).__E2E__;
                    if (!e2e) throw new Error('E2E_BRIDGE_NOT_READY');
                    await e2e.signIn(email, password);
                },
                { email, password }
            );
            break;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const transient =
                msg.includes('Execution context was destroyed') ||
                msg.includes('auth/network-request-failed') ||
                // 페이지가 리로드된 직후(위 주석 참고)
                msg.includes('E2E_BRIDGE_NOT_READY');
            if (attempt < 3 && transient) {
                // 백오프는 페이지 상태와 무관하므로 page.waitForTimeout 대신 표준 지연을 쓴다
                // (goto 실패 직후에도 안전).
                await new Promise((resolve) => setTimeout(resolve, 1000));
                continue;
            }
            throw err;
        }
    }
}

/**
 * signInAs 직후 인앱 리다이렉트와 겹쳐 발생하는 goto 실패를 재시도로 흡수한다.
 * 경합 형태가 두 가지다: net::ERR_ABORTED, 그리고 로그인 후 역할 대시보드 리다이렉트가
 * 끼어드는 "is interrupted by another navigation".
 */
export async function gotoWithRetry(page: Page, path: string): Promise<void> {
    for (let i = 1; ; i++) {
        try {
            await page.goto(path);
            return;
        } catch (e) {
            if (i < 3 && /ERR_ABORTED|interrupted by another navigation/.test(String(e))) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
                continue;
            }
            throw e;
        }
    }
}

/** 현재 페이지 컨텍스트에서 로그아웃 */
export async function signOut(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await (window as E2EWindow).__E2E__!.signOut();
    });
}
