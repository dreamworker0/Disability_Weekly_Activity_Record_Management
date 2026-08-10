/**
 * useNewReleaseNotice — 로그인 사용자에게 안 본 업데이트 소식이 있는지 판단한다.
 *
 * 업데이트 소식(/release-notes)은 비로그인 화면에서만 닿아 있어, 정작 매일 앱을
 * 쓰는 사람은 볼 일이 없었다. 이 훅이 "마지막으로 확인한 날짜"를 계정에 기록해
 * 헤더 배지의 표시 여부를 정한다.
 *
 * 확인 여부는 localStorage 가 아니라 `users/{uid}.lastSeenReleaseDate` 에 둔다 —
 * 기기별로 저장하면 폰과 PC 에서 같은 소식이 두 번 뜬다.
 */
import { useCallback, useMemo, useState } from 'react';
import { useAuth } from './useAuth';
import { updateUser } from '../lib/firestore/users';
import { LATEST_RELEASE_DATE } from '../lib/releaseNotesMeta';
import { logger } from '../lib/logger';

interface Result {
    /** 안 본 소식이 있는가 (배지 표시 여부) */
    hasUnseen: boolean;
    /** 소식을 확인 처리한다. 실패해도 화면 흐름을 막지 않는다. */
    markSeen: () => Promise<void>;
}

export function useNewReleaseNotice(): Result {
    const { userData } = useAuth();
    const uid = userData?.id;
    const lastSeen = userData?.lastSeenReleaseDate;

    // 저장이 끝나기 전에 배지를 즉시 끄기 위한 로컬 상태.
    // (userData 는 onSnapshot 으로 돌아오므로 한 박자 늦다)
    const [seenLocally, setSeenLocally] = useState(false);

    const hasUnseen = useMemo(() => {
        if (!uid || seenLocally) return false;
        // 한 번도 본 적 없는 사용자에게 곧바로 배지를 띄우면, 신규 가입자가
        // 가입하자마자 "새 소식"을 보게 된다. 그래도 최신 내용을 안내하는 것이
        // 손해는 아니므로 표시한다 — 한 번 누르면 사라진다.
        if (!lastSeen) return true;
        return lastSeen < LATEST_RELEASE_DATE;
    }, [uid, lastSeen, seenLocally]);

    const markSeen = useCallback(async () => {
        setSeenLocally(true);
        if (!uid || lastSeen === LATEST_RELEASE_DATE) return;
        try {
            await updateUser(uid, { lastSeenReleaseDate: LATEST_RELEASE_DATE });
        } catch (err) {
            // 확인 표시 저장 실패는 사용자가 할 수 있는 일이 없다 — 다음 접속에
            // 배지가 다시 뜰 뿐이므로 토스트로 방해하지 않고 로그만 남긴다.
            logger.error('[ReleaseNotice] 확인 표시 저장 실패:', err);
        }
    }, [uid, lastSeen]);

    return { hasUnseen, markSeen };
}
