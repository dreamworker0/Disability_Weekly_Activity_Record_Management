/**
 * useOrgApplication — 기관 사용 신청 폼 로직 훅
 * 폼 상태, 파일 처리(검증/압축/드래그), 제출(익명로그인+업로드+OCR) 관리
 */
import { useState, useRef, useCallback } from 'react';
// 비인증 경로(기관 신청)라 경량 모듈을 쓴다 — 같은 Auth 인스턴스다.
import { auth as firebaseAuth } from '../lib/firebaseAuth';
import { callWithTokenRefresh } from '../lib/callable';
import { logger } from '../lib/logger';

// 허용 파일 타입
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/jpg', 'application/pdf'];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

/**
 * 이미지 압축 (최대 1200px, JPEG)
 */
async function compressImage(file: File): Promise<File> {
    try {
        // 압축 라이브러리(~20KB gz)는 파일 선택 시점에만 로드 — 경량 /apply 첫 로드에서 제외
        const { default: imageCompression } = await import('browser-image-compression');
        return await imageCompression(file, {
            maxSizeMB: 1,
            maxWidthOrHeight: 1200,
            // 웹워커 금지 — blob 워커가 CDN(jsdelivr)에서 자기 자신을 importScripts 하다
            // CSP script-src에 차단되고 결국 메인 스레드로 폴백된다 (Sentry CSP 노이즈만 남음)
            useWebWorker: false,
            fileType: 'image/jpeg'
        });
    } catch (e) {
        logger.warn('[useOrgApplication] 이미지 압축 실패 — 원본으로 진행', e);
        return file;
    }
}

/**
 * File을 Base64 문자열로 변환 (data: MIME;base64, 포맷)
 */
async function fileToBase64(file: File | Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result);
            } else {
                reject(new Error('파일 읽기 실패(결과가 문자열이 아님)'));
            }
        };
        reader.onerror = error => reject(error);
        reader.readAsDataURL(file);
    });
}

/**
 * 전화번호 포맷팅 (000-0000-0000)
 */
export function formatPhoneNumber(value: string) {
    const nums = value.replace(/[^0-9]/g, '').slice(0, 11);
    if (nums.length <= 3) return nums;
    if (nums.length <= 7) return `${nums.slice(0, 3)}-${nums.slice(3)}`;
    return `${nums.slice(0, 3)}-${nums.slice(3, 7)}-${nums.slice(7)}`;
}

/**
 * 휴대폰 번호인지(010·011·016~019, 하이픈 무관).
 * 승인되면 초대 코드가 이 번호로 카카오 알림톡으로 간다 — 사무실 유선 번호면 받지 못한다.
 * 서버(functions/src/api/submitOrgApplication.ts)도 같은 규칙으로 거른다.
 */
export function isMobilePhone(value: string) {
    return /^01[016789]\d{7,8}$/.test(value.replace(/[\s-]/g, ''));
}

export const MOBILE_PHONE_ERROR = '카카오톡을 받을 수 있는 휴대폰 번호(010 등)를 입력해 주세요.';

export default function useOrgApplication() {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const currentUser = firebaseAuth.currentUser;

    // 폼 상태
    const [form, setForm] = useState({
        applicantName: currentUser?.displayName || '',
        orgName: '',
        applicantEmail: currentUser?.email || '',
        applicantPhone: '',
        message: '',
    });
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [ocrStatus, setOcrStatus] = useState(''); // '' | 'uploading' | 'analyzing' | 'done'
    const [error, setError] = useState('');
    const [isDragging, setIsDragging] = useState(false);
    const [success, setSuccess] = useState(false);
    const [agreeTerms, setAgreeTerms] = useState(false);
    const [agreePrivacy, setAgreePrivacy] = useState(false);

    // 폼 입력 핸들러
    const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setForm(prev => ({ ...prev, [e.target.name]: e.target.value }));
    }, []);

    const handlePhoneChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const formatted = formatPhoneNumber(e.target.value);
        setForm(prev => ({ ...prev, applicantPhone: formatted }));
    }, []);

    // 파일 검증 및 설정
    const processFile = useCallback((file: File | undefined) => {
        if (!file) return;
        if (!ALLOWED_TYPES.includes(file.type)) {
            setError('JPG, PNG 이미지 또는 PDF 파일만 업로드 가능합니다.');
            return;
        }
        if (file.size > MAX_FILE_SIZE) {
            setError('파일 크기는 5MB 이하여야 합니다.');
            return;
        }
        setError('');
        setImageFile(file);
        setImagePreview(URL.createObjectURL(file));
    }, []);

    const handleImageChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        processFile(e.target.files?.[0]);
    }, [processFile]);

    // 드래그 앤 드롭
    const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
    }, []);

    const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
    }, []);

    const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        processFile(e.dataTransfer.files[0]);
    }, [processFile]);

    // 제출
    const handleSubmit = useCallback(async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        if (!form.orgName || !form.applicantName || !form.applicantEmail || !form.applicantPhone) {
            setError('필수 항목을 모두 입력해주세요.');
            return;
        }

        if (!isMobilePhone(form.applicantPhone)) {
            setError(MOBILE_PHONE_ERROR);
            return;
        }

        if (!imageFile) {
            setError('비영리 증빙서류를 업로드해주세요.');
            return;
        }

        // 체크박스의 required 가 먼저 막지만, 브라우저 검증을 건너뛴 제출에도 대비한다
        if (!agreeTerms || !agreePrivacy) {
            setError('이용약관과 개인정보 처리방침에 동의해 주세요.');
            return;
        }

        setLoading(true);
        setError('');

        try {
            // 1. 파일 압축 및 변환
            let fileToUpload: File | Blob = imageFile;
            let finalMimeType = imageFile.type;

            if (imageFile.type.startsWith('image/')) {
                setOcrStatus('uploading');
                fileToUpload = await compressImage(imageFile) as Blob;
                finalMimeType = 'image/jpeg';
            }

            const base64Data = await fileToBase64(fileToUpload);

            // 2. Cloud Functions Callable 호출 (기관 생성 + Storage 업로드)
            setOcrStatus('uploading');
            await callWithTokenRefresh('submitOrgApplication', {
                orgName: form.orgName.trim(),
                applicantName: form.applicantName.trim(),
                applicantEmail: form.applicantEmail.trim(),
                applicantPhone: form.applicantPhone.trim(),
                message: form.message.trim(),
                imageBase64: base64Data,
                imageMimeType: finalMimeType,
            }, {
                // 서버 함수 제한(120초)과 맞춘다. SDK 기본 70초로 두면 AI 서류 확인이 늦을 때
                // 화면은 실패로 끝나는데 서버는 접수를 마쳐, 신청자가 다시 제출하게 된다.
                timeout: 120_000,
            });

            // 완료
            setOcrStatus('done');
            setSuccess(true);
        } catch (err: unknown) {
            if (err instanceof Error) {
                const errorMsg = err.message;
                const code = (err as { code?: string }).code;
                if (errorMsg.includes('resource-exhausted') || errorMsg.includes('요청이 너무 많습니다')) {
                    setError('요청 횟수를 초과했습니다. 나중에 다시 시도해주세요.');
                } else if (code === 'functions/failed-precondition' || code === 'functions/invalid-argument') {
                    // invalid-argument 도 서버가 고칠 곳을 한국어로 담아 보낸다(parseInput —
                    // 예: 휴대폰 번호가 아님). 화면 검증을 건너뛴 이전 번들에서도 이유가 보인다.
                    // 서버가 "무엇을 고쳐야 하는지" 를 담아 보낸 안내다(예: 증빙서류가
                    // 아닌 파일). 일반 문구로 덮으면 신청자는 같은 파일로 재시도만
                    // 반복하게 되고, 정작 서류를 바꿔야 한다는 걸 알 수 없다.
                    setError(errorMsg);
                } else {
                    setError('신청 중 오류가 발생했습니다. 다시 시도해주세요.');
                }
            } else {
                setError('신청을 보내지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.');
            }
            logger.error('[useOrgApplication] 기관 신청 제출 실패', err);
        } finally {
            setLoading(false);
            setOcrStatus('');
        }
    }, [form, imageFile, agreeTerms, agreePrivacy]);

    const handleGoBack = useCallback(async (navigate: (path: string) => void) => {
        navigate('/');
    }, []);

    return {
        // 상태
        form, imageFile, imagePreview, loading, ocrStatus,
        error, isDragging, success, agreeTerms, agreePrivacy,
        fileInputRef, currentUser,
        // 세터
        setAgreeTerms, setAgreePrivacy,
        // 핸들러
        handleChange, handlePhoneChange, handleImageChange,
        handleDragOver, handleDragLeave, handleDrop,
        handleSubmit, handleGoBack,
    };
}
