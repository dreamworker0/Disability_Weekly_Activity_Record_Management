/**
 * AskAIModal — 🤖 AI에게 물어보기 모달
 *
 * FAQ + 사용 설명서 기반으로 Gemini가 답변하는 간단한 질의응답 UI
 */
import React, { useState, useRef, useEffect, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { FAQ_ITEMS } from '../../lib/faqData';
import { callWithTokenRefresh } from '../../lib/callable';
import ModalShell from './ModalShell';

interface AskAIModalProps {
    isOpen: boolean;
    onClose: () => void;
}

interface ChatMessage {
    role: 'user' | 'ai';
    text: string;
}

const AskAIModal: React.FC<AskAIModalProps> = ({ isOpen, onClose }) => {
    const [question, setQuestion] = useState('');
    const [loading, setLoading] = useState(false);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [error, setError] = useState('');
    const chatEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const navigate = useNavigate();
    const titleId = useId();

    const renderMessageText = (text: string) => {
        // FAQ 토큰 뒤의 불필요한 줄바꿈만 제거 (앞 줄바꿈은 유지하여 링크가 별도 줄에 표시)
        const cleaned = text
            .replace(/(FAQ\[[a-zA-Z0-9-]+\])\n+/g, '$1 ');

        // 정규식을 캡처 그룹으로 묶어서 split에 활용 (매칭 문자열도 배열에 포함됨)
        const splitRegex = /(FAQ\[[a-zA-Z0-9-]+\])/g;
        const extractIdRegex = /FAQ\[([a-zA-Z0-9-]+)\]/;

        if (!splitRegex.test(cleaned)) {
            // 하위 호환성 (id 없는 경우)
            const oldTarget = '자세한 내용은 FAQ를 참고해주세요.';
            if (!cleaned.includes(oldTarget)) {
                // 일반 줄바꿈 처리
                return cleaned.split('\n').map((line, i, arr) => (
                    <React.Fragment key={i}>{line}{i < arr.length - 1 && <br />}</React.Fragment>
                ));
            }
            
            const parts = cleaned.split(oldTarget);
            return (
                <>
                    {parts.map((part, index) => (
                        <React.Fragment key={index}>
                            {part}
                            {index < parts.length - 1 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        onClose();
                                        navigate('/faq');
                                    }}
                                    className="text-primary-600 dark:text-primary-400 underline decoration-primary-500/30 underline-offset-4 hover:text-primary-700 dark:hover:text-primary-300 font-semibold"
                                >
                                    {oldTarget}
                                </button>
                            )}
                        </React.Fragment>
                    ))}
                </>
            );
        }

        const parts = cleaned.split(splitRegex);
        
        return (
            <>
                {parts.map((part, index) => {
                    const match = part.match(extractIdRegex);
                    if (match) {
                        const id = match[1];
                        const faqItem = FAQ_ITEMS.find((item) => item.id === id);
                        const buttonLabel = faqItem ? `[FAQ: ${faqItem.question}]` : `[FAQ 보러가기]`;
                        return (
                            <button
                                key={index}
                                type="button"
                                onClick={() => {
                                    onClose();
                                    navigate(`/faq#${id}`);
                                }}
                                className="inline text-primary-600 dark:text-primary-400 underline decoration-primary-500/30 underline-offset-4 hover:text-primary-700 dark:hover:text-primary-300 font-semibold"
                            >
                                {buttonLabel}
                            </button>
                        );
                    }
                    // 일반 텍스트 내 줄바꿈 처리
                    return (
                        <React.Fragment key={index}>
                            {part.split('\n').map((line, i, arr) => (
                                <React.Fragment key={i}>{line}{i < arr.length - 1 && <br />}</React.Fragment>
                            ))}
                        </React.Fragment>
                    );
                })}
            </>
        );
    };

    useEffect(() => {
        if (isOpen) {
            if (textareaRef.current) {
                setTimeout(() => textareaRef.current?.focus(), 200);
            }
        } else {
            setQuestion('');
            setMessages([]);
            setError('');
            setLoading(false);
        }
    }, [isOpen]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = question.trim();
        if (!trimmed || loading) return;

        setError('');
        setMessages(prev => [...prev, { role: 'user', text: trimmed }]);
        setQuestion('');
        setLoading(true);

        try {
            const result = await callWithTokenRefresh<{ question: string }, { answer: string }>(
                'askAI',
                { question: trimmed },
                // 서버(askAI) 제한 60초보다 조금 길게 — Claude 가 늦어 Gemini 로 넘어간 답까지 받는다.
                { timeout: 65000 },
            );
            setMessages(prev => [...prev, { role: 'ai', text: result.data.answer }]);
        } catch (err: unknown) {
            const error = err as { code?: string; message?: string };
            if (error.code === 'functions/resource-exhausted') {
                setError('질문이 너무 많습니다. 잠시 후 다시 시도해주세요.');
            } else {
                setError('답변을 가져오지 못했습니다. 다시 시도해주세요.');
            }
        } finally {
            setLoading(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit(e);
        }
    };

    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            maxWidthClass="max-w-lg"
            // 모바일(sm 미만)은 하단 시트: 아래에 붙이고 여백·아래 모서리 둥글림을 없앤다.
            backdropClassName="max-sm:items-end max-sm:p-0"
            containerClassName="max-h-[85vh] max-sm:rounded-b-none !shadow-2xl"
            // 자유 입력 모달(질문 입력 + 대화 내용): closeOnEsc·closeOnBackdrop 둘 다 끈다.
            // 초안 보존 장치가 없어 ESC/바깥 클릭 한 번에 입력이 날아감 — accessibility §3.2 예외. 닫기는 헤더 X 로만.
            ariaLabelledBy={titleId}
        >

                {/* 헤더 */}
                <div className="flex items-center justify-between p-4 border-b border-surface-100 dark:border-surface-700">
                    <div className="flex items-center gap-2">
                        <span className="text-xl">🤖</span>
                        <h2 id={titleId} className="text-lg font-bold text-surface-900 dark:text-surface-100">AI에게 물어보기</h2>
                    </div>
                    <button onClick={onClose} className="btn-icon text-surface-500 hover:text-surface-600 dark:text-surface-400" aria-label="닫기">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* 채팅 영역 */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3" style={{ minHeight: '200px', maxHeight: '50vh' }}>
                    {messages.length === 0 && !loading && (
                        <div className="text-center py-8 space-y-3">
                            <div className="text-4xl">💬</div>
                            <p className="text-sm text-surface-500 dark:text-surface-400">
                                앱 사용 방법이나 기능에 대해 물어보세요!
                            </p>
                            <div className="flex flex-wrap justify-center gap-2">
                                {['담당자 매칭은 어떻게 하나요?', '활동 기록은 어떻게 수정하나요?', '다크 모드 설정'].map(q => (
                                    <button
                                        key={q}
                                        onClick={() => setQuestion(q)}
                                        className="text-xs px-3 py-1.5 rounded-full bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400 hover:bg-primary-100 dark:hover:bg-primary-800/40 transition-colors"
                                    >
                                        {q}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {messages.map((msg, i) => (
                        <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                                msg.role === 'user'
                                    ? 'bg-primary-500 text-white rounded-br-md'
                                    : 'bg-surface-100 dark:bg-surface-700 text-surface-800 dark:text-surface-200 rounded-bl-md'
                            }`}>
                                {msg.role === 'ai' && <span className="mr-1">🤖</span>}
                                {msg.role === 'ai' ? renderMessageText(msg.text) : msg.text}
                            </div>
                        </div>
                    ))}

                    {loading && (
                        <div className="flex justify-start">
                            <div className="bg-surface-100 dark:bg-surface-700 rounded-2xl rounded-bl-md px-4 py-3 flex items-center gap-2">
                                <span className="w-4 h-4 spinner" />
                                <span className="text-sm text-surface-500 dark:text-surface-400">생각하는 중...</span>
                            </div>
                        </div>
                    )}

                    {error && (
                        <div className="text-center text-xs text-red-500 dark:text-red-400 py-1">
                            {error}
                        </div>
                    )}

                    <div ref={chatEndRef} />
                </div>

                {/* 입력 영역 */}
                <form onSubmit={handleSubmit} className="p-3 border-t border-surface-100 dark:border-surface-700">
                    <div className="flex items-end gap-2">
                        <textarea
                            ref={textareaRef}
                            value={question}
                            onChange={(e) => setQuestion(e.target.value.slice(0, 500))}
                            onKeyDown={handleKeyDown}
                            placeholder="질문을 입력하세요..."
                            rows={1}
                            className="flex-1 resize-none rounded-xl border border-surface-200 dark:border-surface-600 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 dark:focus:ring-primary-500"
                            disabled={loading}
                        />
                        <button
                            type="submit"
                            disabled={!question.trim() || loading}
                            className="shrink-0 w-10 h-10 rounded-xl bg-primary-500 text-white flex items-center justify-center disabled:opacity-40 hover:bg-primary-600 transition-colors"
                        >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5" />
                            </svg>
                        </button>
                    </div>
                    <p className="text-[10px] text-surface-500 dark:text-surface-400 mt-1.5 text-center">
                        AI 답변은 FAQ와 설명서를 기반으로 합니다 · {question.length}/500
                    </p>
                </form>
        </ModalShell>
    );
};

export default AskAIModal;
