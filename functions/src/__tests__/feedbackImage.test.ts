/**
 * feedbackImage — 피드백 첨부 URL 검증 경계.
 *
 * `feedbacks.imageUrls` 는 로그인한 누구나 임의 문자열을 넣을 수 있는 필드이고, 두 초안 생성
 * 함수가 그 값을 **함수 런타임에서** 읽는다. 그래서 "어떤 URL 이 통과하는가" 가 SSRF 경계다.
 * 이 파일은 통과해야 하는 것 하나와, 막아야 하는 형태들을 고정한다.
 */
const mockGetMetadata = jest.fn();
const mockDownload = jest.fn();
const mockFile = jest.fn();
const mockBucket = jest.fn();

jest.mock("firebase-admin/storage", () => ({
    getStorage: () => ({ bucket: (name?: string) => mockBucket(name) }),
}));

import {
    MAX_FEEDBACK_IMAGES,
    MAX_FEEDBACK_IMAGE_BYTES,
    loadFeedbackImageParts,
    parseFeedbackImagePath,
} from "../utils/feedbackImage";

const BUCKET = "disability-record-app.firebasestorage.app";
const UID = "author-uid-1";
const BUCKETS = new Set([
    BUCKET,
    "disability-record-app.appspot.com",
    "disability-record-app.firebasestorage.app",
]);

/** 프론트(`FeedbackForm.tsx`)의 getDownloadURL 이 실제로 돌려주는 모양. */
function downloadUrl(path: string, bucket = BUCKET): string {
    return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=8f2c1e50-1a2b-4c3d-9e8f-0a1b2c3d4e5f`;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFile.mockReturnValue({ getMetadata: mockGetMetadata, download: mockDownload });
    mockBucket.mockReturnValue({ name: BUCKET, file: mockFile });
});

describe("parseFeedbackImagePath — 허용", () => {
    it("우리 버킷 + 작성자 본인 폴더의 다운로드 URL 을 경로로 돌려준다", () => {
        const path = `feedbacks/${UID}/1750000000000_0.jpg`;
        expect(parseFeedbackImagePath(downloadUrl(path), UID, BUCKETS)).toBe(path);
    });

    it("OCR 신고 폴더도 허용한다 (storage.rules 의 두 번째 경로)", () => {
        const path = `feedbacks/ocr-report/${UID}/doc.jpg`;
        expect(parseFeedbackImagePath(downloadUrl(path), UID, BUCKETS)).toBe(path);
    });

    it("버킷 별칭(appspot.com)도 우리 프로젝트라 허용한다", () => {
        const path = `feedbacks/${UID}/a.jpg`;
        const url = downloadUrl(path, "disability-record-app.appspot.com");
        expect(parseFeedbackImagePath(url, UID, BUCKETS)).toBe(path);
    });
});

describe("parseFeedbackImagePath — 거부", () => {
    const path = `feedbacks/${UID}/a.jpg`;

    it("다른 호스트는 거부한다 (SSRF 본체)", () => {
        expect(parseFeedbackImagePath("https://evil.example.com/a.jpg", UID, BUCKETS)).toBeNull();
    });

    it("사설 IP·내부망 주소를 거부한다", () => {
        for (const url of [
            "http://169.254.169.254/computeMetadata/v1/",
            "https://169.254.169.254/computeMetadata/v1/",
            "http://127.0.0.1:8080/",
            "http://10.0.0.5/admin",
            "http://192.168.1.1/",
            "http://[::1]/",
            "http://metadata.google.internal/computeMetadata/v1/",
        ]) {
            expect(parseFeedbackImagePath(url, UID, BUCKETS)).toBeNull();
        }
    });

    it("http (평문)는 거부한다", () => {
        expect(parseFeedbackImagePath(downloadUrl(path).replace("https:", "http:"), UID, BUCKETS)).toBeNull();
    });

    it("호스트 이름에 우리 호스트를 섞은 형태를 거부한다", () => {
        for (const host of [
            "firebasestorage.googleapis.com.evil.example.com",
            "evil-firebasestorage.googleapis.com",
            "firebasestorage.googleapis.com:8080",
        ]) {
            const url = `https://${host}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`;
            expect(parseFeedbackImagePath(url, UID, BUCKETS)).toBeNull();
        }
    });

    it("자격증명 삽입으로 호스트를 오독시키는 형태를 거부한다", () => {
        const url = `https://firebasestorage.googleapis.com@evil.example.com/v0/b/${BUCKET}/o/x`;
        expect(parseFeedbackImagePath(url, UID, BUCKETS)).toBeNull();
    });

    it("다른 버킷은 거부한다", () => {
        expect(parseFeedbackImagePath(downloadUrl(path, "someone-elses-bucket"), UID, BUCKETS)).toBeNull();
    });

    it("남의 폴더는 거부한다 (첨부를 통한 타 사용자 파일 열람 차단)", () => {
        const other = downloadUrl("feedbacks/other-uid/secret.jpg");
        expect(parseFeedbackImagePath(other, UID, BUCKETS)).toBeNull();
    });

    it("feedbacks 밖의 경로는 거부한다", () => {
        for (const p of [
            "organizations/org-A/uniqueNumberImage.jpg",
            "users/other-uid/id.jpg",
            "feedbacks/",
        ]) {
            expect(parseFeedbackImagePath(downloadUrl(p), UID, BUCKETS)).toBeNull();
        }
    });

    it("경로 탈출(..)과 하위 디렉터리를 거부한다", () => {
        expect(parseFeedbackImagePath(downloadUrl(`feedbacks/${UID}/../other-uid/x.jpg`), UID, BUCKETS)).toBeNull();
        expect(parseFeedbackImagePath(downloadUrl(`feedbacks/${UID}/sub/x.jpg`), UID, BUCKETS)).toBeNull();
    });

    it("URL 이 아닌 값·빈 값·비문자열을 거부한다", () => {
        for (const v of ["", "not a url", "/relative/path.jpg", null, undefined, 42, {}, []]) {
            expect(parseFeedbackImagePath(v, UID, BUCKETS)).toBeNull();
        }
    });

    it("authorUid 가 비어 있으면 아무 URL 도 통과하지 않는다", () => {
        expect(parseFeedbackImagePath(downloadUrl(path), "", BUCKETS)).toBeNull();
    });
});

describe("loadFeedbackImageParts", () => {
    const okUrl = downloadUrl(`feedbacks/${UID}/a.jpg`);

    const seedFile = (size: number, contentType = "image/jpeg", bytes = size) => {
        mockGetMetadata.mockResolvedValue([{ size: String(size), contentType }]);
        mockDownload.mockResolvedValue([Buffer.alloc(bytes)]);
    };

    it("허용 URL 을 inlineData 로 읽는다", async () => {
        seedFile(1024);
        const parts = await loadFeedbackImageParts([okUrl], UID, "[t]");
        expect(parts).toHaveLength(1);
        expect(parts[0].inlineData.mimeType).toBe("image/jpeg");
        expect(mockFile).toHaveBeenCalledWith(`feedbacks/${UID}/a.jpg`);
    });

    it("거부된 URL 은 Storage 를 건드리지 않고 건너뛴다", async () => {
        const parts = await loadFeedbackImageParts(
            ["https://evil.example.com/a.jpg", "http://169.254.169.254/"],
            UID,
            "[t]",
        );
        expect(parts).toEqual([]);
        expect(mockFile).not.toHaveBeenCalled();
        expect(mockDownload).not.toHaveBeenCalled();
    });

    it("크기 상한을 넘는 파일은 다운로드하지 않는다 (OOM·비용 차단)", async () => {
        seedFile(MAX_FEEDBACK_IMAGE_BYTES + 1);
        const parts = await loadFeedbackImageParts([okUrl], UID, "[t]");
        expect(parts).toEqual([]);
        expect(mockDownload).not.toHaveBeenCalled();
    });

    it("메타데이터가 낡아 실제 바이트가 상한을 넘으면 버린다", async () => {
        seedFile(1024, "image/jpeg", MAX_FEEDBACK_IMAGE_BYTES + 1);
        expect(await loadFeedbackImageParts([okUrl], UID, "[t]")).toEqual([]);
    });

    it("이미지가 아닌 contentType 은 거부한다", async () => {
        seedFile(1024, "text/html");
        expect(await loadFeedbackImageParts([okUrl], UID, "[t]")).toEqual([]);
        expect(mockDownload).not.toHaveBeenCalled();
    });

    it(`첨부 개수를 ${MAX_FEEDBACK_IMAGES}개로 제한한다`, async () => {
        seedFile(64);
        const many = Array.from({ length: 12 }, (_, i) => downloadUrl(`feedbacks/${UID}/${i}.jpg`));
        const parts = await loadFeedbackImageParts(many, UID, "[t]");
        expect(parts).toHaveLength(MAX_FEEDBACK_IMAGES);
    });

    it("첨부 하나가 실패해도 나머지를 계속 읽는다 (초안 생성 전체를 죽이지 않는다)", async () => {
        mockGetMetadata
            .mockRejectedValueOnce(new Error("Not Found"))
            .mockResolvedValue([{ size: "64", contentType: "image/png" }]);
        mockDownload.mockResolvedValue([Buffer.alloc(64)]);

        const parts = await loadFeedbackImageParts(
            [downloadUrl(`feedbacks/${UID}/gone.jpg`), downloadUrl(`feedbacks/${UID}/ok.png`)],
            UID,
            "[t]",
        );
        expect(parts).toHaveLength(1);
    });

    it("authorUid 가 없으면 아무것도 읽지 않는다", async () => {
        expect(await loadFeedbackImageParts([okUrl], undefined, "[t]")).toEqual([]);
        expect(mockFile).not.toHaveBeenCalled();
    });

    it("imageUrls 가 배열이 아니거나 비어 있으면 빈 배열", async () => {
        expect(await loadFeedbackImageParts(undefined, UID, "[t]")).toEqual([]);
        expect(await loadFeedbackImageParts("https://x/y.jpg", UID, "[t]")).toEqual([]);
        expect(await loadFeedbackImageParts([], UID, "[t]")).toEqual([]);
    });
});
