/**
 * PWA 설치 프롬프트 — 단일 저장소.
 *
 * `beforeinstallprompt` 는 페이지당 **한 번만** 발생한다. 그런데 `main.tsx` 는
 * Auth 상태를 확인한 뒤에야 React 를 마운트하므로(동적 import + `authReady` +
 * `onAuthStateChanged` — 네트워크에 따라 수백 ms~수 초), 그 사이에 이벤트가
 * 지나가면 **나중에 마운트되는 컴포넌트의 리스너는 영영 받지 못한다.**
 * 컴포넌트마다 각자 `window.addEventListener('beforeinstallprompt')` 를 걸면
 * 뜨고 안 뜨고가 타이밍에 좌우된다 — 설치 배너가 들쭉날쭉하던 원인이다.
 *
 * 그래서 캡처는 **진입점에서 딱 한 번**(`initInstallPromptCapture`) 하고,
 * 화면은 이 저장소를 구독한다. 구독 시점이 이벤트보다 늦어도 보관해 둔 값을
 * 그대로 받으므로 순서에 의존하지 않는다.
 *
 * 이 모듈은 의도적으로 **의존성이 없다** — `main.tsx` 경량 진입점에서 즉시
 * 평가되므로 무엇도 끌고 들어오면 안 된다(Analytics 전송은 화면 쪽 책임).
 */

type Listener = () => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
/** 캡처 중이면 해제 함수, 아니면 null — 중복 등록 방지도 이 값으로 판단한다. */
let detachCapture: (() => void) | null = null;

const listeners = new Set<Listener>();

function emit() {
    listeners.forEach(listener => listener());
}

/**
 * `beforeinstallprompt`/`appinstalled` 전역 캡처를 시작한다.
 *
 * 진입점(`main.tsx`)에서 **가능한 한 이른 시점에** 한 번 호출한다.
 * 여러 번 불려도 리스너는 한 번만 등록된다.
 */
export function initInstallPromptCapture(): void {
    if (detachCapture || typeof window === 'undefined') return;

    const onBeforeInstallPrompt = (event: BeforeInstallPromptEvent) => {
        // 크롬 기본 미니 인포바를 막고 앱의 커스텀 UI로 대체한다.
        // 대신 설치는 우리가 prompt() 를 불러 띄워야 한다(promptInstall).
        event.preventDefault();
        deferredPrompt = event;
        emit();
    };

    const onAppInstalled = () => {
        installed = true;
        deferredPrompt = null;
        emit();
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    detachCapture = () => {
        window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
        window.removeEventListener('appinstalled', onAppInstalled);
    };
}

/** 상태 변경 구독. 반환값을 호출하면 해제된다. */
export function subscribeInstallState(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** 설치 프롬프트를 띄울 수 있는 상태인가(= 이벤트를 받아 보관 중인가). */
export function canInstallSnapshot(): boolean {
    return deferredPrompt !== null;
}

/** 이 페이지에서 설치가 완료됐는가(`appinstalled` 수신). */
export function installedSnapshot(): boolean {
    return installed;
}

/**
 * 보관해 둔 프롬프트를 띄우고 사용자의 선택을 돌려준다.
 *
 * 보관된 이벤트가 없으면 `'unavailable'`. 프롬프트는 재사용할 수 없으므로
 * 한 번 띄우면(수락이든 거절이든) 버린다 — 거절 후 같은 이벤트로 다시 띄우면
 * 브라우저가 무시한다. 거절한 사용자는 다음 방문에서 새 이벤트를 받는다.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const prompt = deferredPrompt;
    if (!prompt) return 'unavailable';

    deferredPrompt = null;
    emit();

    try {
        await prompt.prompt();
        const { outcome } = await prompt.userChoice;
        return outcome;
    } catch {
        // 이미 소비된 프롬프트 등 — 화면을 깨뜨리지 않고 거절과 동일하게 처리한다.
        return 'dismissed';
    }
}

/**
 * 테스트 전용 — 모듈 상태를 초기화한다.
 *
 * window 리스너까지 반드시 떼야 한다. 안 떼면 테스트마다 등록이 쌓여
 * 이벤트 한 번에 emit 이 여러 번 돌고, 구독 호출 횟수 단정이 깨진다.
 */
export function __resetInstallStateForTest(): void {
    detachCapture?.();
    detachCapture = null;
    deferredPrompt = null;
    installed = false;
    listeners.clear();
}
