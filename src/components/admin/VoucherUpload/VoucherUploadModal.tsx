import { useState, useRef, useId } from 'react';
import { VoucherRow } from '../../../utils/voucherParserUtils';
import { countVoucherRowDuplicates, saveVoucherRows } from '../../../lib/firestore/voucherPayments';
import { useConfirm } from '../../../hooks/useConfirm';
import { formatYearMonth } from '../../../hooks/useVoucherUpload';

import type { User } from '../../../types/user';
import { logger } from '../../../lib/logger';
import ModalShell from '../../common/ModalShell';
import { applyUpdateAndReload } from '../../../lib/pwaUpdate';

interface VoucherUploadModalProps {
    orgId: string;
    userData: User | null;
    monthOptions: string[];
    onUploadSuccess: (targetYearMonth: string) => void;
    onClose: () => void;
}

export default function VoucherUploadModal({ orgId, userData, monthOptions, onUploadSuccess, onClose }: VoucherUploadModalProps) {
    const fileRef = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState<VoucherRow[]>([]);
    const [detectedYearMonth, setDetectedYearMonth] = useState('');
    const [fileName, setFileName] = useState('');
    const [uploading, setUploading] = useState(false);
    const [parsing, setParsing] = useState(false);
    const [successMsg, setSuccessMsg] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    // 파서 워커 파일을 못 불러온 경우(배포로 예전 파일이 사라짐) — 새로고침 버튼을 같이 보여 준다.
    const [needsReload, setNeedsReload] = useState(false);
    const titleId = useId();
    const { confirm } = useConfirm();

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setFileName(file.name);
        setErrorMsg('');
        setNeedsReload(false);
        setPreview([]);
        setDetectedYearMonth('');
        setParsing(true);

        file.arrayBuffer()
            .then((arrayBuffer) => {
                const worker = new Worker(
                    new URL('../../../utils/voucherParser.worker.ts', import.meta.url),
                    { type: 'module' }
                );

                worker.postMessage({ arrayBuffer }, [arrayBuffer]);

                worker.onmessage = (evt) => {
                    const { success, parsed, detectedYearMonth, error } = evt.data;
                    if (success) {
                        setPreview(parsed);
                        setDetectedYearMonth(detectedYearMonth);
                    } else {
                        setErrorMsg(error || '엑셀 파일을 읽는 중 오류가 발생했습니다. 형식을 확인해주세요.');
                    }
                    setParsing(false);
                    worker.terminate();
                };

                worker.onerror = (evt: ErrorEvent | Event) => {
                    evt.preventDefault();
                    setParsing(false);
                    worker.terminate();
                    const detail = evt instanceof ErrorEvent ? evt : null;
                    if (!detail?.message) {
                        // 메시지 없는 error 이벤트 = 워커 스크립트 자체를 못 불러왔다. 대부분 이 화면이
                        // 배포 전 버전이라 예전 해시의 워커 파일을 찾는데, 호스팅은 없는 파일 요청에
                        // index.html 을 돌려주므로(SPA rewrite) 모듈 워커가 로드에 실패한다.
                        // 코드 버그가 아니라 새로고침으로 풀리는 상황이라 warning 으로만 남긴다.
                        logger.warn('[VoucherUpload] 엑셀 파서 워커를 불러오지 못함 — 배포 전 화면일 가능성');
                        setErrorMsg('앱이 새 버전으로 업데이트되어 엑셀 읽기 기능을 불러오지 못했습니다. 페이지를 새로고침한 뒤 파일을 다시 선택해 주세요.');
                        setNeedsReload(true);
                        return;
                    }
                    // 워커 안에서 난 진짜 예외 — 위치까지 Error 로 남겨 Sentry 에서 원인을 볼 수 있게 한다.
                    logger.error(
                        '[VoucherUpload] Web Worker Error:',
                        new Error(`${detail.message} (${detail.filename}:${detail.lineno}:${detail.colno})`),
                    );
                    setErrorMsg('엑셀 파일을 읽는 중 오류가 발생했습니다. 파일 형식을 확인해 주세요.');
                };
            })
            .catch((err) => {
                logger.error('[VoucherUpload] Read file arrayBuffer error:', err);
                setErrorMsg('엑셀 파일을 읽어들이는 중 오류가 발생했습니다.');
                setParsing(false);
            });
    };

    const handleUpload = async () => {
        if (!preview.length || !orgId) return;
        setUploading(true);
        setErrorMsg('');
        try {
            const uploadedBy = userData?.name || '';
            const targetYearMonth = detectedYearMonth || monthOptions[0];
            const saveOpts = { uploadedBy, fallbackYearMonth: targetYearMonth };

            // 저장 전에 이미 저장된 결제가 있는지 먼저 확인한다(같은 엑셀·기간이 겹치는 엑셀 재업로드).
            // 확인 창이 떠 있는 동안에도 uploading 상태라 ESC 로 업로드 창이 같이 닫히지 않는다.
            const { newCount, duplicateCount } = await countVoucherRowDuplicates(orgId, preview, saveOpts);
            if (duplicateCount > 0) {
                if (newCount === 0) {
                    setErrorMsg(`이 파일의 결제 ${duplicateCount}건은 모두 이미 저장되어 있습니다. 같은 파일을 다시 올리셨는지 확인해 주세요.`);
                    return;
                }
                const ok = await confirm({
                    title: '이미 저장된 결제가 있습니다',
                    message: `이 파일의 결제 ${preview.length}건 중 ${duplicateCount}건은 이미 저장되어 있습니다.\n이미 저장된 결제는 다시 저장하지 않고, 새 결제 ${newCount}건만 저장할까요?`,
                    confirmText: `새 결제 ${newCount}건 저장`,
                    cancelText: '취소',
                    confirmColor: 'warning',
                });
                if (ok !== true) return;
            }

            // 저장 경로는 도메인 CRUD(saveVoucherRows)로 일원화 — 필드 형상·행별 yearMonth 동일.
            // 저장할 때도 이미 저장된 같은 결제는 다시 건너뛴다(확인 창 사이에 끼어든 업로드 대비).
            const { saved, skipped } = await saveVoucherRows(orgId, preview, saveOpts);

            setSuccessMsg(saved === 0
                ? `${formatYearMonth(targetYearMonth)} 데이터 ${skipped}건이 모두 이미 저장되어 있어 새로 저장한 건이 없습니다.`
                : `${formatYearMonth(targetYearMonth)} 데이터 ${saved}건이 저장되었습니다!`
                    + (skipped > 0 ? ` (이미 저장된 ${skipped}건은 건너뛰었습니다)` : ''));
            
            // 데이터 새로고침 및 성공 딜레이 후 모달 닫기
            onUploadSuccess(targetYearMonth);
            
            // 건너뛴 행이 있으면 안내를 읽을 수 있게 조금 더 오래 보여 준다.
            setTimeout(() => {
                onClose();
            }, skipped > 0 ? 3000 : 1500);

        } catch (err) {
            logger.error('[VoucherUpload] 저장 실패:', err);
        setErrorMsg('저장 중 오류가 발생했습니다. 개발자 콘솔(F12)을 확인해주세요.');
        } finally {
            setUploading(false);
        }
    };

    return (
        // 부모가 조건부로 마운트하므로 항상 열린 상태로 렌더한다.
        <ModalShell
            isOpen
            // 저장 중에는 헤더 닫기 버튼과 같이 ESC 로도 닫히지 않게 막는다.
            onClose={() => { if (!uploading) onClose(); }}
            closeOnEsc
            maxWidthClass="max-w-2xl"
            containerClassName="border border-surface-200 dark:border-surface-700 max-h-[90vh]"
            ariaLabelledBy={titleId}
        >
                {/* 모달 헤더 */}
                <div className="flex items-center justify-between p-5 border-b border-surface-100 dark:border-surface-800">
                    <h2 id={titleId} className="text-lg font-bold text-surface-900 dark:text-surface-100">바우처 엑셀 데이터 일괄 업로드</h2>
                    <button type="button" onClick={onClose} disabled={uploading} aria-label="닫기" className="p-2 -mr-2 text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
                
                {/* 모달 본문 */}
                <div className="p-6 overflow-y-auto space-y-5">
                    <div className="bg-primary-50 dark:bg-primary-900/10 text-primary-800 dark:text-primary-200 p-4 rounded-xl text-sm">
                        <p><strong>'결제승인'</strong> 양식의 엑셀 파일(.xlsx)을 선택해 주세요.</p>
                        <p className="mt-1 opacity-80">파일 내 첫 번째 데이터의 승인일시를 기준으로 업로드 월이 자동 감지됩니다.</p>
                    </div>

                    <label
                        htmlFor="voucher-file-input"
                        className={`flex flex-col items-center justify-center w-full h-32 border-2 border-dashed rounded-xl cursor-pointer transition-colors ${parsing ? 'border-primary-300 bg-primary-50/10 pointer-events-none' : fileName ? 'border-primary-400 bg-primary-50/50 dark:bg-primary-900/20' : 'border-surface-300 dark:border-surface-600 hover:border-primary-400 hover:bg-primary-50/30 dark:hover:bg-primary-900/10'}`}
                    >
                        {parsing ? (
                            <>
                                <div className="w-8 h-8 mb-2 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
                                <p className="text-sm font-medium text-primary-700 dark:text-primary-300">
                                    엑셀 데이터를 분석 및 정제하는 중...
                                </p>
                                <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">대용량 파일도 프리징 없이 백그라운드에서 안전하게 처리됩니다.</p>
                            </>
                        ) : (
                            <>
                                <svg className={`w-8 h-8 mb-2 ${fileName ? 'text-primary-500' : 'text-surface-500 dark:text-surface-400'}`} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                    {fileName ? (
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                                    ) : (
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
                                    )}
                                </svg>
                                <p className={`text-sm font-medium ${fileName ? 'text-primary-700 dark:text-primary-300' : 'text-surface-500'}`}>
                                    {fileName || '클릭하여 파일 선택'}
                                </p>
                                {!fileName && <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">.xlsx, .xls 파일 지원</p>}
                            </>
                        )}
                    </label>
                    <input
                        id="voucher-file-input"
                        ref={fileRef}
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleFileChange}
                        className="hidden"
                        disabled={uploading || parsing}
                    />

                    {/* 감지 결과 표시 */}
                    {detectedYearMonth && preview.length > 0 && (
                        <div className="bg-surface-50 dark:bg-surface-800 rounded-xl p-4 border border-surface-200 dark:border-surface-700">
                            <div className="flex items-center justify-between mb-3">
                                <span className="text-sm font-bold text-surface-900 dark:text-surface-100">데이터 미리보기</span>
                                <span className="text-xs font-semibold bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300 px-2 py-1 rounded">총 {preview.length.toLocaleString()}건</span>
                            </div>
                            <p className="text-xs text-surface-500 mb-3">업로드 기준 월: <strong className="text-primary-600 dark:text-primary-400">{formatYearMonth(detectedYearMonth)}</strong></p>
                            
                            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                                {preview.slice(0, 10).map((r, i) => (
                                    <div key={i} className="flex items-center gap-2 text-xs text-surface-700 dark:text-surface-300 bg-white dark:bg-surface-900 border border-surface-100 dark:border-surface-800 rounded-lg px-3 py-2 shadow-sm">
                                        <span className="font-medium w-5 text-surface-500 dark:text-surface-400">{r.seq}</span>
                                        <span className="text-surface-500 w-24 shrink-0">{r.approvedAt}</span>
                                        <span className="flex-1 truncate font-bold text-surface-900 dark:text-surface-100">{r.beneficiaryName}</span>
                                        <span className="text-primary-600 dark:text-primary-400 font-bold shrink-0">{r.amount.toLocaleString()}원</span>
                                    </div>
                                ))}
                                {preview.length > 10 && (
                                    <p className="text-xs font-medium text-surface-500 dark:text-surface-400 text-center py-2 bg-surface-100/50 dark:bg-surface-800/50 rounded-lg">
                                        외 {preview.length - 10}건이 더 있습니다.
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    {/* 상태 메시지 */}
                    {errorMsg && (
                        <div role="alert" className="flex items-center gap-2 text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-lg px-4 py-3 border border-red-100 dark:border-red-900/30">
                            <svg aria-hidden="true" className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                            </svg>
                            <span className="flex-1">{errorMsg}</span>
                            {needsReload && (
                                <button
                                    type="button"
                                    onClick={() => { void applyUpdateAndReload(); }}
                                    className="shrink-0 min-h-[48px] px-4 text-sm font-medium rounded-md bg-red-600 text-white hover:bg-red-700 dark:bg-red-500 dark:hover:bg-red-600 transition-colors"
                                >
                                    새로고침
                                </button>
                            )}
                        </div>
                    )}
                    {successMsg && (
                        <div role="status" className="flex items-center gap-2 text-sm text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg px-4 py-3 border border-emerald-100 dark:border-emerald-900/30">
                            <svg aria-hidden="true" className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                            </svg>
                            {successMsg}
                        </div>
                    )}
                </div>

                {/* 모달 하단 버튼 */}
                <div className="p-5 border-t border-surface-100 dark:border-surface-800 flex justify-end gap-3 bg-surface-50 dark:bg-surface-800/30 rounded-b-2xl">
                    <button 
                        onClick={onClose} 
                        disabled={uploading || parsing}
                        className="px-4 py-2 text-sm font-medium text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700 rounded-lg transition-colors disabled:opacity-50"
                    >
                        취소
                    </button>
                    <button 
                        onClick={handleUpload} 
                        disabled={uploading || parsing || preview.length === 0} 
                        className="btn-primary flex items-center gap-2"
                    >
                        {uploading && <div className="w-4 h-4 spinner" />}
                        {uploading ? '저장 중...' : '데이터 저장하기'}
                    </button>
                </div>
        </ModalShell>
    );
}
