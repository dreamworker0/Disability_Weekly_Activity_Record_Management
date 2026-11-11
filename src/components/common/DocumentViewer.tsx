/**
 * DocumentViewer — 기관 증빙서류(이미지/PDF) 표시 컴포넌트
 * OrgCard, OrgAppCard(superAdmin 심사 화면)에서 공통 사용
 *
 * 파일은 getOrgDocument 콜러블로 받아 blob URL 로 띄운다. 링크(다운로드 토큰 URL)를 직접 쓰지 않는 이유는
 * src/lib/orgDocument.ts 참고. blob URL 은 이 화면을 연 동안에만 살아 있고, 닫으면 해제한다.
 */
import { useEffect, useState } from 'react';
import { fetchOrgDocument } from '../../lib/orgDocument';

interface DocumentViewerProps {
    orgId: string;
    /** 클릭 이벤트 전파 차단 여부 (아코디언 내부 등) */
    stopPropagation?: boolean;
}

type ViewState =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; url: string; isPdf: boolean };

function errorMessage(err: unknown): string {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'functions/not-found') {
        return '증빙서류가 없습니다. 보존기간이 지나 파기되었을 수 있습니다.';
    }
    if (code === 'functions/permission-denied') {
        return '증빙서류를 열람할 권한이 없습니다.';
    }
    return '증빙서류를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

export default function DocumentViewer({ orgId, stopPropagation }: DocumentViewerProps) {
    const [state, setState] = useState<ViewState>({ kind: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const handleClick = stopPropagation ? (e: React.MouseEvent) => e.stopPropagation() : undefined;

    useEffect(() => {
        let cancelled = false;
        let objectUrl: string | null = null;
        setState({ kind: 'loading' });
        fetchOrgDocument(orgId)
            .then(({ blob, isPdf }) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setState({ kind: 'ready', url: objectUrl, isPdf });
            })
            .catch((err: unknown) => {
                if (!cancelled) setState({ kind: 'error', message: errorMessage(err) });
            });
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [orgId, attempt]);

    if (state.kind === 'loading') {
        return (
            <p role="status" className="mt-2 text-sm text-surface-500 dark:text-surface-400">
                증빙서류를 불러오는 중…
            </p>
        );
    }

    if (state.kind === 'error') {
        return (
            <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-600 dark:text-red-400">
                <span>{state.message}</span>
                <button
                    type="button"
                    onClick={(e) => { handleClick?.(e); setAttempt((n) => n + 1); }}
                    className="px-2 py-1 rounded-md border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-900/30"
                >
                    다시 시도
                </button>
            </div>
        );
    }

    if (state.isPdf) {
        return (
            <a
                href={state.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleClick}
                className="mt-2 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 border border-primary-200 dark:border-primary-700 hover:bg-primary-100 dark:hover:bg-primary-900/30 transition-colors text-sm font-medium animate-slide-down"
            >
                PDF 증빙서류 보기 (새 창)
            </a>
        );
    }

    return (
        <button type="button" onClick={handleClick} className="mt-2 block cursor-pointer" aria-label="증빙서류 크게 보기">
            <img
                src={state.url}
                alt="증빙서류"
                className="max-w-md rounded-lg border border-surface-200 dark:border-surface-600 animate-slide-down"
            />
        </button>
    );
}
