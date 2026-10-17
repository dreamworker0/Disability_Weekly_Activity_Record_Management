/**
 * OrgAppCard — 기관 신청 카드 컴포넌트
 * OrgApplicationList에서 추출된 서브 컴포넌트
 */
import { memo } from 'react';
import { formatTimestampFull } from '../../lib/dateUtils';
import { getAutoApprovalBlockers } from '../../lib/orgApprovalBlockers';
import DocumentViewer from '../common/DocumentViewer';
import { useAuditView } from '../../hooks/useAuditView';
import type { Organization } from '../../types';

interface OrgAppCardProps {
    app: Organization;
    tab: 'pending' | 'rejected';
    actionLoading: Record<string, string | null>;
    selectedApp: string | null;
    onApprove: (app: Organization) => void;
    onReject: (app: Organization) => void;
    onDelete: (app: Organization) => void;
    onMoveToPending: (app: Organization) => void;
    onAiReanalyze: (app: Organization) => void;
    onToggleImage: (id: string) => void;
}

export default memo(function OrgAppCard({
    app,
    tab,
    actionLoading,
    selectedApp,
    onApprove,
    onReject,
    onDelete,
    onMoveToPending,
    onAiReanalyze,
    onToggleImage,
}: OrgAppCardProps) {
    const blockers = getAutoApprovalBlockers(app);

    // 접속기록(ADR-0006 T2) — 증빙서류(고유번호증 사본)를 연 시점에 그 기관 접속기록에 남긴다.
    useAuditView({
        resource: 'orgCertificates',
        screen: 'SuperAdminOrgApplications',
        queryCond: '고유번호증 사본',
        orgId: app.id,
        enabled: selectedApp === app.id && !!app.uniqueNumberImageUrl,
    });

    return (
        <div className="glass-card p-5 hover:shadow-glass-lg transition-shadow">
            <div className="flex flex-col md:flex-row md:items-start gap-4">
                <div className="flex-1 space-y-3">
                    {/* 기관명 + 상태 배지 */}
                    <div className="flex items-center gap-3 flex-wrap">
                        <h3 className="text-lg font-semibold text-surface-900 dark:text-surface-100">{app.name}</h3>
                        {tab === 'rejected' && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400">
                                거절됨
                            </span>
                        )}
                        {tab === 'pending' && (
                            app.aiVerified ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700">
                                    ✅ AI 자동 승인
                                </span>
                            ) : app.aiVerifyDetail ? (
                                // 자동 거절은 하지 않는 설계다 — "거절 추천"이 아니라 "자동승인 조건 미충족"이 정확한 표현.
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-700">
                                    ⚠️ 자동승인 미충족
                                </span>
                            ) : app.aiVerifyError ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700">
                                    🚫 AI 분석 실패
                                </span>
                            ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-surface-100 dark:bg-surface-800 text-surface-500 dark:text-surface-400 border border-surface-200 dark:border-surface-600">
                                    🔍 AI 분석 필요
                                </span>
                            )
                        )}
                    </div>

                    {/* 기관 상세 정보 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                        <div>
                            <span className="text-surface-500 dark:text-surface-400">신청자:</span>
                            <span className="ml-2 text-surface-700 dark:text-surface-300 font-medium">{app.applicantName}</span>
                        </div>
                        <div>
                            <span className="text-surface-500 dark:text-surface-400">이메일:</span>
                            <span className="ml-2 text-surface-700 dark:text-surface-300">{app.applicantEmail}</span>
                        </div>
                        {app.uniqueNumber && (
                            <div>
                                <span className="text-surface-500 dark:text-surface-400">고유번호:</span>
                                <span className="ml-2 text-surface-700 dark:text-surface-300 font-mono">{app.uniqueNumber}</span>
                            </div>
                        )}
                        <div>
                            <span className="text-surface-500 dark:text-surface-400">전화번호:</span>
                            <span className="ml-2 text-surface-700 dark:text-surface-300">{app.applicantPhone || '-'}</span>
                        </div>
                        {app.address && (
                            <div className="sm:col-span-2 flex items-center gap-1.5">
                                <span className="text-surface-500 dark:text-surface-400">주소:</span>
                                <span className="ml-2 text-surface-700 dark:text-surface-300">{app.address}</span>
                                <a
                                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(app.address)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors"
                                    title="구글 지도에서 보기"
                                >
                                    📍 지도
                                </a>
                            </div>
                        )}
                        {tab === 'rejected' && app.rejectedAt && (
                            <div className="sm:col-span-2">
                                <span className="text-surface-500 dark:text-surface-400">거절일:</span>
                                <span className="ml-2 text-surface-700 dark:text-surface-300">
                                    {formatTimestampFull(app.rejectedAt) || '-'}
                                </span>
                            </div>
                        )}
                        {/* 신청자에게 알림톡으로 발송된 반려 사유 — 추후 문의 대응 근거가 된다 */}
                        {tab === 'rejected' && app.rejectionReason && (
                            <div className="sm:col-span-2">
                                <span className="text-surface-500 dark:text-surface-400">반려 사유:</span>
                                <span className="ml-2 text-surface-700 dark:text-surface-300 whitespace-pre-wrap">
                                    {app.rejectionReason}
                                </span>
                            </div>
                        )}
                        {app.createdAt && (
                            <div className="sm:col-span-2">
                                <span className="text-surface-500 dark:text-surface-400">신청일시:</span>
                                <span className="ml-2 text-surface-700 dark:text-surface-300">
                                    {formatTimestampFull(app.createdAt) || '-'}
                                </span>
                            </div>
                        )}
                    </div>

                    {/* 하고 싶은 말 */}
                    {app.message && (
                        <div className="mt-2 px-3 py-2 rounded-lg bg-primary-50 dark:bg-primary-900/20 border border-primary-100 dark:border-primary-800 text-sm">
                            <span className="text-xs font-medium text-primary-500 dark:text-primary-400">💬 하고 싶은 말</span>
                            <p className="text-surface-700 dark:text-surface-300 mt-0.5 whitespace-pre-wrap">{app.message}</p>
                        </div>
                    )}

                    {/* 고유번호증 사본 토글 */}
                    {app.uniqueNumberImageUrl && (
                        <div>
                            <button
                                onClick={() => onToggleImage(app.id)}
                                className="text-sm text-primary-600 hover:text-primary-700 font-medium"
                            >
                                {selectedApp === app.id ? '사본 닫기 ▲' : '증빙서류 사본 보기 ▼'}
                            </button>
                            {selectedApp === app.id && (
                                <DocumentViewer url={app.uniqueNumberImageUrl || ''} />
                            )}
                        </div>
                    )}

                    {/* 보존기간 경과로 파기된 경우 — 이 안내가 없으면 운영자가 '서류를 안 낸 신청'으로 오해한다.
                        아래 AI 검증 결과(문서유형·기관명·고유번호)는 그대로 남아 있어 판단 근거는 유지된다. */}
                    {!app.uniqueNumberImageUrl && app.certificateImageDeletedAt && (
                        <p
                            role="status"
                            className="text-xs text-slate-500 dark:text-slate-400"
                        >
                            증빙서류 사본은 보존기간이 지나 파기되었습니다. 아래 분석 결과로 확인해 주세요.
                        </p>
                    )}

                    {/* AI 분석 실패 사유 — 자동 분석이 돌았지만 실패한 경우에만 (아래 재실행 버튼은 그대로 노출) */}
                    {app.aiVerifyError && !app.aiVerifyDetail && (
                        <div
                            role="status"
                            className="mt-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 text-xs text-red-800 dark:text-red-300"
                        >
                            <span className="font-semibold">자동 AI 분석이 실패했습니다.</span>
                            {app.aiVerifyError.at && (
                                <span className="ml-1 text-amber-600 dark:text-amber-400">
                                    ({formatTimestampFull(app.aiVerifyError.at)})
                                </span>
                            )}
                            {app.aiVerifyError.message && (
                                <p className="mt-1 font-mono break-all opacity-80">{app.aiVerifyError.message}</p>
                            )}
                            <p className="mt-1">아래 버튼으로 다시 분석하거나, 증빙서류를 직접 확인 후 승인·거절해 주세요.</p>
                        </div>
                    )}

                    {/* AI 분석 미완료 시 분석 버튼 */}
                    {!app.aiVerifyDetail && app.uniqueNumberImageUrl && (
                        <div className="mt-2">
                            <button
                                type="button"
                                onClick={() => onAiReanalyze(app)}
                                disabled={!!actionLoading[app.id]}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 border border-primary-200 dark:border-primary-700 hover:bg-primary-100 dark:hover:bg-primary-900/30 transition-all disabled:opacity-50"
                            >
                                {actionLoading[app.id] === 'ai' ? (
                                    <><div className="w-3.5 h-3.5 spinner" /> AI 분석 중...</>
                                ) : (
                                    <>🤖 AI 분석 실행</>
                                )}
                            </button>
                        </div>
                    )}

                    {/* AI 검증 상세 결과 */}
                    {app.aiVerifyDetail && (
                        <div className="mt-3 p-3 rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-100 dark:border-surface-700 space-y-1.5">
                            <div className="flex items-center justify-between">
                                <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider">AI 검증 결과</p>
                                <button
                                    type="button"
                                    onClick={() => onAiReanalyze(app)}
                                    disabled={!!actionLoading[app.id]}
                                    className="text-xs text-primary-500 hover:text-primary-700 font-medium"
                                >
                                    {actionLoading[app.id] === 'ai' ? '분석 중...' : '재분석'}
                                </button>
                            </div>

                            {/* 자동승인 미충족 사유 — 아래 항목별 점 색깔로 유추하게 두지 않고 문장으로 명시한다.
                                자동 거절은 하지 않으므로, 아래 사유를 보고 운영자가 승인/거절을 판단한다. */}
                            {blockers.length > 0 && (
                                <div className="px-2.5 py-2 rounded-md bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700">
                                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                                        자동승인이 되지 않은 이유
                                    </p>
                                    <ul className="mt-1 space-y-1">
                                        {blockers.map(b => (
                                            <li key={b.key} className="text-xs text-amber-800 dark:text-amber-300 flex gap-1.5">
                                                <span aria-hidden="true">•</span>
                                                <span>
                                                    {b.label}
                                                    {b.detail && (
                                                        <span className="block mt-0.5 text-amber-600 dark:text-amber-400 break-all">
                                                            {b.detail}
                                                        </span>
                                                    )}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-sm">
                                <div className="flex items-center gap-1.5">
                                    <span className={`w-2 h-2 rounded-full ${app.aiVerifyDetail.documentType === '고유번호증' || app.aiVerifyDetail.documentType === '사업자등록증(비영리)' ? 'bg-green-500 dark:bg-green-400' : 'bg-red-500 dark:bg-red-400'}`} />
                                    <span className="text-surface-500 dark:text-surface-400">문서 유형:</span>
                                    <span className={`font-medium ${app.aiVerifyDetail.documentType === '고유번호증' || app.aiVerifyDetail.documentType === '사업자등록증(비영리)' ? 'text-green-700' : 'text-red-700'}`}>
                                        {app.aiVerifyDetail.documentType || '확인 불가'}
                                    </span>
                                </div>
                                {app.aiVerifyDetail.extractedName && (
                                    <div className="flex items-center gap-1.5">
                                        <span className={`w-2 h-2 rounded-full ${app.aiVerifyDetail.nameMatch ? 'bg-green-500' : 'bg-red-500'}`} />
                                        <span className="text-surface-500 dark:text-surface-400">추출 기관명:</span>
                                        <span className={`font-medium ${app.aiVerifyDetail.nameMatch ? 'text-green-700' : 'text-red-700'}`}>
                                            {app.aiVerifyDetail.extractedName}
                                            {app.aiVerifyDetail.nameMatch ? ' ✓' : ' ✗'}
                                        </span>
                                    </div>
                                )}
                                {app.aiVerifyDetail.uniqueNumber && (
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-green-500 dark:bg-green-400" />
                                        <span className="text-surface-500 dark:text-surface-400">{app.aiVerifyDetail.documentType === '고유번호증' ? '고유번호:' : '사업자번호:'}</span>
                                        <span className="font-mono text-surface-700 dark:text-surface-300">{app.aiVerifyDetail.uniqueNumber}</span>
                                    </div>
                                )}
                                {app.aiVerifyDetail.address && (
                                    <div className="flex items-center gap-1.5 sm:col-span-2">
                                        <span className="w-2 h-2 rounded-full bg-green-500 dark:bg-green-400" />
                                        <span className="text-surface-500 dark:text-surface-400">주소:</span>
                                        <span className="text-surface-700 dark:text-surface-300">{app.aiVerifyDetail.address}</span>
                                        <a
                                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(app.aiVerifyDetail.address)}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors"
                                            title="구글 지도에서 보기"
                                        >
                                            📍 지도
                                        </a>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* 액션 버튼 */}
                {tab === 'pending' && (
                    <div className="flex md:flex-col gap-2">
                        <button
                            onClick={() => onApprove(app)}
                            disabled={!!actionLoading[app.id]}
                            className="btn-success btn-sm flex-1 md:flex-none"
                        >
                            {actionLoading[app.id] === 'approve' ? (
                                <div className="w-4 h-4 spinner" />
                            ) : '승인'}
                        </button>
                        <button
                            onClick={() => onReject(app)}
                            disabled={!!actionLoading[app.id]}
                            className="btn-danger btn-sm flex-1 md:flex-none"
                        >
                            {actionLoading[app.id] === 'reject' ? (
                                <div className="w-4 h-4 spinner" />
                            ) : '거절'}
                        </button>
                    </div>
                )}

                {tab === 'rejected' && (
                    <div className="flex md:flex-col gap-2">
                        <button
                            onClick={() => onMoveToPending(app)}
                            disabled={!!actionLoading[app.id]}
                            className="btn-sm text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20 border border-amber-200 dark:border-amber-700 hover:border-amber-300 dark:hover:border-amber-600 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
                        >
                            {actionLoading[app.id] === 'moveToPending' ? (
                                <div className="w-4 h-4 spinner" />
                            ) : '대기중으로'}
                        </button>
                        <button
                            onClick={() => onDelete(app)}
                            disabled={!!actionLoading[app.id]}
                            className="btn-sm text-surface-500 dark:text-surface-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 border border-surface-200 dark:border-surface-600 hover:border-red-200 dark:hover:border-red-700 rounded-lg px-3 py-1.5 text-sm transition-colors"
                        >
                            {actionLoading[app.id] === 'delete' ? (
                                <div className="w-4 h-4 spinner" />
                            ) : '제거'}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
});
