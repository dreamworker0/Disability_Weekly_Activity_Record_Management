/**
 * isNonProfitDocument 단위 테스트 — 사업자번호 구분코드 판정.
 *
 * 이 판정은 자동 승인의 조건 중 하나이고, 미달이면 pending 으로 남아 사람이 본다.
 * 그래서 **틀린 방향이 서로 다르다**:
 *   · 비영리를 못 알아보면 → 정상 복지관이 매번 수동 검토를 거친다(운영 부담)
 *   · 영리를 비영리로 보면  → 자동 승인이 나가 버린다(더 나쁘다)
 *
 * 과거 이 표에는 82·81·80 만 있어서, 지자체 직영 시설(83)과 법인격 없는
 * 사단·재단(89)이 사업자등록증을 내면 번호에서 0점이라 사각지대에 있었다.
 * 영리 쪽도 본점 코드 81 만 있어 85~88 이 그대로 통과할 수 있었다.
 */
import { isNonProfitDocument } from "../utils/orgDocumentOcr";

/** 기관명 키워드 가점이 섞이지 않도록 중립적인 이름을 쓴다(임계값 50, 번호만으로는 미달). */
const NEUTRAL_NAME = "예가원";
/** 복지관(+20)만 붙은 이름 — 번호 가점 40 과 합쳐야 임계값 50 을 넘는다. */
const WELFARE_NAME = "예가원복지관";

function judge(mid: string, name = NEUTRAL_NAME) {
    return isNonProfitDocument("사업자등록증", `123-${mid}-45678`, name, name);
}

describe("isNonProfitDocument — 사업자번호 구분코드", () => {
    it("고유번호증이면 번호와 무관하게 비영리로 본다", () => {
        expect(isNonProfitDocument("고유번호증", null, null, "아무개")).toBe(true);
    });

    describe("비영리 계열 코드는 가점을 받는다", () => {
        it.each([
            ["82", "비영리법인"],
            ["83", "국가·지방자치단체"],
            ["89", "법인격 없는 사단·재단"],
        ])("%s(%s) + 복지관 이름이면 비영리로 인정된다", mid => {
            expect(judge(mid, WELFARE_NAME)).toBe(true);
        });

        // ⭐ 회귀 방지: 예전에는 83·89 가 표에 없어 0점이었다. 그래서 지자체 직영
        //    시설이 사업자등록증을 내면 82 와 같은 조건인데도 결과가 달랐다.
        it("83·89 는 82 와 동일하게 취급된다", () => {
            expect(judge("83", WELFARE_NAME)).toBe(judge("82", WELFARE_NAME));
            expect(judge("89", WELFARE_NAME)).toBe(judge("82", WELFARE_NAME));
        });
    });

    describe("영리법인 코드는 감점된다", () => {
        it.each([
            ["81", "영리법인 본점"],
            ["85", "영리법인 지점"],
            ["86", "영리법인 본점"],
            ["87", "영리법인 본점"],
            ["88", "영리법인 본점"],
        ])("%s(%s) 은 복지관 이름이어도 비영리로 인정되지 않는다", mid => {
            expect(judge(mid, WELFARE_NAME)).toBe(false);
        });

        // ⭐ 회귀 방지: 예전에는 81 만 감점돼 85~88 이 0점으로 통과할 수 있었다.
        it("85~88 도 81 과 동일하게 감점된다", () => {
            const forProfitName = "사회복지법인예가원"; // 사회복지(+40) + 사단/재단 아님
            for (const mid of ["85", "86", "87", "88"]) {
                expect(judge(mid, forProfitName)).toBe(judge("81", forProfitName));
            }
        });
    });

    describe("표에 없는 코드는 번호로 판단하지 않는다", () => {
        it("개인사업자(01~79)는 가점도 감점도 없다", () => {
            // 사회복지(+40) + 복지관(+20) = 60 → 번호가 0점이어도 임계값을 넘는다
            expect(judge("12", "사회복지관")).toBe(true);
        });

        it("외국법인(84)은 감점하지 않는다 — 외국 비영리단체도 이 코드를 쓴다", () => {
            expect(judge("84", "사회복지관")).toBe(true);
        });
    });

    describe("번호를 못 읽어도 기관명으로 판단한다", () => {
        it("사회복지 + 복지관 이름이면 번호 없이도 비영리로 인정된다", () => {
            expect(isNonProfitDocument("사업자등록증", null, "사회복지법인 예가원복지관", "예가원복지관")).toBe(true);
        });

        // 현재 동작을 그대로 적어 둔다(고친 게 아니라 기록이다).
        // '사회복지법인'은 사회복지사업법상 비영리법인인데 키워드 표에서 '사회복지'(+40)
        // 하나만 걸려 임계값 50 에 못 미친다 — '사단법인/재단법인'(+30)에 해당하는
        // 항목이 없기 때문이다. 번호나 다른 키워드가 없으면 수동 검토로 넘어간다.
        it("'사회복지법인' 만으로는 임계값에 못 미친다 (현재 동작)", () => {
            expect(isNonProfitDocument("사업자등록증", null, "사회복지법인 예가원", "예가원")).toBe(false);
        });

        it("중립적인 이름이면 번호 없이는 인정되지 않는다", () => {
            expect(isNonProfitDocument("사업자등록증", null, NEUTRAL_NAME, NEUTRAL_NAME)).toBe(false);
        });

        it("주식회사는 비영리로 인정되지 않는다", () => {
            expect(isNonProfitDocument("사업자등록증", null, "주식회사 돌봄테크", "돌봄테크")).toBe(false);
        });
    });
});
