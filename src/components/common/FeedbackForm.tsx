/**
 * FeedbackForm — 건의하기 모달 컴포넌트
 * 텍스트 + 이미지(최대 3장) 첨부 가능
 */
import React, { useState, useRef, useEffect, useId } from 'react';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '../../lib/firebase';
import { createFeedback } from '../../lib/firestore/feedbacks';
import { useAuth } from '../../hooks/useAuth';
import type { CreateFeedbackData } from '../../types/feedback';
import AskAIModal from './AskAIModal';
import ModalShell from './ModalShell';
import { logger } from '../../lib/logger';

interface FeedbackFormProps {
    onClose: () => void;
}

interface ImageFile {
    file: File;
    preview: string;
}

export default function FeedbackForm({ onClose }: FeedbackFormProps) {
    const { user, userData } = useAuth();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const successTitleId = useId();
    const formTitleId = useId();

    // 모달 열릴 때 의견 내용 textarea에 포커스
    useEffect(() => {
        textareaRef.current?.focus();
    }, []);

    const [message, setMessage] = useState('');
    const [images, setImages] = useState<ImageFile[]>([]); // { file, preview }
    const [sending, setSending] = useState(false);
    const [success, setSuccess] = useState(false);
    const [error, setError] = useState('');
    const [showAskAI, setShowAskAI] = useState(false);

    const compressImage = async (file: File): Promise<File> => {
        try {
            // 압축 라이브러리(~20KB gz)는 첨부 시점에만 로드
            const { default: imageCompression } = await import('browser-image-compression');
            return await imageCompression(file, {
                maxSizeMB: 1,
                maxWidthOrHeight: 1200,
                // 웹워커 금지 — CDN importScripts가 CSP에 차단됨 (add-storage-upload 스킬 §2)
                useWebWorker: false,
                fileType: 'image/jpeg'
            });
        } catch (e) {
            logger.error('피드백 첨부 이미지 압축 실패:', e);
            return file; // 실패 시 원본
        }
    };

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        if (images.length + files.length > 3) {
            setError('이미지는 최대 3장까지 첨부할 수 있습니다.');
            return;
        }

        for (const file of files) {
            if (!['image/jpeg', 'image/png', 'image/jpg'].includes(file.type)) {
                setError('JPG 또는 PNG 이미지만 업로드 가능합니다.');
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                setError('이미지 크기는 5MB 이하여야 합니다.');
                return;
            }
        }

        setError('');
        const newImages = files.map(file => ({
            file,
            preview: URL.createObjectURL(file),
        }));
        setImages(prev => [...prev, ...newImages]);

        // 파일 입력 리셋
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const removeImage = (index: number) => {
        setImages(prev => {
            const removed = prev[index];
            URL.revokeObjectURL(removed.preview);
            return prev.filter((_, i) => i !== index);
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!message.trim()) {
            setError('의견을 입력해주세요.');
            return;
        }

        if (!user) {
            setError('로그인이 필요합니다.');
            return;
        }

        setSending(true);
        setError('');

        try {
            // 이미지 업로드
            const imageUrls: string[] = [];
            for (let i = 0; i < images.length; i++) {
                const compressed = await compressImage(images[i].file);
                const timestamp = Date.now();
                const storageRef = ref(storage, `feedbacks/${user.uid}/${timestamp}_${i}.jpg`);
                await uploadBytes(storageRef, compressed);
                const url = await getDownloadURL(storageRef);
                imageUrls.push(url);
            }

            // Firestore에 피드백 저장
            const feedbackData: CreateFeedbackData = {
                message: message.trim(),
                imageUrls,
                userEmail: user.email || '',
                userName: user.displayName || userData?.name || '',
                organizationId: userData?.organizationId || '',
                authorUid: user.uid,
            };

            await createFeedback(feedbackData);

            setSuccess(true);

            // 2초 후 자동 닫기
            setTimeout(() => {
                onClose?.();
            }, 2000);
        } catch (err) {
            logger.error('피드백 전송 실패:', err);
            setError('전송 중 오류가 발생했습니다. 다시 시도해주세요.');
        } finally {
            setSending(false);
        }
    };

    if (success) {
        return (
            <ModalShell
                isOpen
                onClose={onClose}
                maxWidthClass="max-w-sm"
                containerClassName="animate-scale-in"
                closeOnBackdrop
                closeOnEsc
                ariaLabelledBy={successTitleId}
            >
                <div className="p-8 text-center">
                    <div className="w-16 h-16 mx-auto mb-4 bg-accent-100 rounded-full flex items-center justify-center">
                        <svg className="w-8 h-8 text-accent-600" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                        </svg>
                    </div>
                    <h3 id={successTitleId} className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-1">건의가 전송되었습니다!</h3>
                    <p className="text-sm text-surface-500 dark:text-surface-400">소중한 의견 감사합니다.</p>
                </div>
            </ModalShell>
        );
    }

    return (
        <>
        <ModalShell
            // AI 모달을 여는 동안은 이 모달을 잠시 닫는다(입력 상태는 이 컴포넌트 state 라 유지).
            // 두 ModalShell 이 동시에 열리면 포커스 트랩 두 개가 서로 포커스를 뺏고,
            // 카드 안에 넣으면 role="dialog" 가 중첩된다(accessibility §3).
            isOpen={!showAskAI}
            onClose={onClose}
            maxWidthClass="max-w-lg"
            containerClassName="max-h-[90vh] animate-scale-in"
            // 자유 입력 모달(건의 내용): closeOnEsc·closeOnBackdrop 둘 다 끈다.
            // 초안 보존 장치가 없어 ESC/바깥 클릭 한 번에 입력이 날아감 — accessibility §3.2 예외. 닫기는 헤더 X·취소 버튼으로만.
            ariaLabelledBy={formTitleId}
        >
            <div className="overflow-y-auto">
                {/* 헤더 */}
                <div className="flex items-center justify-between p-5 border-b border-surface-100 dark:border-surface-700">
                    <h2 id={formTitleId} className="text-lg font-bold text-surface-900 dark:text-surface-100">개발자에게 건의하기</h2>
                    <button onClick={onClose} className="btn-icon text-surface-500 hover:text-surface-600 dark:text-surface-400" aria-label="닫기">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* AI 안내 */}
                <div className="mx-5 mt-4 px-4 py-3 rounded-xl bg-primary-50 dark:bg-primary-900/20 border border-primary-100 dark:border-primary-800">
                    <button
                        type="button"
                        onClick={() => setShowAskAI(true)}
                        className="w-full text-left flex items-center gap-2 text-sm text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 transition-colors"
                    >
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
                        </svg>
                        <span><strong className="underline">AI에게 먼저 물어보기</strong></span>
                    </button>
                </div>

                {/* 답변 알림 안내 */}
                <div className="mx-5 mt-2 flex items-center gap-1.5 text-xs text-surface-500 dark:text-surface-400">
                    <span>💬</span>
                    <span>보내신 의견에 대한 답변은 화면 우상단 알림으로 전달됩니다.</span>
                </div>

                {/* 폼 */}
                <form onSubmit={handleSubmit} className="p-5 space-y-4">
                    <div>
                        <label htmlFor="feedback-message" className="label">건의 내용 <span className="text-red-500">*</span></label>
                        <textarea
                            id="feedback-message"
                            ref={textareaRef}
                            value={message}
                            onChange={e => setMessage(e.target.value)}
                            className="input min-h-[120px] resize-y"
                            placeholder="개선 사항, 요청 기능, 오류 신고 등 자유롭게 작성해주세요."
                            maxLength={2000}
                        />
                        <p className="text-xs text-surface-500 dark:text-surface-400 mt-1 text-right">{message.length}/2000</p>
                    </div>

                    {/* 이미지 첨부 */}
                    <div role="group" aria-labelledby="image-upload-label">
                        <span id="image-upload-label" className="label block mb-2 font-medium">이미지 첨부 (선택, 최대 3장)</span>
                        <div className="flex gap-3 flex-wrap">
                            {images.map((img, idx) => (
                                <div key={idx} className="relative w-20 h-20 rounded-xl overflow-hidden border border-surface-200 dark:border-surface-600 group">
                                    <img src={img.preview} alt={`첨부 ${idx + 1}`} className="w-full h-full object-cover" />
                                    {/* 호버 전용(opacity-0 group-hover)이면 터치 화면·키보드에서는 보이지 않는다.
                                        기본은 보이고, 마우스가 있는 기기(hover 지원)에서만 호버로 드러낸다.
                                        터치 영역은 48px 로 두고 표시용 원만 작게 그린다. */}
                                    <button
                                        type="button"
                                        onClick={() => removeImage(idx)}
                                        aria-label={`첨부 ${idx + 1} 삭제`}
                                        className="absolute -top-2 -right-2 w-12 h-12 flex items-start justify-end p-2.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity focus:outline-none"
                                    >
                                        <span className="w-5 h-5 bg-red-500 dark:bg-red-600 text-white rounded-full flex items-center justify-center shadow ring-2 ring-white dark:ring-surface-800 group-focus-visible:ring-primary-500">
                                        <svg className="w-3 h-3" aria-hidden="true" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                                        </svg>
                                        </span>
                                    </button>
                                </div>
                            ))}

                            {images.length < 3 && (
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="w-20 h-20 rounded-xl border-2 border-dashed border-surface-200 dark:border-surface-600 hover:border-primary-300 hover:bg-primary-50/30 flex flex-col items-center justify-center transition-all"
                                >
                                    <svg className="w-6 h-6 text-surface-300" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                                    </svg>
                                    <span className="text-[10px] text-surface-500 dark:text-surface-400 mt-0.5">추가</span>
                                </button>
                            )}
                        </div>
                        <input
                            id="feedback-image-upload"
                            ref={fileInputRef}
                            type="file"
                            accept="image/jpeg,image/png"
                            multiple
                            onChange={handleImageChange}
                            className="hidden"
                            aria-hidden="true"
                        />
                    </div>

                    {error && (
                        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-4 py-3 text-sm text-red-600 dark:text-red-400 animate-slide-down">
                            {error}
                        </div>
                    )}

                    <div className="flex gap-3 pt-2">
                        <button type="button" onClick={onClose} className="btn-secondary flex-1">
                            취소
                        </button>
                        <button type="submit" disabled={sending} className="btn-primary flex-1">
                            {sending ? (
                                <span className="flex items-center justify-center gap-2">
                                    <span className="w-4 h-4 spinner" />전송 중...
                                </span>
                            ) : '건의 보내기'}
                        </button>
                    </div>
                </form>
            </div>
        </ModalShell>
        <AskAIModal isOpen={showAskAI} onClose={() => setShowAskAI(false)} />
        </>
    );
}
