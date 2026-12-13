/**
 * 초대 링크(`?code=XXXXXX`)로 받은 초대코드를 로그인 전후로 잠깐 보관한다.
 *
 * sessionStorage 를 쓴다 — 창(탭)을 닫으면 지워진다. 예전에는 localStorage 에 두어 공용 PC 에서
 * 다음 사람이 그 기관 초대코드를 볼 수 있었다(보안 점검 18번). 예전 값은 읽을 때 옮겨 담고 지운다.
 */
const KEY = 'pendingInviteCode';

function normalize(raw: string | null): string {
    return (raw ?? '').replace(/\s/g, '').toUpperCase().slice(0, 6);
}

export function savePendingInviteCode(raw: string): void {
    const code = normalize(raw);
    if (!code) return;
    try {
        sessionStorage.setItem(KEY, code);
        localStorage.removeItem(KEY);
    } catch {
        // 저장소를 못 쓰는 환경(사생활 보호 모드 등) — 사용자가 직접 입력하면 된다
    }
}

export function getPendingInviteCode(): string {
    try {
        const legacy = localStorage.getItem(KEY);
        if (legacy) {
            localStorage.removeItem(KEY);
            sessionStorage.setItem(KEY, normalize(legacy));
        }
        return normalize(sessionStorage.getItem(KEY));
    } catch {
        return '';
    }
}

export function clearPendingInviteCode(): void {
    try {
        sessionStorage.removeItem(KEY);
        localStorage.removeItem(KEY);
    } catch {
        // no-op
    }
}
