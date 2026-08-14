/**
 * parseOrgStoragePath 단위 테스트.
 *
 * 핵심 회귀: Admin SDK 다운로드는 Storage 보안 규칙을 **우회**한다. 그래서 경로를
 * 요청자·문서가 정하는 지점(ocrDocument 의 storagePath, organizations 문서의
 * uniqueNumberImageUrl)은 이 함수로 orgId 를 뽑아 인가를 재검증해야 한다.
 * 검증이 없으면 임의 인증 사용자가 타 기관 증빙서류를 OCR 로 읽어낸다(IDOR).
 */
import { parseOrgStoragePath } from "../utils/orgDocumentOcr";

describe("parseOrgStoragePath", () => {
    it("기관 폴더 경로에서 orgId 를 뽑는다", () => {
        expect(parseOrgStoragePath("organizations/org-1/uniqueNumberImage.jpg")).toBe("org-1");
    });

    it("하위 폴더가 더 깊어도 첫 세그먼트가 orgId 다", () => {
        expect(parseOrgStoragePath("organizations/org-1/sub/doc.pdf")).toBe("org-1");
    });

    it("경로 탈출(..)은 거부한다", () => {
        expect(parseOrgStoragePath("organizations/org-1/../org-2/doc.jpg")).toBeNull();
    });

    it("절대경로는 거부한다", () => {
        expect(parseOrgStoragePath("/organizations/org-1/doc.jpg")).toBeNull();
    });

    it("기관 폴더 밖 경로는 거부한다", () => {
        expect(parseOrgStoragePath("feedbacks/ocr-report/other-uid/doc.jpg")).toBeNull();
    });

    it("파일 없이 폴더만 있는 경로는 거부한다", () => {
        expect(parseOrgStoragePath("organizations/org-1")).toBeNull();
    });

    it("빈 문자열은 거부한다", () => {
        expect(parseOrgStoragePath("")).toBeNull();
    });

    // 다른 기관 폴더를 지목했을 때 호출자가 '내 기관과 다르다'를 판별할 수 있어야 한다.
    it("타 기관 경로는 그 기관 id 를 그대로 돌려준다(호출자가 대조)", () => {
        expect(parseOrgStoragePath("organizations/victim-org/uniqueNumberImage.jpg")).toBe("victim-org");
    });
});
