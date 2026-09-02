/**
 * useTemplateDrafts — 하루 계획틀 배정의 **초안** 상태.
 *
 * `useClassMatchingManager` 에서 떼어낸 조각이다. 계획틀 배정은 반 배정과 다른 컬렉션
 * (`beneficiaryMonthlyActivities`)에 저장되지만, 사용자에게는 **상단 '저장' 버튼 하나**로
 * 보여야 한다("저장 개념을 둘로 나누지 않는다"). 그래서 화면 조작은 전부 초안 맵에
 * 쌓아 두고, 커밋은 본 훅의 `commitAll` 이 한다 — 이 훅은 저장하지 않는다.
 *
 * ## 초안 맵의 규칙
 * `{ beneficiaryId: templateId }` 이고 `''` 는 "미지정으로 되돌림" 이다.
 * **저장값과 같아지면 키를 지운다**(`putDraft`) — 그래야 `isDirty` 가 정확히 유지된다.
 * 값을 되돌렸는데 미저장 표시가 남는 것을 막는 장치다.
 *
 * ⚠️ 자동 이월을 하지 않는다. 전월 계획틀은 **명시적 버튼**(`carryOverTemplatesFromPrevMonth`)
 *    으로만 채운다 — 자동으로 하면 ① 매 월 조회가 늘고 ② 그 사이 삭제된 계획틀 id 가
 *    조용히 들어오며 ③ 화면에는 보이는데 저장은 안 된 상태가 생긴다.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { getBeneficiaryMonthlyActivitiesByMonth } from '../../lib/firestore/beneficiaryMonthlyActivities';
import { getPrevYearMonth } from '../../lib/dateUtils';
import { logger } from '../../lib/logger';
import type { ClassMatching } from '../../types/classMatching';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';

/** 전월 승계 결과 — 호출부가 토스트 문구를 만드는 데 쓴다 */
export interface CarryOverTemplatesResult {
    /** 실제로 채운 인원 */
    filled: number;
    /** 전월 계획틀이 삭제돼 제외된 인원 */
    skippedDeleted: number;
    /** 전월에 계획틀이 지정돼 있던 인원 */
    prevCount: number;
}

interface Params {
    /** 반 배정 현황 — 계획틀 대상은 **반에 배정된 이용자**뿐이다 */
    matchings: ClassMatching[];
    /** 이 달의 저장된 배정 (초안 반영 전) */
    monthlyActivities: BeneficiaryMonthlyActivity[];
    /** 유효한 계획틀 목록 — 전월 승계 시 삭제된 id 를 걸러내는 데 쓴다 */
    templates: DailyPlanTemplate[];
    /** 소속 기관. 로그인 직후·기관 미배정 상태에서는 없을 수 있어 null 도 받는다 */
    orgId: string | null | undefined;
    yearMonth: string;
}

export function useTemplateDrafts({ matchings, monthlyActivities, templates, orgId, yearMonth }: Params) {
    const [templateDrafts, setTemplateDrafts] = useState<Record<string, string>>({});
    const [carryingOver, setCarryingOver] = useState(false);

    // 비동기 작업(전월 승계)이 await 후에도 **최신** 초안을 볼 수 있게 하는 거울.
    // 클로저에 잡힌 templateDrafts 는 그 사이 사용자가 고른 값을 반영하지 못한다.
    const templateDraftsRef = useRef(templateDrafts);
    templateDraftsRef.current = templateDrafts;

    /** Firestore에 저장돼 있는 계획틀 (초안 반영 전) */
    const savedTemplateIdMap = useMemo(
        () => new Map(monthlyActivities.map(a => [a.beneficiaryId, a.dailyPlanTemplateId ?? ''])),
        [monthlyActivities]
    );

    /** 화면에 표시할 계획틀 — 초안이 있으면 초안, 없으면 저장값 */
    const getTemplateId = useCallback(
        (beneficiaryId: string): string =>
            templateDrafts[beneficiaryId] ?? savedTemplateIdMap.get(beneficiaryId) ?? '',
        [templateDrafts, savedTemplateIdMap]
    );

    /** 미저장 초안 여부 (칩에 미저장 표시를 띄우기 위함) */
    const isTemplateDraft = useCallback(
        (beneficiaryId: string): boolean => templateDrafts[beneficiaryId] !== undefined,
        [templateDrafts]
    );

    /**
     * 초안 맵을 갱신한다. 저장값과 같아지면 초안에서 빼서 isDirty가 정확히 유지되게 한다.
     * useCallback 으로 참조를 고정해 두어야 이 함수를 쓰는 콜백들이 deps 를 정직하게 적을 수 있다
     * (매 렌더 새 함수면 exhaustive-deps 를 disable 로 가려야 하고, 그러면 진짜 누락도 함께 가려진다).
     */
    const putDraft = useCallback(
        (drafts: Record<string, string>, beneficiaryId: string, templateId: string) => {
            if (templateId === (savedTemplateIdMap.get(beneficiaryId) ?? '')) delete drafts[beneficiaryId];
            else drafts[beneficiaryId] = templateId;
        },
        [savedTemplateIdMap]
    );

    const setBeneficiaryTemplate = useCallback((beneficiaryId: string, templateId: string) => {
        setTemplateDrafts(prev => {
            const next = { ...prev };
            putDraft(next, beneficiaryId, templateId);
            return next;
        });
    }, [putDraft]);

    /**
     * 반 전체에 계획틀을 적용한다.
     * @param fillEmptyOnly true면 아직 미지정인 멤버만 채운다(기존 지정은 보존).
     * @returns 실제로 값이 바뀐 인원 수
     */
    const applyTemplateToGroup = useCallback(
        (group: string, templateId: string, fillEmptyOnly: boolean): number => {
            // 대상은 setState 콜백 밖에서 확정한다 — 콜백은 StrictMode에서 두 번 실행될 수 있어
            // 그 안에서 카운트를 누적하면 값이 부풀려진다.
            const targetIds = matchings
                .filter(m => m.group === group)
                .map(m => m.beneficiaryId)
                .filter(id => {
                    const current = templateDrafts[id] ?? savedTemplateIdMap.get(id) ?? '';
                    if (fillEmptyOnly && current) return false;
                    return current !== templateId;
                });
            if (targetIds.length === 0) return 0;
            setTemplateDrafts(prev => {
                const next = { ...prev };
                targetIds.forEach(id => putDraft(next, id, templateId));
                return next;
            });
            return targetIds.length;
        },
        [matchings, savedTemplateIdMap, templateDrafts, putDraft]
    );

    /** 반에 배정된 이용자 중 계획틀 미지정 인원 — 실제로 조치가 필요한 대상만 센다 */
    const templateMissingCount = useMemo(
        () => matchings.filter(m => m.group && !getTemplateId(m.beneficiaryId)).length,
        [matchings, getTemplateId]
    );

    /**
     * 전월에 지정돼 있던 계획틀을 이번 달 **미지정자에게만** 채운다.
     *
     * 반 배정과 달리 자동 이월하지 않는 이유는 이 파일 헤더 참고.
     */
    const carryOverTemplatesFromPrevMonth = useCallback(async (): Promise<CarryOverTemplatesResult> => {
        if (!orgId) return { filled: 0, skippedDeleted: 0, prevCount: 0 };
        setCarryingOver(true);
        try {
            const prev = await getBeneficiaryMonthlyActivitiesByMonth(orgId, getPrevYearMonth(yearMonth));
            const prevTemplateByBen = new Map(
                prev
                    .filter(a => a.dailyPlanTemplateId)
                    .map(a => [a.beneficiaryId, a.dailyPlanTemplateId as string])
            );
            const validTemplateIds = new Set(templates.map(t => t.id));

            // 조회를 기다리는 동안 사용자가 칩에서 계획틀을 골랐을 수 있다. 이 함수의 `getTemplateId`는
            // 버튼을 누른 시점 렌더의 클로저라 그 변경을 보지 못하므로, **초안 판정에는 ref의 최신값**을
            // 쓴다(초안이 바뀔 때마다 갱신됨).
            const currentTemplateId = (beneficiaryId: string) =>
                templateDraftsRef.current[beneficiaryId] ?? savedTemplateIdMap.get(beneficiaryId) ?? '';

            let filled = 0;
            let skippedDeleted = 0;
            const nextDrafts: Record<string, string> = {};
            matchings.forEach(m => {
                if (!m.group) return;                                    // 반 미배정자는 아직 대상이 아니다
                if (currentTemplateId(m.beneficiaryId)) return;           // 이미 지정·초안이면 건드리지 않는다
                const prevTemplateId = prevTemplateByBen.get(m.beneficiaryId);
                if (!prevTemplateId) return;
                if (!validTemplateIds.has(prevTemplateId)) { skippedDeleted += 1; return; }
                nextDrafts[m.beneficiaryId] = prevTemplateId;
                filled += 1;
            });

            if (filled > 0) {
                setTemplateDrafts(prevState => {
                    const next = { ...prevState };
                    Object.entries(nextDrafts).forEach(([id, tid]) => {
                        // 최종 방어선: 이 업데이터가 실행되는 시점의 상태에도 값이 있으면 덮어쓰지 않는다.
                        // (ref를 읽은 뒤 이 콜백이 실행되기까지 칩 변경이 큐에 들어갈 여지를 없앤다)
                        if (next[id] ?? savedTemplateIdMap.get(id) ?? '') return;
                        putDraft(next, id, tid);
                    });
                    return next;
                });
            }
            return { filled, skippedDeleted, prevCount: prevTemplateByBen.size };
        } catch (err) {
            logger.error('[ClassMatching] 전월 계획틀 조회 실패', err);
            throw err;
        } finally {
            setCarryingOver(false);
        }
        // getTemplateId 는 이 안에서 쓰지 않는다(ref 기반 currentTemplateId 로 대체) — deps 에 남기면
        // 초안이 바뀔 때마다 콜백이 새로 만들어진다. putDraft 는 참조가 고정돼 있다.
    }, [orgId, yearMonth, matchings, templates, savedTemplateIdMap, putDraft]);

    return {
        /** 커밋 대상 초안 맵 — 저장은 호출부(commitAll)가 한다 */
        templateDrafts,
        /** 월 전환·재조회 후 초안을 비운다 */
        clearDrafts: useCallback(() => setTemplateDrafts({}), []),
        carryingOver,
        getTemplateId,
        isTemplateDraft,
        setBeneficiaryTemplate,
        applyTemplateToGroup,
        templateMissingCount,
        carryOverTemplatesFromPrevMonth,
    };
}
