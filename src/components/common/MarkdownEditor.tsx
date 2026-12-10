import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import MarkdownText from './MarkdownText';
import { toggleWrap, toggleLinePrefix, insertLink, type EditResult } from '../../lib/markdownEditing';

/**
 * 마크다운 입력 칸 — 서식 단추 줄 + [쓰기]/[미리보기] 탭 (GitHub 댓글 칸과 같은 방식)
 *
 * ⚠️ **운영자(최고 관리자) 답변 칸 전용**이다. 사용자 건의·문의 입력 칸에는 붙이지 않는다 —
 * 사용자 글은 짧고, 단추를 누르면 `**글자**` 기호가 그대로 보여 "글이 깨졌다"고 여기기 쉽고,
 * 휴대폰에서 창이 복잡해진다(같은 뼈대의 다른 앱에서 붙였다가 되돌렸다). 사용자 글은 표시만 마크다운으로 한다.
 *
 * 워드처럼 바로 보이는 편집기(WYSIWYG)는 쓰지 않는다. 라이브러리가 무겁고, 그 편집기가 만드는
 * 마크다운이 src/lib/miniMarkdown.ts 의 해석과 어긋날 수 있다. 단추는 기호를 대신 쳐 줄 뿐이고,
 * 미리보기는 알림함·운영자 화면과 같은 MarkdownText 로 그린다.
 *
 * 단축키: Ctrl/⌘+B 굵게, Ctrl/⌘+I 기울임, Ctrl/⌘+K 링크.
 */
interface MarkdownEditorProps {
    id: string;
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** 글자 수 상한 — 단추로 넣은 기호 때문에 넘게 되면 그 서식은 적용하지 않는다 */
    maxLength?: number;
    /** 처음 나타날 때 한 번만 입력 칸에 포커스한다(autoFocus 속성 대신 — 다시 그려질 때 포커스를 빼앗지 않게) */
    focusOnMount?: boolean;
    /** 칸 아래 안내문 등 바깥 설명의 id — 서식 도움말과 함께 textarea의 aria-describedby 로 묶인다 */
    describedBy?: string;
    textareaClassName?: string;
}

type Action = (text: string, start: number, end: number) => EditResult;

interface ToolButton {
    key: string;
    label: string;
    /** title 에 보이는 단축키 */
    shortcut?: string;
    /** 단추에 보이는 글자 */
    glyph: string;
    glyphClass?: string;
    action: Action;
}

const TOOLS: ToolButton[] = [
    { key: 'bold', label: '굵게', shortcut: 'Ctrl+B', glyph: 'B', glyphClass: 'font-bold', action: (t, s, e) => toggleWrap(t, s, e, '**', '굵은 글자') },
    { key: 'italic', label: '기울임', shortcut: 'Ctrl+I', glyph: 'I', glyphClass: 'italic font-serif', action: (t, s, e) => toggleWrap(t, s, e, '*', '기울인 글자') },
    { key: 'heading', label: '제목', glyph: 'H', glyphClass: 'font-bold', action: (t, s, e) => toggleLinePrefix(t, s, e, 'heading') },
    { key: 'bullet', label: '목록', glyph: '•', glyphClass: 'text-lg leading-none', action: (t, s, e) => toggleLinePrefix(t, s, e, 'bullet') },
    { key: 'ordered', label: '번호 목록', glyph: '1.', action: (t, s, e) => toggleLinePrefix(t, s, e, 'ordered') },
    { key: 'quote', label: '인용', glyph: '❝', action: (t, s, e) => toggleLinePrefix(t, s, e, 'quote') },
    { key: 'code', label: '코드', glyph: '</>', glyphClass: 'font-mono text-xs', action: (t, s, e) => toggleWrap(t, s, e, '`', '코드') },
    { key: 'link', label: '링크', shortcut: 'Ctrl+K', glyph: '🔗', action: insertLink },
];

const SHORTCUTS: Record<string, string> = { b: 'bold', i: 'italic', k: 'link' };

const titleOf = (t: ToolButton) => (t.shortcut ? `${t.label} (${t.shortcut})` : t.label);

export default function MarkdownEditor({
    id,
    value,
    onChange,
    placeholder,
    maxLength,
    focusOnMount = false,
    describedBy,
    textareaClassName = '',
}: MarkdownEditorProps) {
    const [mode, setMode] = useState<'write' | 'preview'>('write');
    const [notice, setNotice] = useState('');
    const ref = useRef<HTMLTextAreaElement>(null);
    // 단추로 글을 바꾼 뒤 되돌릴 선택 범위 — 값이 다시 그려진 다음에 걸어야 한다
    const pendingSelection = useRef<[number, number] | null>(null);
    const helpId = `${id}-md-help`;
    // 처음 값만 본다 — 다시 그려질 때마다 포커스를 가져가면 다른 칸을 쓰던 사람이 방해받는다
    const initialFocus = useRef(focusOnMount);

    useEffect(() => {
        if (initialFocus.current) ref.current?.focus();
    }, []);

    useLayoutEffect(() => {
        const sel = pendingSelection.current;
        const el = ref.current;
        if (!sel || !el) return;
        pendingSelection.current = null;
        el.focus();
        el.setSelectionRange(sel[0], sel[1]);
    }, [value]);

    const apply = (action: Action) => {
        const el = ref.current;
        if (!el) return;
        const result = action(value, el.selectionStart, el.selectionEnd);
        if (maxLength !== undefined && result.text.length > maxLength && result.text.length > value.length) {
            setNotice(`글자 수 제한(${maxLength.toLocaleString()}자)을 넘어 서식을 넣지 않았어요.`);
            return;
        }
        setNotice('');
        pendingSelection.current = [result.selectionStart, result.selectionEnd];
        onChange(result.text);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const toolKey = SHORTCUTS[e.key.toLowerCase()];
        const tool = toolKey && TOOLS.find(t => t.key === toolKey);
        if (!tool) return;
        e.preventDefault();
        apply(tool.action);
    };

    const tabClass = (active: boolean) =>
        `px-3 py-1.5 min-h-[36px] rounded-lg text-sm font-medium transition-colors ${active
            ? 'bg-white dark:bg-surface-700 text-surface-800 dark:text-surface-100 shadow-sm'
            : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'}`;

    return (
        <div>
            <div className="rounded-xl border border-surface-200 dark:border-surface-600 bg-white dark:bg-surface-700 focus-within:ring-2 focus-within:ring-primary-300 dark:focus-within:ring-primary-700 transition-all">
                <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 border-b border-surface-200 dark:border-surface-600 bg-surface-50 dark:bg-surface-800/60 rounded-t-xl">
                    <div className="flex gap-1 p-0.5 rounded-lg bg-surface-100 dark:bg-surface-800">
                        <button type="button" aria-pressed={mode === 'write'} onClick={() => setMode('write')} className={tabClass(mode === 'write')}>
                            쓰기
                        </button>
                        <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')} className={tabClass(mode === 'preview')}>
                            미리보기
                        </button>
                    </div>
                    {mode === 'write' && (
                        <div className="flex flex-wrap gap-0.5" role="toolbar" aria-label="서식">
                            {TOOLS.map(t => (
                                <button
                                    key={t.key}
                                    type="button"
                                    title={titleOf(t)}
                                    aria-label={t.label}
                                    aria-keyshortcuts={t.shortcut?.replace('Ctrl', 'Control')}
                                    // 단추를 눌러도 입력 칸의 선택이 풀리지 않게 한다
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => apply(t.action)}
                                    className="min-w-[36px] min-h-[36px] px-2 rounded-lg text-sm text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
                                >
                                    <span aria-hidden="true" className={t.glyphClass}>{t.glyph}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {mode === 'write' ? (
                    <textarea
                        id={id}
                        ref={ref}
                        value={value}
                        onChange={e => { setNotice(''); onChange(e.target.value); }}
                        onKeyDown={onKeyDown}
                        placeholder={placeholder}
                        maxLength={maxLength}
                        aria-describedby={[helpId, describedBy].filter(Boolean).join(' ')}
                        className={`block w-full p-3 rounded-b-xl bg-transparent border-0 focus:ring-0 focus:outline-none resize-y text-sm md:text-base text-surface-700 dark:text-surface-300 ${textareaClassName}`}
                    />
                ) : (
                    <div className="p-3 min-h-[200px]" aria-live="polite">
                        {value.trim()
                            ? <MarkdownText text={value} className="text-sm md:text-base text-surface-700 dark:text-surface-300" />
                            : <p className="text-sm text-surface-500 dark:text-surface-400">미리 볼 내용이 없어요.</p>}
                    </div>
                )}
            </div>
            <p id={helpId} className="mt-1 text-xs text-surface-500 dark:text-surface-400">
                **굵게**, *기울임*, - 목록, 1. 번호 목록, &gt; 인용, [글자](주소) 서식을 쓸 수 있어요. 받는 분 화면과 메일에 서식대로 보입니다.
            </p>
            <p role="status" aria-live="polite" className={notice ? 'mt-1 text-xs text-amber-600 dark:text-amber-400' : 'sr-only'}>
                {notice}
            </p>
        </div>
    );
}
