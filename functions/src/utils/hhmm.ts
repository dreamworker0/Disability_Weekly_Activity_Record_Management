// ⚠️ 이 파일은 생성된 사본입니다 — 직접 고치지 마세요. 다음 빌드가 덮어씁니다.
// 정본: src/lib/hhmm.ts
// 복사: functions/prebuild → scripts/copy-shared-to-functions.mjs
/**
 * "HH:mm" 시각 문자열 파싱과 구간 길이 계산의 **정본**.
 *
 * 왜 한 곳에 모으는가 — 같은 계산이 프론트 3곳·functions 1곳에 따로 있었고, 그중
 * functions 쪽 하나만 자정을 넘는 구간(`end < start`)에 1440분을 더했다. 그래서 똑같은
 * 활동기록 하나가 **대시보드 통계에는 시간으로, 월별 기록지에는 0으로 잡혔다.**
 *
 * 2026-09-05 에 **0 으로 통일**했다. 주간활동 서비스는 자정을 넘지 않으므로 역순 시각은
 * 사실상 입력 오타이고, 1440분을 더하면 오타 하나가 20시간짜리 활동으로 부풀어 통계를
 * 왜곡한다. 0 은 그 사실을 총계에서 숨기지 않는다.
 * ([ADR-0019](../../docs/decisions/0019-midnight-crossover-counts-as-zero.md))
 *
 * ⚠️ 이 파일은 functions 로 복사된다(`scripts/shared-files.mjs`). 사본을 직접 고치지 말 것 —
 * `npm run check:shared-drift` 가 실패시킨다. 그래서 여기엔 **런타임 의존성을 두지 않는다**
 * (date-fns 도 쓰지 않는다: functions 에는 없다).
 */

/**
 * "HH:mm" → 자정부터의 분. 형식이 어긋나면 null (호출자가 실패를 골라 다루게 한다).
 *
 * 초는 있어도 받고 버린다 — 통합 전 functions 쪽 구현이 `split(":")` 이라 "09:00:00" 을
 * 받아들였다. 저장 경로가 그런 값을 만들진 않지만, 좁히는 쪽이 통계를 조용히 0 으로
 * 바꿀 수 있어 관용을 유지한다.
 */
export function parseHHmm(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (!Number.isInteger(h) || !Number.isInteger(min)) return null;
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
}

/**
 * 두 "HH:mm" 사이의 분. 파싱 실패·역순·같은 시각·24시간 이상이면 0.
 *
 * **역순(`end <= start`)은 0 이다.** 자정을 넘긴 것으로 보고 1440분을 더하지 않는다 —
 * 위 파일 주석과 ADR-0019 참고.
 *
 * 0 을 돌려주는 것은 "구간 없음"이지 "계산 실패"가 아니다 — 두 경우를 구분해야 한다면
 * `parseHHmm` 을 직접 쓴다.
 */
export function durationMinutes(start: unknown, end: unknown): number {
    const s = parseHHmm(start);
    const e = parseHHmm(end);
    if (s === null || e === null) return 0;

    const dur = e - s;
    if (dur <= 0 || dur >= 1440) return 0;
    return dur;
}

/** 분 → "HH:mm". 24시를 넘기면 되돌려 감는다(`formatHHmm(1470) === '00:30'`). */
export function formatHHmm(minutes: number): string {
    const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
    const h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
