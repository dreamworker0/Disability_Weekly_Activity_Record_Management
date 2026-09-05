import { useState, useCallback } from 'react';
import { resolveExclusionSettings } from '../../lib/utils/workingDayUtils';
import type { ScheduleSetting } from '../../types/scheduleSetting';

/**
 * 주말·공휴일 제외 설정이 **어디서 오는지**를 한 곳에 모은다.
 *
 * 출처가 둘이라 뭉쳐 둘 값어치가 있다:
 *  1. `scheduleSettings` — 월별 이력. 기관이 도중에 토요일 운영을 시작하면 그 달부터만
 *     바뀌어야 하므로 단일 플래그로는 표현할 수 없다.
 *  2. `legacyExclusion` — 이력이 없는 기관을 위한 기관 문서의 평면 필드 폴백.
 *
 * 둘을 따로 들고 다니면 폴백을 빠뜨린 호출부가 생기고, 그러면 **이력이 없는 기관에서
 * 주말이 갑자기 근무일로 보인다** — 아무 에러 없이 달력만 달라진다.
 * ([ADR-0011](../../../docs/decisions/0011-weekend-exclusion-single-source.md))
 *
 * 상태 자체는 여기가 소유하고, 채우는 것은 호출부의 조회 로직이다(setter 를 내보낸다).
 */
export function useExclusionSettings() {
    const [scheduleSettings, setScheduleSettings] = useState<ScheduleSetting[]>([]);
    // 이력이 없는 기관을 위한 폴백 — 기관 문서의 레거시 평면 필드
    const [legacyExclusion, setLegacyExclusion] = useState<{ excludeWeekends?: boolean; excludeHolidays?: boolean }>({});

    // 월별 이력이 우선, 없으면 기관 문서 폴백.
    const resolveExclusion = useCallback(
        (yearMonth: string) => resolveExclusionSettings(scheduleSettings, yearMonth, legacyExclusion),
        [scheduleSettings, legacyExclusion],
    );

    return { scheduleSettings, setScheduleSettings, legacyExclusion, setLegacyExclusion, resolveExclusion };
}
