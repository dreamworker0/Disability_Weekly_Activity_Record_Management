import type { Theme } from '../store/useThemeStore';

/**
 * 로컬 테마 ↔ DB(users.theme) 동기화에서 이번에 할 일을 정한다 (순수 함수).
 *
 * `lastSynced` 는 이 기기가 DB 와 마지막으로 맞춘 값이다. 이것과 비교해야 변경이
 * **어느 쪽에서** 났는지 알 수 있다:
 *  - DB 값이 lastSynced 와 다르다 → 다른 기기/탭이 바꿨다 → 로컬에 반영(adopt)
 *  - 로컬 값이 lastSynced 와 다르다 → 이 기기에서 사용자가 바꿨다 → DB 에 저장(write)
 *
 * ⚠️ 예전 구현은 첫 동기화 이후 "로컬 ≠ DB 면 로컬로 DB 를 덮어쓴다"만 했다. 같은 계정으로
 * 테마가 다른 기기·탭 두 개가 열려 있으면 서로 덮어쓰는 핑퐁이 끝없이 돌아, 한 계정에서
 * 하루 7만 건 넘는 쓰기(와 같은 수의 접속기록)가 발생했다(2026-09). DB 쪽 변경을 먼저 받아들이면
 * 두 기기가 한 값으로 수렴한다.
 */
export interface ThemeSyncDecision {
    action: 'none' | 'adopt' | 'write';
    /** adopt 면 로컬에 넣을 값, write 면 DB 에 쓸 값 */
    theme: Theme;
    /** 이 결정 이후 이 기기가 DB 와 맞춘 것으로 볼 값 */
    nextLastSynced: Theme;
}

export function decideThemeSync(
    local: Theme,
    remote: Theme | undefined,
    lastSynced: Theme | null,
): ThemeSyncDecision {
    const remoteChanged = !!remote && remote !== lastSynced;
    if (remoteChanged) {
        // 첫 동기화 포함: DB 에 값이 있으면 DB 가 기준
        return remote === local
            ? { action: 'none', theme: remote, nextLastSynced: remote }
            : { action: 'adopt', theme: remote, nextLastSynced: remote };
    }
    if (local !== (lastSynced ?? remote)) {
        // 이 기기에서 바꿨거나, DB 에 값이 아직 없는 첫 동기화
        return { action: 'write', theme: local, nextLastSynced: local };
    }
    return { action: 'none', theme: local, nextLastSynced: local };
}
