/**
 * ScheduleSettingsManager — 기관 활동계획 기본 설정 UI
 * - 시비(시 추가급여) 기본 시간 이력 (월별 독립 관리)
 * - 시비 그룹형태 · 단가 이력 (월별 독립 관리)
 * - 주말/공휴일 제외 설정 이력
 *
 * 각 섹션은 ScheduleSettings/ 하위 컴포넌트로 분리하고, 여기서는 훅 연결과
 * 통합 로딩 표시, 섹션들의 조합만 담당한다.
 */
import useScheduleSettings from '../../hooks/useScheduleSettings';
import useCityHoursSettings from '../../hooks/useCityHoursSettings';
import useCityGroupTypeSettings from '../../hooks/useCityGroupTypeSettings';
import CityHoursSection from './ScheduleSettings/CityHoursSection';
import CityGroupTypeSection from './ScheduleSettings/CityGroupTypeSection';
import ScheduleExclusionSection from './ScheduleSettings/ScheduleExclusionSection';

export default function ScheduleSettingsManager() {
    const {
        settings: scheduleSettings,
        loading: scheduleLoading,
        saving: scheduleSaving,
        handleAdd: handleScheduleAdd,
        handleUpdate: handleScheduleUpdate,
        handleDelete: handleScheduleDelete,
    } = useScheduleSettings();

    const {
        settings: citySettings,
        loading: cityLoading,
        saving: citySaving,
        handleAdd: handleCityAdd,
        handleUpdate: handleCityUpdate,
        handleDelete: handleCityDelete,
    } = useCityHoursSettings();

    const {
        settings: groupTypeSettings,
        loading: groupTypeLoading,
        saving: groupTypeSaving,
        handleAdd: handleGroupTypeAdd,
        handleUpdate: handleGroupTypeUpdate,
        handleDelete: handleGroupTypeDelete,
    } = useCityGroupTypeSettings();

    const isLoading = scheduleLoading || cityLoading || groupTypeLoading;

    if (isLoading) {
        return (
            <div className="glass-card p-6 mb-6">
                <div className="flex items-center gap-2 text-surface-500 dark:text-surface-400 text-sm">
                    <div className="w-4 h-4 spinner" />
                    <span>설정 불러오는 중...</span>
                </div>
            </div>
        );
    }

    return (
        <div className="glass-card p-6 mb-6">
            <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-1">활동계획 기본 설정</h2>
            <p className="text-xs text-surface-500 dark:text-surface-400 mb-6">
                활동계획 일괄 생성 시 적용될 설정 이력을 월 단위로 관리합니다.
            </p>

            <CityHoursSection
                settings={citySettings}
                saving={citySaving}
                onAdd={handleCityAdd}
                onUpdate={handleCityUpdate}
                onDelete={handleCityDelete}
            />

            {/* ── 구분선 ── */}
            <div className="border-t border-surface-200 dark:border-surface-700 mb-6" />

            <CityGroupTypeSection
                settings={groupTypeSettings}
                saving={groupTypeSaving}
                onAdd={handleGroupTypeAdd}
                onUpdate={handleGroupTypeUpdate}
                onDelete={handleGroupTypeDelete}
            />

            {/* ── 구분선 ── */}
            <div className="border-t border-surface-200 dark:border-surface-700 mb-6" />

            <ScheduleExclusionSection
                settings={scheduleSettings}
                saving={scheduleSaving}
                onAdd={handleScheduleAdd}
                onUpdate={handleScheduleUpdate}
                onDelete={handleScheduleDelete}
            />
        </div>
    );
}
