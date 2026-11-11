import { callWithTokenRefresh } from './callable';

/**
 * 기관 문서 `uniqueNumberImageUrl` 값에서 객체 경로(storagePath)를 추출한다.
 * 지금은 경로만 저장하지만(getOrgDocument 참고), 2026-11 이전 문서에는 다운로드 토큰 URL 이 있다.
 * 예: https://firebasestorage.googleapis.com/v0/b/<bucket>/o/organizations%2F{orgId}%2FuniqueNumberImage.jpg?alt=media&token=...
 *   → organizations/{orgId}/uniqueNumberImage.jpg
 * 이미 경로 형태면 그대로 반환한다.
 */
const extractStoragePath = (downloadUrl: string): string => {
    const marker = '/o/';
    const idx = downloadUrl.indexOf(marker);
    if (idx < 0) return downloadUrl;
    const encoded = downloadUrl.slice(idx + marker.length).split('?')[0];
    return decodeURIComponent(encoded);
};

/**
 * 고유번호증 OCR — 문서 유형 판별 + 정보 추출 + 기관명 대조 검증
 * 서버 ocrDocument 는 storagePath 를 Admin SDK 로 내려받아 OCR 하므로,
 * 다운로드 URL 을 객체 경로로 변환해 전달한다. (경로 인가는 서버에서 재검증)
 * @param imageUrl - Storage 다운로드 URL (또는 객체 경로)
 * @param orgName - 신청한 기관명 (대조 기준)
 * @returns {Promise<{documentType, uniqueNumber, extractedName, nameMatch, address, aiVerified}>}
 */
export const ocrDocumentVerify = async (imageUrl: string, orgName: string) => {
    const result = await callWithTokenRefresh(
        'ocrDocument',
        { storagePath: extractStoragePath(imageUrl), orgName },
        { timeout: 120000 },
    );
    return result.data;
};
