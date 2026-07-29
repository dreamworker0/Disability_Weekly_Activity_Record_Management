/**
 * cleanSecret — 시크릿 값 정규화 회귀 테스트
 *
 * 배경: Secret Manager 의 GEMINI_API_KEY 값 앞에 BOM 이 붙어 있어
 * Gemini 를 쓰는 함수 전부가 헤더 변환 단계에서 던졌다(2026-07 발견).
 * 여기서는 "BOM 이 붙어도 헤더로 나갈 수 있는 값이 된다"까지 검증한다.
 */
import { cleanSecret } from "../utils/cleanSecret";

const BOM = String.fromCharCode(0xfeff);

describe("cleanSecret", () => {
    it("선행 BOM 을 제거한다", () => {
        expect(cleanSecret(`${BOM}AIzaSyDummyKey`)).toBe("AIzaSyDummyKey");
    });

    it("BOM 이 여러 개 붙어 있어도 모두 제거한다", () => {
        expect(cleanSecret(`${BOM}${BOM}token`)).toBe("token");
    });

    it("파일 주입 시 딸려오는 앞뒤 공백·개행을 제거한다", () => {
        expect(cleanSecret("  token\n")).toBe("token");
        expect(cleanSecret(`${BOM}token\r\n`)).toBe("token");
    });

    it("정상 값은 그대로 둔다", () => {
        expect(cleanSecret("AIzaSyDummyKey")).toBe("AIzaSyDummyKey");
    });

    it("값 중간의 문자는 건드리지 않는다", () => {
        expect(cleanSecret(`${BOM}abc def`)).toBe("abc def");
    });

    it("undefined·null 은 빈 문자열로 정규화한다 (미설정 검사와 호환)", () => {
        expect(cleanSecret(undefined)).toBe("");
        expect(cleanSecret(null)).toBe("");
    });

    it("정리된 값은 HTTP 헤더로 넣을 수 있다 (원본은 던진다)", () => {
        const dirty = `${BOM}AIzaSyDummyKey`;
        expect(() => new Headers({ "x-goog-api-key": dirty })).toThrow(/ByteString/);
        expect(() => new Headers({ "x-goog-api-key": cleanSecret(dirty) })).not.toThrow();
    });
});
