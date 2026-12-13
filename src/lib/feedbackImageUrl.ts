/**
 * 건의 첨부 사진 주소 검사 — 우리 저장소의 작성자 본인 폴더 사진만 화면에 띄운다 (보안 점검 13번).
 *
 * `feedbacks.imageUrls` 는 작성자가 직접 쓰는 값이다. 외부 주소를 넣어 두면 운영자가 건의를 여는
 * 순간 브라우저가 그 주소를 불러와 운영자의 접속 위치(IP)·시각이 상대 서버에 남는다.
 * 서버 쪽 같은 검사는 functions/src/utils/feedbackImage.ts 의 parseFeedbackImagePath 다.
 */
import { firebaseConfig } from './firebaseConfig';

const DOWNLOAD_HOST = 'firebasestorage.googleapis.com';

/** 버킷 별칭(`<pid>.appspot.com` ↔ `<pid>.firebasestorage.app`)은 둘 다 우리 프로젝트 소유다 */
function allowedBuckets(primary: string): Set<string> {
    const prefix = primary.split('.')[0];
    return new Set([primary, `${prefix}.appspot.com`, `${prefix}.firebasestorage.app`]);
}

export function isOwnFeedbackImageUrl(
    rawUrl: unknown,
    authorUid: string,
    bucket: string = firebaseConfig.storageBucket ?? '',
): boolean {
    if (typeof rawUrl !== 'string' || !rawUrl || !authorUid || !bucket) return false;
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }
    if (url.protocol !== 'https:' || url.hostname !== DOWNLOAD_HOST || url.port) return false;
    if (url.username || url.password) return false;
    const match = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
    if (!match) return false;
    let objBucket: string;
    let path: string;
    try {
        objBucket = decodeURIComponent(match[1]);
        path = decodeURIComponent(match[2]);
    } catch {
        return false;
    }
    if (!allowedBuckets(bucket).has(objBucket)) return false;
    if (path.includes('..')) return false;
    return path.startsWith(`feedbacks/${authorUid}/`) || path.startsWith(`feedbacks/ocr-report/${authorUid}/`);
}
