/**
 * inviteCodeAge — 초대코드 발급 시각 표시 문구
 *
 * 초대코드에는 만료·회전 정책이 **없다**. 한 번 나간 코드는 무기한 유효하고, 퇴사자나
 * 단체 대화방에서 코드를 본 사람은 계속 그 기관에 가입할 수 있다(가입은 코드만 확인한다).
 * 자동 만료는 온보딩을 끊고 전 기관 재공지를 유발하는 제품 결정이라 아직 없다.
 *
 * 그 대신 **관리자가 코드의 나이를 보고 스스로 재발급을 판단**할 수 있게 한다. 그래서 이
 * 함수는 판정하지 않고 사실만 말한다 — "며칠 지나면 위험"이라는 임계값을 여기서 정하면
 * 정책이 없는데 정책이 있는 것처럼 보인다. 임계 경고는 만료 정책을 정할 때 함께 붙인다.
 *
 * 이 표시는 **관리자가 들여다볼 때만** 보인다. 재발급이 실제로 필요한 순간(직원이 나가는
 * 순간)에 먼저 말을 거는 쪽은 `inviteCodeRotation.ts` 다. 둘은 같은 문제의 다른 절반이다.
 *
 * 발급 시각은 서버(functions/src/utils/inviteCode.ts)만 쓴다. 2026-08-23 이전에 발급된
 * 코드에는 값이 없다 — 실제 발급 시각을 알 수 없어 backfill 하지 않았다.
 */

/** 상대 표기 경계 — 사람이 읽는 단위로만 끊는다. */
const DAY_MS = 24 * 60 * 60 * 1000;

function relativeAge(issuedAt: Date, now: Date): string {
    const days = Math.floor((now.getTime() - issuedAt.getTime()) / DAY_MS);
    // 서버·기기 시계 차이로 미래가 나올 수 있다 — 음수를 '-1일 전'으로 보여주지 않는다.
    if (days <= 0) return '오늘';
    if (days === 1) return '어제';
    if (days < 30) return `${days}일 전`;
    if (days < 365) return `${Math.floor(days / 30)}개월 전`;
    return `${Math.floor(days / 365)}년 전`;
}

/** 'YYYY.MM.DD' — 로컬 기준. toLocaleDateString 의 로케일 편차를 피해 직접 만든다. */
function formatYmd(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}.${m}.${d}`;
}

/**
 * 초대코드 발급 시각을 화면 문구로 만든다.
 *
 * @param issuedAt `organizations.inviteCodeIssuedAt` (없으면 2026-08-23 이전 발급)
 * @param now 테스트에서 고정하기 위한 기준 시각
 * @returns 예) '발급 2026.08.23 · 3일 전' / '발급일 미기록'
 */
export function formatInviteCodeIssuedAt(
    issuedAt: Date | null | undefined,
    now: Date = new Date()
): string {
    if (!(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime())) {
        return '발급일 미기록';
    }
    return `발급 ${formatYmd(issuedAt)} · ${relativeAge(issuedAt, now)}`;
}
