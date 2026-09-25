/**
 * ReleaseNotesModal — 로그인 화면 안에서 보는 업데이트 소식.
 *
 * 공개 페이지(ReleaseNotesPage)는 useForceLightMode + PublicNav 를 쓰는 랜딩 계열
 * 화면이라 앱 안에 끼워 넣을 수 없다. 그래서 같은 데이터를 앱 셸(다크모드 포함)에
 * 맞춰 다시 그린다.
 *
 * 이 파일은 lazy 로만 불러온다 — RELEASE_NOTES 는 릴리스가 쌓일수록 커지므로
 * 배지를 누르기 전에는 앱 번들에 들어오지 않아야 한다.
 */
import { RELEASE_NOTES, type ReleaseItem } from '../../lib/releaseNotes';
import ModalShell from './ModalShell';

/** 앱 안에서는 최근 것만 보여준다 — 전체 이력은 공개 페이지(/release-notes)에 있다. */
const VISIBLE_COUNT = 8;

const TYPE_CONFIG: Record<ReleaseItem['type'], { emoji: string; label: string; color: string }> = {
    new: { emoji: '✨', label: '신규', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' },
    improved: { emoji: '💡', label: '개선', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' },
    fixed: { emoji: '🐛', label: '수정', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
};

interface Props {
    isOpen: boolean;
    onClose: () => void;
}

export default function ReleaseNotesModal({ isOpen, onClose }: Props) {
    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            maxWidthClass="max-w-2xl"
            containerClassName="max-h-[85vh]"
            closeOnBackdrop
            closeOnEsc
            ariaLabelledBy="release-notes-modal-title"
        >
            {/*
                다이얼로그 시맨틱(role·aria-modal·라벨)은 ModalShell 이 카드에 단다.
                여기에 또 role="dialog" 를 두면 다이얼로그가 중첩돼 스크린리더가
                "다이얼로그 안의 다이얼로그" 로 읽는다 — 그래서 순수 레이아웃 div 로 남긴다.
            */}
            <div className="flex flex-col min-h-0">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-surface-100 dark:border-surface-800">
                    <h2 id="release-notes-modal-title" className="text-lg font-bold text-surface-900 dark:text-surface-50">
                        📋 업데이트 소식
                    </h2>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="업데이트 소식 닫기"
                        className="btn-icon text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                    >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="overflow-y-auto px-5 py-4 space-y-6 custom-scrollbar">
                    {RELEASE_NOTES.slice(0, VISIBLE_COUNT).map((note) => (
                        <section key={note.date} className="space-y-2.5">
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <time className="text-sm font-mono font-semibold text-primary-600 dark:text-primary-400 whitespace-nowrap">
                                    {note.date}
                                </time>
                                {note.title && (
                                    <span className="text-sm font-medium text-surface-700 dark:text-surface-300">
                                        {note.title}
                                    </span>
                                )}
                            </div>
                            <ul className="space-y-2">
                                {note.items.map((item, idx) => {
                                    const cfg = TYPE_CONFIG[item.type];
                                    return (
                                        <li key={idx} className="flex gap-2.5 items-start">
                                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 mt-0.5 ${cfg.color}`}>
                                                {cfg.emoji} {cfg.label}
                                            </span>
                                            <p className="text-sm text-surface-600 dark:text-surface-300 leading-relaxed">
                                                {item.text}
                                            </p>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ))}
                </div>

                <div className="px-5 py-3 border-t border-surface-100 dark:border-surface-800 flex justify-between items-center gap-3">
                    <a
                        href="/release-notes"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-surface-500 dark:text-surface-400 hover:text-primary-600 dark:hover:text-primary-400 underline underline-offset-2"
                    >
                        전체 업데이트 이력 보기
                    </a>
                    <button type="button" onClick={onClose} className="btn btn-primary text-sm px-4 py-2">
                        확인
                    </button>
                </div>
            </div>
        </ModalShell>
    );
}
