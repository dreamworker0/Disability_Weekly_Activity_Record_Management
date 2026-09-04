/**
 * feedbackImage — 피드백 첨부 이미지를 Gemini 요청에 실을 수 있게 안전하게 읽어 온다.
 *
 * ## 왜 이 파일이 있는가
 *
 * `feedbacks.imageUrls` 는 **로그인한 누구나 임의의 문자열을 넣을 수 있는 필드**다
 * (`firestore.rules` 의 feedbacks create 는 authorUid 고정 + 필드 화이트리스트만 검사한다).
 * `generateFeedbackDraft` · `regenerateFeedbackDraft` 는 그 값을 그대로 `fetch()` 했다:
 *
 *   - 호스트 허용목록이 없어 함수 런타임(내부망)에서 임의 주소를 때릴 수 있었다(SSRF).
 *     GCE 메타데이터 서버는 `Metadata-Flavor` 헤더 요구로 막히지만 내부망 탐색은 열려 있었다.
 *   - 크기 상한·타임아웃이 없어 응답 **본문 전체**를 base64 로 512MiB 함수 메모리에 올렸다(OOM).
 *   - 그 base64 를 Gemini 요청에 실어 비용 남용 경로가 됐다.
 *
 * ## 어떻게 막았는가
 *
 * URL 을 fetch 하지 않는다. URL 을 **Storage 객체 경로로 파싱**해 우리 버킷 · 작성자 본인
 * 폴더인지 검증하고, Admin SDK(`getStorage().bucket(...).file(path)`)로 읽는다. 임의 호스트로
 * 나가는 HTTP 요청 자체가 사라지므로 SSRF 표면이 없어진다 — 허용목록을 유지보수하는 것보다
 * 강한 보장이다. 같은 프로젝트의 `utils/orgDocumentOcr.ts:downloadFileAsBase64` 가 쓰는 패턴이다.
 * 크기는 다운로드 **전에** 메타데이터로 한 번, 받은 뒤 바이트로 한 번 검사한다.
 */
import { getStorage } from "firebase-admin/storage";

/** 첨부 1건 최대 크기 — storage.rules 의 `feedbacks/**` 업로드 상한(5 MB)과 같은 값. */
export const MAX_FEEDBACK_IMAGE_BYTES = 5 * 1024 * 1024;

/** 한 피드백에서 읽는 첨부 최대 개수 — firestore.rules 의 `imageUrls.size()` 상한과 같은 값. */
export const MAX_FEEDBACK_IMAGES = 5;

/** Firebase Storage 다운로드 URL 의 유일한 호스트. */
const DOWNLOAD_HOST = "firebasestorage.googleapis.com";

export interface FeedbackImagePart {
    inlineData: { data: string; mimeType: string };
}

/**
 * 이 프로젝트의 Storage 버킷으로 인정할 이름들.
 *
 * 기본 버킷 이름 하나만 받으면 버킷 별칭(`<pid>.appspot.com` ↔ `<pid>.firebasestorage.app`)이
 * 바뀐 시점 전후의 URL 중 한쪽이 조용히 거부된다. 두 별칭 모두 **우리 프로젝트 소유**라
 * SSRF 관점에서는 동등하므로 함께 허용한다.
 */
function allowedBuckets(): Set<string> {
    const primary = getStorage().bucket().name;
    const prefix = primary.split(".")[0];
    return new Set([primary, `${prefix}.appspot.com`, `${prefix}.firebasestorage.app`]);
}

/**
 * Storage 다운로드 URL → 객체 경로. 우리 버킷의 `feedbacks/{authorUid}/…`(또는
 * `feedbacks/ocr-report/{authorUid}/…`)가 아니면 `null`.
 *
 * @param rawUrl `feedbacks.imageUrls` 의 원소 — 신뢰할 수 없는 입력이다.
 * @param authorUid 피드백 문서의 `authorUid`. 본인 폴더만 허용하는 기준.
 * @param buckets 인정할 버킷 이름 집합(테스트에서 주입).
 */
export function parseFeedbackImagePath(
    rawUrl: unknown,
    authorUid: string,
    buckets: Set<string>,
): string | null {
    if (typeof rawUrl !== "string" || !rawUrl || !authorUid) return null;

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return null;
    }
    // 호스트·스킴 고정. 포트가 붙어 있으면 우리 URL 이 아니다.
    if (url.protocol !== "https:" || url.hostname !== DOWNLOAD_HOST || url.port) return null;
    // 자격증명 삽입(`https://user:pw@host`)으로 호스트를 오독시키는 형태도 배제한다.
    if (url.username || url.password) return null;

    const match = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
    if (!match) return null;

    let bucket: string;
    let path: string;
    try {
        bucket = decodeURIComponent(match[1]);
        path = decodeURIComponent(match[2]);
    } catch {
        // 잘못된 퍼센트 인코딩
        return null;
    }
    if (!buckets.has(bucket)) return null;
    if (!path || path.startsWith("/") || path.includes("..") || path.includes("\0")) return null;

    // 본인 폴더 두 곳만. storage.rules 의 `feedbacks/{userId}/{fileName}` ·
    // `feedbacks/ocr-report/{userId}/{fileName}` 와 같은 모양이다.
    const ocrPrefix = `feedbacks/ocr-report/${authorUid}/`;
    const ownPrefix = `feedbacks/${authorUid}/`;
    const prefix = path.startsWith(ocrPrefix)
        ? ocrPrefix
        : path.startsWith(ownPrefix)
            ? ownPrefix
            : null;
    if (!prefix) return null;

    // 하위 디렉터리는 rules 가 허용하지 않는 모양이므로 파일 하나만 인정한다.
    const fileName = path.slice(prefix.length);
    if (!fileName || fileName.includes("/")) return null;

    return path;
}

/**
 * 검증된 경로 하나를 Gemini inlineData 로 읽는다. 읽을 수 없거나 규격을 벗어나면 `null`.
 * 첨부 하나가 실패해도 초안 생성 전체를 실패시키지 않는다(기존 동작 유지).
 */
async function loadOne(bucketName: string, path: string): Promise<FeedbackImagePart | null> {
    const file = getStorage().bucket(bucketName).file(path);

    // 1) 다운로드 **전에** 메타데이터로 크기·타입을 확인한다 — 큰 파일을 메모리에 올리지 않는다.
    const [meta] = await file.getMetadata();
    const size = Number(meta.size ?? 0);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_FEEDBACK_IMAGE_BYTES) return null;

    const mimeType = typeof meta.contentType === "string" ? meta.contentType : "";
    if (!mimeType.startsWith("image/")) return null;

    // 2) 받은 뒤 실제 바이트로 한 번 더 확인한다(메타데이터가 낡았을 수 있다).
    const [buffer] = await file.download();
    if (buffer.byteLength > MAX_FEEDBACK_IMAGE_BYTES) return null;

    return { inlineData: { data: buffer.toString("base64"), mimeType } };
}

/**
 * `feedbacks.imageUrls` 를 Gemini inlineData 파트 배열로 바꾼다.
 * 검증에 실패한 원소는 조용히 건너뛴다(경고 로그만).
 *
 * @param imageUrls 신뢰할 수 없는 URL 배열
 * @param authorUid 피드백 작성자 uid — 이 사용자의 폴더만 읽는다
 * @param logPrefix 로그 접두어(호출한 함수 이름)
 */
export async function loadFeedbackImageParts(
    imageUrls: unknown,
    authorUid: unknown,
    logPrefix: string,
): Promise<FeedbackImagePart[]> {
    if (!Array.isArray(imageUrls) || imageUrls.length === 0) return [];
    if (typeof authorUid !== "string" || !authorUid) {
        console.warn(`${logPrefix} authorUid 가 없어 첨부 이미지를 건너뜁니다.`);
        return [];
    }

    const buckets = allowedBuckets();
    const primary = getStorage().bucket().name;
    const parts: FeedbackImagePart[] = [];

    for (const rawUrl of imageUrls.slice(0, MAX_FEEDBACK_IMAGES)) {
        const path = parseFeedbackImagePath(rawUrl, authorUid, buckets);
        if (!path) {
            // URL 자체는 공격자 제어 문자열이므로 로그에 남기지 않는다.
            console.warn(`${logPrefix} 허용되지 않은 첨부 URL 을 건너뜁니다.`);
            continue;
        }
        try {
            const part = await loadOne(primary, path);
            if (part) parts.push(part);
        } catch (err) {
            console.warn(`${logPrefix} 첨부 이미지 불러오기 실패:`, (err as Error).message);
        }
    }

    return parts;
}
