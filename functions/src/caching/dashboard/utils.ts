/**
 * 대시보드 통계 계산용 유틸리티 함수 모음
 */
import { durationMinutes } from "../../utils/hhmm";

/**
 * 활동기록 한 건의 분 단위 길이.
 *
 * `wrapPastMidnight: true` 는 **통합 전부터 이 경로만 갖고 있던 동작**이다 — 프론트의
 * `calculateDurationHours` 는 같은 입력에 0 을 준다. 그래서 역순 시각이 든 기록 하나가
 * 대시보드에는 시간으로, 월별 기록지에는 0 으로 잡힌다. 통계 값이 바뀌는 변경이라
 * 통합하면서 임의로 맞추지 않았다. 어느 쪽이 옳은지 정해지면 여기 플래그만 바꾼다.
 */
export function computeDuration(startTime: unknown, endTime: unknown): number {
    return durationMinutes(startTime, endTime, { wrapPastMidnight: true });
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
