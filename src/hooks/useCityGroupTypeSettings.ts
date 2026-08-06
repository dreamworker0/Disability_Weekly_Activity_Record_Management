/**
 * useCityGroupTypeSettings — 시비 그룹형태(단가) 이력 상태 관리 + 비즈니스 로직
 * (useCityHoursSettings 패턴 미러)
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import {
    getCityGroupTypeSettings,
    addCityGroupTypeSetting,
    updateCityGroupTypeSetting,
    deleteCityGroupTypeSetting,
} from '../lib/firestore/cityGroupTypeSettings';
import type { CityGroupType, CityGroupTypeSetting, CityGroupTypeSettingFormData } from '../types/cityGroupTypeSetting';
import { getApplicableGroupTypes } from '../types/cityGroupTypeSetting';
import { logger } from '../lib/logger';

/** 같은 적용 월의 그룹형태 목록을 합친다. 이름(label)이 같으면 새로 입력한 단가로 갱신. */
export function mergeGroupTypes(existing: CityGroupType[], incoming: CityGroupType[]): CityGroupType[] {
    const merged = [...existing];
    incoming.forEach(next => {
        const idx = merged.findIndex(g => g.label === next.label);
        if (idx >= 0) merged[idx] = next;
        else merged.push(next);
    });
    return merged;
}

export default function useCityGroupTypeSettings() {
    const { userData } = useAuth();
    const { showToast } = useToast();
    const { confirm } = useConfirm();

    const [settings, setSettings] = useState<CityGroupTypeSetting[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const orgId = userData?.organizationId;

    // 이력 불러오기
    useEffect(() => {
        if (!orgId) {
            setLoading(false); // orgId 없으면 즉시 로딩 해제
            return;
        }
        const fetch = async () => {
            try {
                const data = await getCityGroupTypeSettings(orgId);
                setSettings(data);
            } catch (err) {
                logger.error('시비 그룹형태 이력 로드 실패:', err);
                showToast('시비 그룹형태 설정을 불러오지 못했습니다.', 'error');
            } finally {
                setLoading(false);
            }
        };
        fetch();
    }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps

    // 추가 — 같은 적용 월에 이미 이력이 있으면 그 이력의 그룹형태에 합친다.
    // 1인·2인·3인은 보통 같은 달부터 함께 적용되는데, 한 적용 월 = 한 문서(groupTypes 배열)
    // 구조라 '이미 존재합니다'로 막으면 같은 달에 두 번째 그룹형태를 등록할 방법이 없었다.
    // 새 이력을 만드는 대신 기존 달에 합쳐 넣는다(같은 이름이면 방금 입력한 단가로 갱신).
    const handleAdd = useCallback(async (data: CityGroupTypeSettingFormData): Promise<boolean> => {
        if (!orgId) return false;

        const sameMonth = settings.find(s => s.effectiveFrom === data.effectiveFrom);
        if (sameMonth) {
            const merged = mergeGroupTypes(sameMonth.groupTypes, data.groupTypes);
            setSaving(true);
            try {
                await updateCityGroupTypeSetting(orgId, sameMonth.id, { groupTypes: merged });
                setSettings(prev => prev.map(s => s.id === sameMonth.id ? { ...s, groupTypes: merged } : s));
                showToast(`${data.effectiveFrom} 설정에 그룹형태를 추가했습니다.`, 'success');
                return true;
            } catch (err) {
                logger.error('시비 그룹형태 설정 병합 실패:', err);
                showToast('설정 추가에 실패했습니다.', 'error');
                return false;
            } finally {
                setSaving(false);
            }
        }

        setSaving(true);
        try {
            const id = await addCityGroupTypeSetting(orgId, data);
            const newSetting: CityGroupTypeSetting = { id, ...data };
            setSettings(prev =>
                [...prev, newSetting].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
            );
            showToast('시비 그룹형태 설정이 추가되었습니다.', 'success');
            return true;
        } catch (err) {
            logger.error('시비 그룹형태 설정 추가 실패:', err);
            showToast('설정 추가에 실패했습니다.', 'error');
            return false;
        } finally {
            setSaving(false);
        }
    }, [orgId, settings, showToast]);

    // 수정
    const handleUpdate = useCallback(async (
        settingId: string,
        data: Partial<CityGroupTypeSettingFormData>
    ): Promise<boolean> => {
        if (!orgId) return false;

        if (data.effectiveFrom) {
            const duplicate = settings.find(
                s => s.effectiveFrom === data.effectiveFrom && s.id !== settingId
            );
            if (duplicate) {
                showToast(
                    `${data.effectiveFrom}에 이미 설정이 존재합니다. 그 달에 그룹형태를 더 넣으려면 '추가' 버튼으로 등록하세요 — 같은 달이면 기존 설정에 합쳐집니다.`,
                    'error',
                );
                return false;
            }
        }

        setSaving(true);
        try {
            await updateCityGroupTypeSetting(orgId, settingId, data);
            setSettings(prev =>
                prev
                    .map(s => s.id === settingId ? { ...s, ...data } : s)
                    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
            );
            showToast('시비 그룹형태 설정이 수정되었습니다.', 'success');
            return true;
        } catch (err) {
            logger.error('시비 그룹형태 설정 수정 실패:', err);
            showToast('설정 수정에 실패했습니다.', 'error');
            return false;
        } finally {
            setSaving(false);
        }
    }, [orgId, settings, showToast]);

    // 삭제
    const handleDelete = useCallback(async (settingId: string): Promise<void> => {
        if (!orgId) return;
        const confirmed = await confirm({
            message: '이 시비 그룹형태 설정 이력을 삭제하시겠습니까?',
            confirmColor: 'danger',
        });
        if (!confirmed) return;

        setSaving(true);
        try {
            await deleteCityGroupTypeSetting(orgId, settingId);
            setSettings(prev => prev.filter(s => s.id !== settingId));
            showToast('시비 그룹형태 설정이 삭제되었습니다.', 'success');
        } catch (err) {
            logger.error('시비 그룹형태 설정 삭제 실패:', err);
            showToast('설정 삭제에 실패했습니다.', 'error');
        } finally {
            setSaving(false);
        }
    }, [orgId, confirm, showToast]);

    /** 현재 월 기준으로 적용 중인 그룹형태 이름 목록 반환 (이용자 관리 select 옵션용).
     *  settings 가 바뀔 때만 재계산 — 매 렌더마다 새 배열을 만들어 소비처의 불필요한 리렌더를 유발하지 않도록 useMemo. */
    const currentGroupTypeLabels = useMemo(() => {
        const now = new Date();
        const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        return getApplicableGroupTypes(settings, currentYM).map(g => g.label).filter(Boolean);
    }, [settings]);

    return {
        settings,
        loading,
        saving,
        currentGroupTypeLabels,
        handleAdd,
        handleUpdate,
        handleDelete,
    };
}
