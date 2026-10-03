/**
 * isSameOrgName — 자동승인 첫 조건(서류상 기관명 = 신청 기관명) 판정.
 *
 * 틀린 방향의 비용이 다르다:
 *   · 같은 기관을 다르다고 보면 → 수동 심사로 넘어간다(운영 부담, 복구 가능)
 *   · 다른 기관을 같다고 보면  → 사람 심사 없이 기관 admin 이 발급된다(복구 어려움)
 *
 * 예전 판정은 양방향 `includes` 라 서류상 이름이 `복지관` 처럼 짧은 일반명사면 그 말이 들어간
 * 어떤 신청명과도 일치했다. 지금은 완전 일치 또는 "서류명이 신청명으로 끝남(+최소 길이)"만 인정한다.
 */
import { isSameOrgName, normalizeName } from "../utils/orgDocumentOcr";

describe("normalizeName", () => {
    it("공백·문장부호를 지우고 괄호 약칭 법인 표기를 풀어 쓴다", () => {
        expect(normalizeName("(사) 행복 나눔·센터")).toBe("사단법인행복나눔센터");
        expect(normalizeName("( 복 )OO재단")).toBe("사회복지법인oo재단");
        expect(normalizeName("(재)한빛")).toBe(normalizeName("재단법인 한빛"));
    });
});

describe("isSameOrgName — 일치로 보는 경우", () => {
    it.each([
        ["행복복지관", "행복복지관"],
        ["행복 복지관", "행복복지관"],
        ["(사)행복나눔", "사단법인 행복나눔"],
        // 서류에는 운영 법인까지 적힌다 — 신청명이 서류명의 끝이면 같은 기관
        ["행복복지관", "사회복지법인 한빛재단 행복복지관"],
    ])("신청 %s ↔ 서류 %s", (applied, doc) => {
        expect(isSameOrgName(applied, doc)).toBe(true);
    });
});

describe("isSameOrgName — 일치로 보지 않는 경우", () => {
    it("서류상 이름이 짧은 일반명사면 그 말이 든 신청명과 일치하지 않는다 (예전 includes 구멍)", () => {
        expect(isSameOrgName("행복복지관", "복지관")).toBe(false);
        expect(isSameOrgName("우리동네주간활동센터", "센터")).toBe(false);
    });

    it("신청명이 짧은 일반명사면 서류명 끝과 맞아도 일치로 보지 않는다", () => {
        expect(isSameOrgName("복지관", "사회복지법인 한빛재단 행복복지관")).toBe(false);
    });

    it("서류명 중간에만 신청명이 들어 있으면 일치가 아니다", () => {
        expect(isSameOrgName("행복복지관", "행복복지관 부설 주간보호센터")).toBe(false);
    });

    it("다른 기관명", () => {
        expect(isSameOrgName("행복복지관", "희망복지관")).toBe(false);
    });

    it("빈 값", () => {
        expect(isSameOrgName("", "행복복지관")).toBe(false);
        expect(isSameOrgName("행복복지관", "  ")).toBe(false);
    });
});
