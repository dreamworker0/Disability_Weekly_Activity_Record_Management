import type { Dispatch, SetStateAction } from 'react';
import type { BeneficiaryFormState } from '../../../hooks/useBeneficiaryManager';
import { toLocalDateStr } from '../../../lib/dateUtils';

interface Props {
  formData: BeneficiaryFormState;
  setFormData: Dispatch<SetStateAction<BeneficiaryFormState>>;
  /** 편집 중인 당사자 id (있으면 이력 변경 설정 표시) */
  editingId: string | null;
  /** 다른 당사자가 사용 중인 이모지를 제외한 선택 가능 목록 */
  emojiPool: string[];
  /** 기관의 시비 기본시간(설정된 경우에만 체크박스 표시) */
  cityHoursDefault: number | null;
  /** 현재 월 기준 적용 중인 시비 그룹형태 이름 목록 (시비 신청 시 필수 선택) */
  cityGroupTypeOptions: string[];
  onCancel: () => void;
}

/** 신규 당사자 등록 폼의 입력 필드 묶음 (기존 BeneficiaryManager.renderFormFields 추출) */
export default function BeneficiaryFormFields({
  formData,
  setFormData,
  editingId,
  emojiPool,
  cityHoursDefault,
  cityGroupTypeOptions,
  onCancel,
}: Props) {
  // 저장 검증(resolveTermination)과 같은 로컬 기준 오늘 — UTC 기준이면 자정 직후 오늘이 반려된다
  const today = toLocalDateStr();

  return (
    <div className="space-y-4">
      {/* 이모티콘 선택 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span id="emoji-group-label" className="text-xs font-medium text-surface-700 dark:text-surface-300">이모티콘</span>
          {formData.emoji && (
            <button
              type="button"
              onClick={() => setFormData({ ...formData, emoji: undefined })}
              className="text-xs text-surface-500 dark:text-surface-400 hover:text-primary-500 transition-colors"
            >
              자동 배정으로 초기화
            </button>
          )}
        </div>
        <div
          role="group"
          aria-labelledby="emoji-group-label"
          className="grid grid-cols-8 gap-1 p-2 bg-surface-50 dark:bg-surface-800/50 rounded-xl border border-surface-200 dark:border-surface-700 max-h-36 overflow-y-auto"
        >
          {emojiPool.map((em) => (
            <button
              key={em}
              type="button"
              aria-pressed={formData.emoji === em}
              onClick={() => setFormData({ ...formData, emoji: em })}
              className={`text-xl p-1 rounded-lg transition-all hover:bg-primary-100 dark:hover:bg-primary-900/30 ${
                formData.emoji === em
                  ? 'bg-primary-100 dark:bg-primary-900/40 ring-2 ring-primary-500 scale-110'
                  : ''
              }`}
              title={em}
            >
              {em}
            </button>
          ))}
        </div>
        <p className="text-xs text-surface-500 dark:text-surface-400">
          현재: {formData.emoji ?? '자동 배정 (ID 기반)'}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor="beneficiary-name" className="text-xs font-medium text-surface-700 dark:text-surface-300">이름 *</label>
          <input id="beneficiary-name" required type="text" className="input w-full py-1.5 text-sm" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />
        </div>
        <div className="space-y-1">
          <label htmlFor="beneficiary-birthdate" className="text-xs font-medium text-surface-700 dark:text-surface-300">생년월일 *</label>
          <input id="beneficiary-birthdate" required type="date" className="input w-full py-1.5 text-sm" value={formData.birthDate} onChange={e => {
            let val = e.target.value;
            if (val) {
              const parts = val.split('-');
              if (parts[0].length > 4) {
                parts[0] = parts[0].slice(0, 4);
                val = parts.join('-');
              }
            }
            setFormData({...formData, birthDate: val});
          }} min="1900-01-01" max={new Date().toISOString().split('T')[0]} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor="beneficiary-gender" className="text-xs font-medium text-surface-700 dark:text-surface-300">성별 *</label>
          <select id="beneficiary-gender" className="input w-full py-1.5 text-sm" value={formData.gender} onChange={e => setFormData({...formData, gender: e.target.value as '남'|'여'})}>
            <option value="남">남성</option>
            <option value="여">여성</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="beneficiary-disability-type" className="text-xs font-medium text-surface-700 dark:text-surface-300">장애유형 *</label>
          <select id="beneficiary-disability-type" className="input w-full py-1.5 text-sm" value={formData.disabilityType} onChange={e => setFormData({...formData, disabilityType: e.target.value})}>
            <option value="지적">지적장애</option>
            <option value="자폐성">자폐성장애</option>
            <option value="지체">지체장애</option>
            <option value="뇌병변">뇌병변장애</option>
            <option value="기타">기타</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor="beneficiary-allotted-hours" className="text-xs font-medium text-surface-700 dark:text-surface-300">월 배정시간(국비) *</label>
          <select id="beneficiary-allotted-hours" className="input w-full py-1.5 text-sm" value={formData.allottedHours} onChange={e => setFormData({...formData, allottedHours: Number(e.target.value) as 132|176})}>
            <option value={132}>132시간</option>
            <option value={176}>176시간</option>
          </select>
        </div>
        <div className="space-y-1 flex flex-col justify-center">
          {cityHoursDefault != null ? (
            <>
              <span className="text-xs font-medium text-surface-700 dark:text-surface-300">시비(시 추가급여) 신청</span>
              <label className="flex items-center gap-2 cursor-pointer p-1.5 bg-orange-50 dark:bg-orange-900/20 rounded-lg border border-orange-200 dark:border-orange-800">
                <input
                  type="checkbox"
                  checked={formData.cityHours != null}
                  onChange={e => setFormData({
                    ...formData,
                    cityHours: e.target.checked ? cityHoursDefault : undefined
                  })}
                  className="w-4 h-4 text-orange-500 rounded border-surface-300"
                />
                <span className="text-sm font-medium text-orange-700 dark:text-orange-300">시비 {cityHoursDefault}시간 신청</span>
              </label>
              <p className="text-xs text-surface-500 dark:text-surface-400">국비 소진 후 구청 추가 지급</p>
            </>
          ) : (
            <p className="text-xs text-surface-500 dark:text-surface-400 mt-4">설정 페이지에서 시비 시간을 설정하세요</p>
          )}
        </div>
      </div>

      {/* 시비 신청 시 그룹형태(단가 키) — 이 폼에 입력란이 없던 탓에 '시비 신청'만 켜진 채
          등록된 당사자가 통계 시비 정산표에서 통째로 빠졌다(2026-06 김종호). 시비를 켜면
          반드시 고르게 한다. */}
      {formData.cityHours != null && (
        <div className="space-y-1 p-2.5 bg-orange-50/40 dark:bg-orange-900/10 rounded-lg border border-orange-100 dark:border-orange-900/30">
          <label htmlFor="beneficiary-grouptype" className="text-xs font-semibold text-orange-700 dark:text-orange-400">시비 그룹 형태 *</label>
          {cityGroupTypeOptions.length > 0 ? (
            <>
              <select
                id="beneficiary-grouptype"
                required
                className="input w-full py-1.5 text-sm bg-white dark:bg-surface-900"
                value={formData.cityGroupType ?? ''}
                onChange={e => setFormData({ ...formData, cityGroupType: e.target.value || null })}
              >
                <option value="">그룹 형태 선택</option>
                {cityGroupTypeOptions.map(label => (
                  <option key={label} value={label}>{label}</option>
                ))}
              </select>
              <p className="text-[11px] text-surface-500 dark:text-surface-400">시비 금액(시간 × 단가) 계산에 쓰입니다. 고르지 않으면 통계 시비 정산표에서 빠집니다.</p>
            </>
          ) : (
            <p className="text-[11px] text-orange-600 dark:text-orange-400">
              설정 &gt; 시비 그룹형태에서 단가를 먼저 등록해주세요. 등록 전에는 시비를 신청할 수 없습니다.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <label htmlFor="beneficiary-registration-date" className="text-xs font-medium text-surface-700 dark:text-surface-300">등록일자 *</label>
          <input
            id="beneficiary-registration-date"
            required
            type="date"
            className="input w-full py-1.5 text-sm"
            value={formData.registrationDate || ''}
            onChange={e => setFormData({...formData, registrationDate: e.target.value})}
            max={today}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="beneficiary-termination-date" className="text-xs font-medium text-surface-700 dark:text-surface-300">
            종결일자 <span className="text-surface-500 dark:text-surface-400 font-normal">(선택)</span>
          </label>
          <input
            id="beneficiary-termination-date"
            type="date"
            className="input w-full py-1.5 text-sm"
            value={formData.terminationDate || ''}
            onChange={e => setFormData({...formData, terminationDate: e.target.value})}
            min={formData.registrationDate || undefined}
          />
        </div>
      </div>

      {/* 이용 상태 — 종결일자가 있으면 그것이 진실이므로 체크박스를 열지 않는다 */}
      {formData.terminationDate ? (
        <p className="text-[11px] text-surface-500 dark:text-surface-400 p-2.5 rounded-lg bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700 leading-relaxed">
          {(formData.terminationDate || '').substring(0, 10) > today ? (
            <>
              <span className="font-semibold">종결 예정</span>으로 등록됩니다. 그 날짜까지는 이용 중으로 유지되고,
              다음 날부터 이용 상태가 자동으로 종결로 바뀝니다.
              종결일자 이후 날짜의 활동기록·활동계획은 저장할 수 없습니다.
            </>
          ) : (
            <>
              종결일자가 입력되어 <span className="font-semibold">종결 상태</span>로 등록됩니다.
              종결일자 이후 날짜의 활동기록·활동계획은 저장할 수 없습니다.
            </>
          )}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1 flex flex-col justify-end">
            <label className="flex items-center gap-2 cursor-pointer p-1.5">
              <input type="checkbox" checked={formData.isActive} onChange={e => setFormData({...formData, isActive: e.target.checked})} className="w-4 h-4 text-primary-600 rounded border-surface-300" />
              <span className="text-sm font-medium text-surface-700 dark:text-surface-300">이용 중</span>
            </label>
          </div>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="beneficiary-note" className="text-xs font-medium text-surface-700 dark:text-surface-300">특이사항 (선택)</label>
        <textarea id="beneficiary-note" className="input w-full min-h-[60px] resize-none py-1.5 text-sm" value={formData.note} onChange={e => setFormData({...formData, note: e.target.value})} placeholder="복용 약물, 주의사항 등" />
      </div>

      {editingId && (
        <div className="p-4 bg-primary-50/50 dark:bg-primary-900/10 rounded-xl border border-primary-100 dark:border-primary-900/30 space-y-3 mt-2">
          <span className="text-xs font-semibold text-primary-700 dark:text-primary-300">이력 변경 설정</span>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <label htmlFor="applied-ym" className="text-xs font-medium text-surface-700 dark:text-surface-300">적용 시작 월 *</label>
              <input
                id="applied-ym"
                required
                type="month"
                className="input w-full py-1.5 text-sm"
                value={formData.appliedYearMonth}
                onChange={e => setFormData({ ...formData, appliedYearMonth: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="change-reason" className="text-xs font-medium text-surface-700 dark:text-surface-300">변경 사유 *</label>
              <input
                id="change-reason"
                required
                placeholder="예: 등급 조정"
                type="text"
                className="input w-full py-1.5 text-sm"
                value={formData.changeReason}
                onChange={e => setFormData({ ...formData, changeReason: e.target.value })}
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-2 pt-2">
        <button type="button" onClick={onCancel} className="btn-secondary flex-1 py-1.5 text-sm">취소</button>
        <button type="submit" className="btn-primary flex-1 py-1.5 text-sm">저장</button>
      </div>
    </div>
  );
}
