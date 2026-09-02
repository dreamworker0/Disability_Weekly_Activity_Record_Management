/**
 * BulkPasteGridShell — 엑셀 붙여넣기형 일괄 입력 모달들의 공통 골격.
 *
 * ProgramBulkInputModal / BeneficiaryBulkInputModal 이 중복 작성하던
 * 헤더(타이틀 + 닫기) · 안내 배너 프레임 · 스크롤 그리드 프레임(table/onPaste) ·
 * 입력 칸 추가 버튼 · 푸터(건수 + 취소/일괄 저장 버튼)를 모은 순수 구조 컴포넌트.
 *
 * 도메인 로직(행 스키마·붙여넣기 매핑·검증·저장 함수)과 열 정의/셀 렌더는 각 모달에
 * 그대로 남기고, 이 파일은 마크업/스타일만 담당한다. 행 상태는 useBulkRows 훅과 함께 쓴다.
 *
 * 마크업/클래스는 두 모달의 기존 출력과 문자 단위로 동일하게 유지한다 (시각/동작 무변경).
 */
import { useState } from 'react';
import { X, Save, Plus, Loader2, Info, ChevronDown, ChevronRight } from 'lucide-react';
import ModalShell from '../../common/ModalShell';

/**
 * 안내 배너 접힘 상태는 기기별 취향이라 localStorage 에 남긴다 — 한 번 접으면 다음에도 접힌
 * 채로 열려 입력 영역이 넓게 시작한다. 모달마다 안내 분량이 달라 키를 나눈다.
 */
const guidePrefKey = (key: string) => `bulk-guide-collapsed:${key}`;

const readGuideOpen = (key: string): boolean => {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(guidePrefKey(key)) !== 'true';
  } catch {
    return true; // 사파리 프라이빗 모드 등 localStorage 접근 실패 — 안내를 펼친 기본값으로
  }
};

const writeGuideOpen = (key: string, open: boolean) => {
  try {
    localStorage.setItem(guidePrefKey(key), String(!open));
  } catch {
    /* 저장 실패는 기능에 영향 없음 — 이번 세션에만 적용된다 */
  }
};

interface BulkPasteGridShellProps {
  isOpen: boolean;
  /** 헤더 타이틀 (예: '프로그램 분류표 일괄 관리 및 등록 (엑셀 붙여넣기 지원)') */
  title: string;
  /** 헤더 X 버튼·푸터 취소 버튼 클릭 시 호출 */
  onClose: () => void;
  /** 푸터 일괄 저장 버튼 클릭 시 호출 */
  onSave: () => void;
  /** 입력 칸 추가 버튼 클릭 시 호출 */
  onAddRow: () => void;
  /** 테이블 onPaste 핸들러 (모달별 붙여넣기 매핑 로직) */
  onPaste: (e: React.ClipboardEvent) => void;
  /** 저장 진행 중 여부 (버튼 disabled + 스피너) */
  loading: boolean;
  /** ModalShell max-width 클래스 (완전한 클래스명). 예: 'max-w-5xl' */
  maxWidthClass: string;
  /** 안내 배너 내부 콘텐츠 (접었다 펼치는 영역. 제목 줄은 guideTitle 이 담당한다) */
  guideContent: React.ReactNode;
  /** 접힘 상태를 모달별로 기억하기 위한 키 (예: 'beneficiary') */
  guideStorageKey: string;
  /** 안내 배너 제목 — 접었을 때도 남는 한 줄 */
  guideTitle?: string;
  /** 테이블 <thead> 안의 <tr> 내용 (열 헤더 <th> 들) */
  headerCells: React.ReactNode;
  /** 테이블 <tbody> 내용 (행 렌더) */
  children: React.ReactNode;
  /** 푸터 좌측 건수 안내 문구 (예: '3건 저장 가능 (소분류 필수)') */
  footerCountText: React.ReactNode;
}

export default function BulkPasteGridShell({
  isOpen,
  title,
  onClose,
  onSave,
  onAddRow,
  onPaste,
  loading,
  maxWidthClass,
  guideContent,
  guideStorageKey,
  guideTitle = '엑셀(스프레드시트) 복사/붙여넣기 가이드',
  headerCells,
  children,
  footerCountText,
}: BulkPasteGridShellProps) {
  // 훅은 조기 반환보다 위에 있어야 한다(열고 닫을 때마다 훅 개수가 달라지면 React 가 터진다).
  const [guideOpen, setGuideOpen] = useState(() => readGuideOpen(guideStorageKey));
  const guideBodyId = `bulk-guide-${guideStorageKey}`;

  const toggleGuide = () => {
    setGuideOpen(prev => {
      writeGuideOpen(guideStorageKey, !prev);
      return !prev;
    });
  };

  if (!isOpen) return null;

  return (
    <ModalShell isOpen={isOpen} maxWidthClass={maxWidthClass} containerClassName="h-[90vh]" ariaLabelledBy="bulk-paste-modal-title">
        {/* Header */}
        <div className="px-6 py-4 bg-primary-600 flex items-center justify-between shrink-0">
          <h2 id="bulk-paste-modal-title" className="text-lg font-bold text-white flex items-center gap-2">
            {title}
          </h2>
          <button aria-label="닫기" onClick={onClose} className="text-white/80 hover:text-white transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col p-6 overflow-hidden gap-4">
          {/* Guide — 접을 수 있다. 익숙해진 담당자는 접어 두고 입력 영역을 넓게 쓴다. */}
          <div className={`bg-blue-50 dark:bg-blue-900/20 ${guideOpen ? 'p-4' : 'px-4 py-2'} rounded-xl border border-blue-200 dark:border-blue-800 shrink-0 text-sm text-blue-800 dark:text-blue-300`}>
            <button
              type="button"
              onClick={toggleGuide}
              aria-expanded={guideOpen}
              aria-controls={guideBodyId}
              className="flex items-center gap-2 w-full text-left font-bold hover:opacity-80 transition-opacity"
            >
              <Info className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{guideTitle}</span>
              {guideOpen
                ? <ChevronDown className="w-4 h-4 shrink-0 ml-auto" aria-hidden="true" />
                : <ChevronRight className="w-4 h-4 shrink-0 ml-auto" aria-hidden="true" />}
              <span className="sr-only">{guideOpen ? '안내 접기' : '안내 펼치기'}</span>
            </button>
            {guideOpen && (
              <div id={guideBodyId} className="mt-1 pl-7">
                {guideContent}
              </div>
            )}
          </div>

          {/* Data Grid */}
          <div className="flex-1 overflow-auto rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-900 relative">
            <table className="w-full text-sm text-left relative" onPaste={onPaste}>
              <thead className="sticky top-0 z-10 bg-surface-50 dark:bg-surface-800 text-surface-600 dark:text-surface-300 font-semibold border-b border-surface-200 dark:border-surface-700 shadow-sm">
                <tr>
                  {headerCells}
                </tr>
              </thead>
              <tbody>
                {children}
              </tbody>
            </table>
          </div>

          <div className="flex justify-start">
            <button
              onClick={onAddRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              입력 칸 추가
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-surface-100 dark:border-surface-800 bg-surface-50 dark:bg-surface-800/30 flex justify-end gap-3 shrink-0">
          <div className="mr-auto text-sm text-surface-500 dark:text-surface-400 font-medium flex items-center">
            {footerCountText}
          </div>
          <button onClick={onClose} className="btn btn-outline" disabled={loading}>
            취소
          </button>
          <button onClick={onSave} className="btn btn-primary" disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
            {loading ? '저장 중...' : '일괄 저장'}
          </button>
        </div>
    </ModalShell>
  );
}
