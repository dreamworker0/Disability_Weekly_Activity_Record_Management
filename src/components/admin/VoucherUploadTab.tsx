/**
 * VoucherUploadTab — 바우처 결제 데이터 조회 및 엑셀 업로드
 * 모듈화를 통해 비즈니스 로직과 UI 컴포넌트를 분리했습니다.
 */
import { useState } from 'react';
import { CreditCard, Upload, Trash2, X } from 'lucide-react';
import { useVoucherUpload, type SavedVoucher, formatYearMonth } from '../../hooks/useVoucherUpload';
import { resolveVoucherServiceDate } from '../../utils/voucherParserUtils';
import ConfirmModal from '../common/ConfirmModal';

import VoucherAllTimeStats from './VoucherUpload/VoucherAllTimeStats';
import VoucherDashboardWidgets from './VoucherUpload/VoucherDashboardWidgets';
import VoucherSearchFilter from './VoucherUpload/VoucherSearchFilter';
import VoucherListTable from './VoucherUpload/VoucherListTable';
import VoucherUploadModal from './VoucherUpload/VoucherUploadModal';

export default function VoucherUploadTab() {
    const {
        orgId,
        userData,
        monthOptions,
        selectedMonth,
        setSelectedMonth,
        searchName,
        setSearchName,
        currentPage,
        setCurrentPage,
        savedList,
        filteredList,
        loadingSaved,
        allTimeStats,
        totalBeneficiariesCount,
        uniqueBeneficiaryNames,

        deleting,
        selectedIds,
        toggleSelect,
        toggleSelectAllFiltered,
        clearSelection,
        executeDeleteIds,
        executeDeleteSelected,
        executeDeleteMonth,
        fetchSaved,
        refreshAllTimeStats
    } = useVoucherUpload();

    const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
    // 개별 삭제 확인 대상 — 목록의 휴지통 버튼으로 한 건만 지울 때 쓴다.
    const [pendingDelete, setPendingDelete] = useState<SavedVoucher | null>(null);
    const [isSelectedDeleteOpen, setIsSelectedDeleteOpen] = useState(false);

    const confirmDeleteOne = () => {
        if (!pendingDelete) return;
        const id = pendingDelete.id;
        setPendingDelete(null);
        executeDeleteIds([id]);
    };

    const confirmDeleteSelected = () => {
        setIsSelectedDeleteOpen(false);
        executeDeleteSelected();
    };

    return (
        <div className="w-full mx-auto animate-fade-in space-y-6">
            {/* 상단 헤더 영역 */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative">
                <div className="sm:w-1/3">
                    <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
                        <CreditCard className="w-6 h-6 text-primary-500" />
                        바우처 결제 데이터
                    </h1>
                    <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">결제 승인 내역을 확인하고 전체 현황을 관리합니다.</p>
                </div>
                
                <div className="flex gap-2 w-full sm:w-auto">
                    <button 
                        onClick={() => setIsUploadModalOpen(true)}
                        className="btn btn-primary w-full sm:w-auto shadow-sm"
                    >
                        <Upload className="w-4 h-4 mr-2" />
                        데이터 일괄 업로드
                    </button>
                </div>
            </div>

            {/* 전체 누적 통계 배너 */}
            <VoucherAllTimeStats allTimeStats={allTimeStats} />

            {/* 필터 및 검색 컨트롤 */}
            <VoucherSearchFilter
                monthOptions={monthOptions}
                selectedMonth={selectedMonth}
                setSelectedMonth={setSelectedMonth}
                searchName={searchName}
                setSearchName={setSearchName}
                uniqueBeneficiaryNames={uniqueBeneficiaryNames}
                onDeleteMonth={executeDeleteMonth}
                loadingSaved={loadingSaved}
                savedListLength={savedList.length}
                deleting={deleting}
            />

            {/* 대시보드 위젯 */}
            <VoucherDashboardWidgets 
                filteredList={filteredList} 
                totalBeneficiariesCount={totalBeneficiariesCount} 
            />

            {/* 선택 삭제 액션 바 — 선택이 있을 때만 나타난다 */}
            {selectedIds.size > 0 && (
                <div className="glass-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-primary-200 dark:border-primary-800">
                    <p className="text-sm font-medium text-surface-700 dark:text-surface-200">
                        <span className="text-primary-600 dark:text-primary-400 font-bold">{selectedIds.size}건</span> 선택됨
                    </p>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={clearSelection}
                            disabled={deleting}
                            aria-label="선택 해제"
                            className="btn btn-secondary text-sm px-3 py-2 flex items-center gap-1.5"
                        >
                            <X className="w-4 h-4" aria-hidden="true" />
                            선택 해제
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsSelectedDeleteOpen(true)}
                            disabled={deleting}
                            aria-label={`선택한 ${selectedIds.size}건 삭제`}
                            className="btn-danger text-sm px-3 py-2 flex items-center gap-1.5"
                        >
                            {deleting
                                ? <div className="w-4 h-4 spinner border-red-200" />
                                : <Trash2 className="w-4 h-4" aria-hidden="true" />}
                            {deleting ? '삭제 중...' : `선택 ${selectedIds.size}건 삭제`}
                        </button>
                    </div>
                </div>
            )}

            {/* 내역 목록 테이블 */}
            <VoucherListTable
                loadingSaved={loadingSaved}
                filteredList={filteredList}
                searchName={searchName}
                selectedMonth={selectedMonth}
                currentPage={currentPage}
                setCurrentPage={setCurrentPage}
                selectedIds={selectedIds}
                toggleSelect={toggleSelect}
                toggleSelectAllFiltered={toggleSelectAllFiltered}
                onDeleteOne={setPendingDelete}
                deleting={deleting}
            />

            {/* 개별 삭제 확인 */}
            <ConfirmModal
                open={pendingDelete !== null}
                title="결제 건 삭제"
                message={pendingDelete
                    ? `${pendingDelete.beneficiaryName} 님의 ${resolveVoucherServiceDate(pendingDelete.startTime, pendingDelete.approvedAt) || pendingDelete.approvedAt || ''} 결제 건(${pendingDelete.amount.toLocaleString()}원)을 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`
                    : ''}
                confirmText="삭제"
                confirmColor="danger"
                onConfirm={confirmDeleteOne}
                onCancel={() => setPendingDelete(null)}
            />

            {/* 선택 삭제 확인 */}
            <ConfirmModal
                open={isSelectedDeleteOpen}
                title="선택한 결제 내역 삭제"
                message={`${formatYearMonth(selectedMonth)} 결제 내역 중 선택한 ${selectedIds.size}건을 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`}
                confirmText="삭제"
                confirmColor="danger"
                onConfirm={confirmDeleteSelected}
                onCancel={() => setIsSelectedDeleteOpen(false)}
            />

            {/* 일괄 업로드 모달 */}
            {isUploadModalOpen && (
                <VoucherUploadModal
                    orgId={orgId}
                    userData={userData}
                    monthOptions={monthOptions}
                    onUploadSuccess={(targetYearMonth) => {
                        setSelectedMonth(targetYearMonth);
                        fetchSaved(targetYearMonth);
                        refreshAllTimeStats();
                    }}
                    onClose={() => setIsUploadModalOpen(false)}
                />
            )}
        </div>
    );
}
