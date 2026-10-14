/**
 * Settings — 기관 설정 페이지
 * 로직은 useSettings 훅, 공휴일 관리는 HolidayManager 사용
 */
import { lazy, Suspense, useId, useState } from 'react';
import useSettings from '../../hooks/useSettings';
import { useAuth } from '../../hooks/useAuth';
import useNotification from '../../hooks/useNotification';
import { useToast } from '../../hooks/useToast';

import OrgInfoReadonly from './Settings/OrgInfoReadonly';
import OrgWithdrawalSection from './Settings/OrgWithdrawalSection';
import AccountSection from './Settings/AccountSection';
import AppInfoSection from './Settings/AppInfoSection';

import HolidayManager from './HolidayManager';
import EmployeeMenuPermissionsManager from './EmployeeMenuPermissionsManager';

const ScheduleSettingsManager = lazy(() => import('./ScheduleSettingsManager'));
const PaymentThresholdManager = lazy(() => import('./PaymentThresholdManager'));
import FeedbackForm from '../common/FeedbackForm';
import UserManual from '../common/UserManual';
import AskAIModal from '../common/AskAIModal';
import InstallGuideModal from '../common/InstallGuideModal';
import ErrorBoundary from '../common/ErrorBoundary';

function Settings() {
    const { user, userData } = useAuth();
    const {
        org, orgId, loading, saving, sealUploading, success,
        form, setForm,
        holidayYear, setHolidayYear,
        holidayForm, setHolidayForm,
        addingHoliday, publicHolidays,
        filteredCustomHolidays,
        handleSave, handlePhoneChange, handleAddHoliday, handleDeleteHoliday,
        handleSealUpload, handleSealDelete,
    } = useSettings();

    const [showFeedback, setShowFeedback] = useState(false);
    const [showManual, setShowManual] = useState(false);
    const [showAskAI, setShowAskAI] = useState(false);
    const [showInstallGuide, setShowInstallGuide] = useState(false);
    const { permission, requestPermission } = useNotification();
    const { showToast } = useToast();
    const baseId = useId();



    if (loading) {
        return (
            <div className="flex items-center justify-center py-20">
                <div className="w-8 h-8 spinner" />
            </div>
        );
    }

    return (
        <div className="w-full mx-auto animate-fade-in">
        <div className="flex flex-col xl:flex-row gap-6 items-start">
        {/* 좌측 설정 영역 */}
        <div className="flex-1 w-full min-w-0">
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 mb-6">설정</h1>

            {success && (
                <div className="mb-4 p-4 rounded-xl bg-accent-50 border border-accent-200 text-accent-700 text-sm flex items-center gap-2 animate-fade-in">
                    <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                    저장되었습니다!
                </div>
            )}

            {/* 기관 관리 섹션 */}
            <h2 className="text-sm font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider mb-3 px-1">기관 관리</h2>

            {/* 기관 정보 */}
            <div className="glass-card p-6 mb-6">
                <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-4">기관 정보</h2>
                <form onSubmit={handleSave} className="space-y-4">
                    <div>
                        <label htmlFor={`${baseId}-name`} className="label">기관명</label>
                        <input id={`${baseId}-name`} type="text" value={form.name} className="input opacity-60 cursor-not-allowed" disabled />
                    </div>
                    <div>
                        <label htmlFor={`${baseId}-address`} className="label">주소</label>
                        {form.address ? (
                            <input id={`${baseId}-address`} type="text" value={form.address} className="input opacity-60 cursor-not-allowed" disabled />
                        ) : (
                            <input
                                id={`${baseId}-address`}
                                type="text"
                                value={form.address}
                                onChange={e => setForm({ ...form, address: e.target.value })}
                                className="input"
                                placeholder="AI가 주소를 읽지 못한 경우 직접 입력해주세요"
                            />
                        )}
                    </div>
                    <div>
                        <label htmlFor={`${baseId}-admin-email`} className="label">관리자 이메일</label>
                        <input id={`${baseId}-admin-email`} type="email" value={form.adminEmail} onChange={e => setForm({ ...form, adminEmail: e.target.value })} className="input" />
                    </div>
                    <div>
                        <label htmlFor={`${baseId}-phone`} className="label">전화번호</label>
                        <input id={`${baseId}-phone`} type="tel" value={form.phone} onChange={handlePhoneChange} className="input" placeholder="010-0000-0000" />
                    </div>

                    {/* 기관 직인 — 활동계획·기록지 출력물의 기관명 (인) 자리에 찍힌다 */}
                    <div>
                        <span id={`${baseId}-seal`} className="label">기관 직인</span>
                        <p className="text-xs text-surface-500 dark:text-surface-400 mb-2">
                            활동계획지·기록지 출력 시 기관명 옆 (인) 자리에 찍힙니다. 출력 화면에서 켜고 끌 수 있습니다.
                            배경이 투명한 PNG를 권장합니다.
                        </p>
                        <div className="flex items-center gap-4" role="group" aria-labelledby={`${baseId}-seal`}>
                            {org?.sealImageDataUrl ? (
                                <img
                                    src={org.sealImageDataUrl}
                                    alt="등록된 기관 직인"
                                    className="w-20 h-20 object-contain border border-surface-200 dark:border-surface-700 rounded-lg bg-white p-1 shrink-0"
                                />
                            ) : (
                                <div className="w-20 h-20 flex items-center justify-center border border-dashed border-surface-300 dark:border-surface-600 rounded-lg text-[10px] text-surface-500 dark:text-surface-400 text-center shrink-0">
                                    직인 없음
                                </div>
                            )}
                            <div className="flex flex-col gap-2">
                                <label className={`btn btn-secondary text-sm cursor-pointer ${sealUploading ? 'opacity-60 pointer-events-none' : ''}`}>
                                    {sealUploading ? (<><div className="w-4 h-4 spinner" />업로드 중...</>) : (org?.sealImageDataUrl ? '직인 변경' : '직인 업로드')}
                                    <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/gif"
                                        className="hidden"
                                        disabled={sealUploading}
                                        aria-label="기관 직인 이미지 업로드"
                                        onChange={e => {
                                            const file = e.target.files?.[0];
                                            if (file) handleSealUpload(file);
                                            e.target.value = '';
                                        }}
                                    />
                                </label>
                                {!!org?.sealImageDataUrl && (
                                    <button
                                        type="button"
                                        onClick={handleSealDelete}
                                        className="btn btn-soft-red text-sm"
                                    >
                                        직인 삭제
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>


                    <button
                        type="button"
                        onClick={() => setShowFeedback(true)}
                        className="text-xs text-primary-500 dark:text-primary-400 hover:text-primary-600 dark:hover:text-primary-300 flex items-center gap-1 transition-colors"
                    >
                        <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
                        </svg>
                        기관명과 주소 변경은 슈퍼관리자에게 요청하세요.
                    </button>
                    <div className="flex justify-end">
                        <button type="submit" disabled={saving} className="btn btn-primary">
                            {saving ? (<><div className="w-4 h-4 spinner" />저장 중...</>) : '변경사항 저장'}
                        </button>
                    </div>
                </form>
            </div>

            {/* 활동계획 기본 설정 (이력 관리) */}
            <Suspense fallback={<div className="p-4 text-sm text-surface-500 dark:text-surface-400">설정 로드 중...</div>}>
              <ScheduleSettingsManager />
            </Suspense>

            {/* 인정결제 기준 설정 (이력 관리) */}
            <Suspense fallback={<div className="p-4 text-sm text-surface-500 dark:text-surface-400">설정 로드 중...</div>}>
              <PaymentThresholdManager />
            </Suspense>

            <EmployeeMenuPermissionsManager />

            <HolidayManager
                holidayYear={holidayYear}
                setHolidayYear={setHolidayYear}
                holidayForm={holidayForm}
                setHolidayForm={setHolidayForm}
                addingHoliday={addingHoliday}
                publicHolidays={publicHolidays}
                filteredCustomHolidays={filteredCustomHolidays}
                onAddHoliday={handleAddHoliday}
                onDeleteHoliday={handleDeleteHoliday}
            />

            <OrgInfoReadonly orgId={orgId} org={org} />

            <AppInfoSection
                onShowManual={() => setShowManual(true)}
                onShowInstallGuide={() => setShowInstallGuide(true)}
                onShowAskAI={() => setShowAskAI(true)}
                onShowFeedback={() => setShowFeedback(true)}
            />

            <AccountSection user={user} permission={permission} requestPermission={requestPermission} showToast={showToast} />

            {userData?.role === 'admin' && <OrgWithdrawalSection org={org} />}

        </div>{/* 좌측 설정 영역 끝 */}

        {/* 우측 빈 패널 */}
        <div className="w-full xl:w-[360px] lg:w-[320px] shrink-0 sticky top-24">
            <div className="glass-card p-12 flex flex-col items-center justify-center text-center h-full min-h-[300px] border-dashed border-2 border-surface-200 dark:border-surface-700 bg-surface-50/50 dark:bg-surface-900/20">
                <div className="w-16 h-16 rounded-full bg-surface-100 dark:bg-surface-800 flex items-center justify-center mb-4">
                    <svg className="w-8 h-8 text-surface-500 dark:text-surface-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                    </svg>
                </div>
                <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-1">설정 안내</h3>
                <p className="text-surface-500 dark:text-surface-400 text-sm max-w-[200px]">
                    왼쪽에서 설정 항목을 확인하고 수정할 수 있습니다
                </p>
            </div>
        </div>{/* 우측 빈 패널 끝 */}

        </div>{/* flex row 컨테이너 끝 */}

            {showFeedback && <FeedbackForm onClose={() => setShowFeedback(false)} />}
            {showManual && <UserManual role="admin" onClose={() => setShowManual(false)} />}
            <AskAIModal isOpen={showAskAI} onClose={() => setShowAskAI(false)} />
            <InstallGuideModal isOpen={showInstallGuide} onClose={() => setShowInstallGuide(false)} />


        </div>
    );
}


export default function SettingsWrapped() {
  return (
    <ErrorBoundary>
      <Settings />
    </ErrorBoundary>
  );
}
