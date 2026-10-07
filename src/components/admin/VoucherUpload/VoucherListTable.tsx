import { useMemo } from 'react';
import { SavedVoucher, formatYearMonth } from '../../../hooks/useVoucherUpload';
import { resolveVoucherServiceDate } from '../../../utils/voucherParserUtils';

interface VoucherListTableProps {
    loadingSaved: boolean;
    filteredList: SavedVoucher[];
    searchName: string;
    selectedMonth: string;
    currentPage: number;
    setCurrentPage: React.Dispatch<React.SetStateAction<number>>;
    selectedIds: Set<string>;
    toggleSelect: (id: string) => void;
    toggleSelectAllFiltered: () => void;
    onDeleteOne: (voucher: SavedVoucher) => void;
    deleting: boolean;
}

export default function VoucherListTable({
    loadingSaved,
    filteredList,
    searchName,
    selectedMonth,
    currentPage,
    setCurrentPage,
    selectedIds,
    toggleSelect,
    toggleSelectAllFiltered,
    onDeleteOne,
    deleting
}: VoucherListTableProps) {
    const itemsPerPage = 20;
    const totalPages = Math.max(1, Math.ceil(filteredList.length / itemsPerPage));
    
    const paginatedList = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredList.slice(start, start + itemsPerPage);
    }, [filteredList, currentPage]);

    // 페이지네이션 버튼 그룹 (5개 단위)
    const pageGroupSize = 5;
    const currentGroup = Math.ceil(currentPage / pageGroupSize);
    const startPage = (currentGroup - 1) * pageGroupSize + 1;
    const endPage = Math.min(startPage + pageGroupSize - 1, totalPages);
    const pageNumbers = Array.from({ length: endPage - startPage + 1 }, (_, i) => startPage + i);

    const allFilteredSelected = filteredList.length > 0 && filteredList.every(v => selectedIds.has(v.id));

    return (
        <div className="glass-card overflow-hidden">
            <div className="p-4 border-b border-surface-100 dark:border-surface-800 bg-surface-50/50 dark:bg-surface-800/50 flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-surface-700 dark:text-surface-300">결제 내역 목록</h3>
                {!loadingSaved && filteredList.length > 0 && (
                    <label className="flex items-center gap-2 text-xs font-medium text-surface-600 dark:text-surface-300 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={allFilteredSelected}
                            onChange={toggleSelectAllFiltered}
                            aria-label={
                                searchName
                                    ? `"${searchName}" 검색 결과 ${filteredList.length}건 전체 선택`
                                    : `${formatYearMonth(selectedMonth)} 결제 내역 ${filteredList.length}건 전체 선택`
                            }
                            className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-2 focus:ring-primary-500"
                        />
                        {searchName ? `검색 결과 ${filteredList.length}건 전체 선택` : `${filteredList.length}건 전체 선택`}
                    </label>
                )}
            </div>
            <div className="p-4">
                {loadingSaved && (
                    <div className="flex justify-center py-8">
                        <div className="w-6 h-6 spinner" />
                    </div>
                )}
                {!loadingSaved && filteredList.length === 0 && (
                    <div className="text-center py-12">
                        <svg className="w-12 h-12 text-surface-300 mx-auto mb-3" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
                        </svg>
                        <p className="text-sm text-surface-500 font-medium">
                            {searchName ? `"${searchName}"에 해당하는 결제 내역이 없습니다` : `${formatYearMonth(selectedMonth)} 등록된 결제 내역이 없습니다.`}
                        </p>
                    </div>
                )}
                {!loadingSaved && filteredList.length > 0 && (
                    <div className="space-y-4">
                        <div className="space-y-2">
                            {paginatedList.map(v => (
                                <div key={v.id} className={`flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg transition-colors border ${
                                    selectedIds.has(v.id)
                                        ? 'bg-primary-50/60 dark:bg-primary-900/20 border-primary-200 dark:border-primary-800'
                                        : 'border-transparent hover:bg-surface-50 dark:hover:bg-surface-800/50 hover:border-surface-200 dark:hover:border-surface-700'
                                }`}>
                                    <div className="flex items-center gap-4 flex-1">
                                        <input
                                            type="checkbox"
                                            checked={selectedIds.has(v.id)}
                                            onChange={() => toggleSelect(v.id)}
                                            aria-label={`${v.beneficiaryName} ${resolveVoucherServiceDate(v.startTime, v.approvedAt) || v.approvedAt || ''} ${v.amount.toLocaleString()}원 결제 건 선택`}
                                            className="w-4 h-4 shrink-0 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-2 focus:ring-primary-500"
                                        />
                                        <div className="text-center shrink-0 w-16 bg-surface-100 dark:bg-surface-800 rounded py-1">
                                            <p className="text-xs font-medium text-surface-500">
                                                {resolveVoucherServiceDate(v.startTime, v.approvedAt).substring(5) || v.approvedAt?.substring(5) || ''}
                                            </p>
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 mb-0.5">
                                                <p className="text-sm font-bold text-surface-900 dark:text-surface-100">
                                                    {v.beneficiaryName}
                                                </p>
                                                <span className="text-[10px] px-1.5 py-0.5 bg-surface-200 dark:bg-surface-700 text-surface-600 dark:text-surface-300 rounded">
                                                    {v.staffName || '제공인력 없음'}
                                                </span>
                                            </div>
                                            <p className="text-xs text-surface-500">
                                                <span className={v.paymentType === '승인취소' ? 'text-red-500 font-medium' : 'text-emerald-600 dark:text-emerald-400 font-medium'}>
                                                    {v.paymentType || '결제'}
                                                </span>
                                                <span className="mx-1.5">·</span>{v.serviceType}<span className="mx-1.5">·</span>{Math.round(v.totalMinutes / 6) / 10}시간
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-3 justify-between sm:justify-end pl-24 sm:pl-0 shrink-0">
                                        <span className={`text-sm font-bold ${v.paymentType === '승인취소' ? 'text-red-500 line-through' : 'text-primary-600 dark:text-primary-400'}`}>
                                            {v.amount.toLocaleString()}원
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => onDeleteOne(v)}
                                            disabled={deleting}
                                            aria-label={`${v.beneficiaryName} ${resolveVoucherServiceDate(v.startTime, v.approvedAt) || v.approvedAt || ''} ${v.amount.toLocaleString()}원 결제 건 삭제`}
                                            className="p-1.5 rounded-lg text-surface-500 dark:text-surface-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 disabled:opacity-30 transition-colors"
                                        >
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* 페이지네이션 컨트롤 */}
                        {totalPages > 1 && (
                            <div className="flex items-center justify-center gap-1 pt-4 border-t border-surface-100 dark:border-surface-800">
                                <button 
                                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                    disabled={currentPage === 1}
                                    className="p-1.5 rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 disabled:opacity-30 transition-colors"
                                >
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
                                    </svg>
                                </button>
                                
                                {pageNumbers.map(num => (
                                    <button
                                        key={num}
                                        onClick={() => setCurrentPage(num)}
                                        className={`w-8 h-8 rounded-lg text-sm font-bold transition-colors ${
                                            currentPage === num
                                                ? 'bg-primary-500 text-white shadow-sm'
                                                : 'text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'
                                        }`}
                                    >
                                        {num}
                                    </button>
                                ))}

                                <button 
                                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                    disabled={currentPage === totalPages}
                                    className="p-1.5 rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800 disabled:opacity-30 transition-colors"
                                >
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                                    </svg>
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
