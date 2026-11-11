import { z } from 'zod';
import { callWithTokenRefresh } from './callable';

/**
 * 기관 증빙서류(고유번호증 등) 사본을 받아 온다 — superAdmin 심사 화면 전용.
 *
 * 예전에는 기관 문서의 `uniqueNumberImageUrl` 에 다운로드 토큰 URL 이 들어 있어 `<img src>` 로 바로
 * 열었다. 그 URL 은 storage.rules 를 거치지 않아 링크만 있으면 누구나 열 수 있었으므로, 지금은
 * 서버(getOrgDocument)가 superAdmin 인가를 확인한 뒤 파일을 내려주고 화면은 blob URL 로 띄운다.
 * Storage SDK 의 getDownloadURL 로 되돌리지 말 것 — 토큰을 다시 만들어 같은 문제가 생긴다.
 */
const responseSchema = z.object({
    base64: z.string().min(1),
    mimeType: z.enum(['image/jpeg', 'application/pdf']),
});

export interface OrgDocumentFile {
    blob: Blob;
    isPdf: boolean;
}

export async function fetchOrgDocument(orgId: string): Promise<OrgDocumentFile> {
    const result = await callWithTokenRefresh<{ orgId: string }, unknown>('getOrgDocument', { orgId });
    const parsed = responseSchema.safeParse(result.data);
    if (!parsed.success) {
        throw new Error('증빙서류 응답 형식이 올바르지 않습니다.');
    }
    const binary = atob(parsed.data.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return {
        blob: new Blob([bytes], { type: parsed.data.mimeType }),
        isPdf: parsed.data.mimeType === 'application/pdf',
    };
}
