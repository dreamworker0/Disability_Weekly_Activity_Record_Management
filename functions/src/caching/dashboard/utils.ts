/**
 * 대시보드 통계 계산용 유틸리티 함수 모음
 */
import { durationMinutes } from "../../utils/hhmm";

/**
 * 활동기록 한 건의 분 단위 길이.
 *
 * 2026-09-05 이전에는 이 경로만 역순 시각(`end < start`)에 1440분을 더해, 같은 기록이
 * 대시보드에는 시간으로 월별 기록지에는 0 으로 잡혔다. 지금은 프론트와 같은 규칙
 * (역순 = 0)을 쓴다 — 주간활동 서비스는 자정을 넘지 않으므로 역순은 입력 오타다.
 * ([ADR-0019](../../../../docs/decisions/0019-midnight-crossover-counts-as-zero.md))
 *
 * ⚠️ 이 값이 대시보드 통계의 활동시간 합계를 만든다. 바꾸면 숫자가 바뀐다.
 */
export function computeDuration(startTime: unknown, endTime: unknown): number {
    return durationMinutes(startTime, endTime);
}

export function toDate(ts: unknown): Date | null {
    if (!ts) return null;
    if (typeof (ts as { toDate?: unknown }).toDate === "function") {
        return (ts as { toDate: () => Date }).toDate();
    }
    if (ts instanceof Date) return ts;
    const d = new Date(ts as string | number);
    return isNaN(d.getTime()) ? null : d;
}
