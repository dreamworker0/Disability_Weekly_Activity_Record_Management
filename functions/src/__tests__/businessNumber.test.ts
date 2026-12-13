/**
 * businessNumber — 고유번호 정규화·검증번호.
 *
 * 자동 승인이 위조·오독 번호를 걸러내고, 표기만 바꾼 번호로 중복 검사를 피하지 못하게
 * 하는 근거다.
 */
import { businessNumberLookupKeys, hasValidCheckDigit, normalizeBusinessNumber } from "../utils/businessNumber";

describe("normalizeBusinessNumber", () => {
    it.each([
        ["220-81-62517", "220-81-62517"],
        ["2208162517", "220-81-62517"],
        ["220 81 62517", "220-81-62517"],
        ["220.81.62517", "220-81-62517"],
    ])("%s → %s (표기 차이는 같은 번호로 모인다)", (raw, expected) => {
        expect(normalizeBusinessNumber(raw)).toBe(expected);
    });

    it.each([[null], [undefined], [123], [""], ["123-45-678"], ["123-45-678901"]])(
        "10자리가 아니면 null (%p)",
        (raw) => {
            expect(normalizeBusinessNumber(raw)).toBeNull();
        },
    );
});

describe("hasValidCheckDigit", () => {
    it.each([["220-81-62517"], ["2208162517"], ["124-82-00146"]])("실제 산식에 맞는 번호는 통과 (%s)", (n) => {
        expect(hasValidCheckDigit(n)).toBe(true);
    });

    it("마지막 자리만 바꾸면 거부한다", () => {
        expect(hasValidCheckDigit("220-81-62518")).toBe(false);
    });

    it("OCR 프롬프트의 예시 값(000-00-00000)처럼 한 숫자만 반복된 번호는 거부한다", () => {
        expect(hasValidCheckDigit("000-00-00000")).toBe(false);
        expect(hasValidCheckDigit("1111111111")).toBe(false);
    });

    it("형식이 틀리면 거부한다", () => {
        expect(hasValidCheckDigit("123-45-678")).toBe(false);
        expect(hasValidCheckDigit(null)).toBe(false);
    });
});

describe("businessNumberLookupKeys", () => {
    it("하이픈 표기와 숫자 표기를 함께 돌려준다", () => {
        expect(businessNumberLookupKeys("220-81-62517")).toEqual(["220-81-62517", "2208162517"]);
    });
});
