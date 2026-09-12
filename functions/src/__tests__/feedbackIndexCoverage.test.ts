/**
 * feedbackIndexCoverage.test.ts — 피드백 초안 생성이 쓰는 복합 인덱스가 선언돼 있는가
 *
 * `schedulerIndexCoverage.test.ts` 와 같은 이유다: **고장 방식이 조용하다.**
 * 인덱스가 빠져도 빌드·타입체크·단위 테스트가 모두 초록이고(테스트는 Firestore 를 목으로
 * 대체한다), 드러나는 건 프로덕션의 `FAILED_PRECONDITION: The query requires an index` 뿐이다.
 *
 * 그리고 이 경우는 **더 조용하다.** `buildPastExamplesText` 의 쿼리는 두 함수의 main `try`
 * 안에서 await 되므로, 인덱스가 없으면 과거 사례만 빠지는 게 아니라 **AI 답변 초안 생성
 * 전체가 실패**한다. 사용자에게는 "초안이 안 만들어진다" 로만 보인다.
 *
 * 실제로 2026-09-05 점검 시점에 `firestore.indexes.json` 의 `feedbacks` 항목이 **0개**였다.
 * (콘솔에서 손으로 만든 인덱스가 있었을 수는 있으나, 그건 저장소로 재현되지 않는다 —
 *  프로젝트를 새로 만들거나 인덱스를 재배포하면 되살아나지 않는다.)
 */
import { readFileSync } from "fs";
import { join } from "path";

type IndexField = { fieldPath: string; order?: string; arrayConfig?: string };
type CompositeIndex = { collectionGroup: string; queryScope: string; fields: IndexField[] };

const indexes: CompositeIndex[] = JSON.parse(
    readFileSync(join(__dirname, "..", "..", "..", "firestore.indexes.json"), "utf-8"),
).indexes;

describe("feedbacks — 과거 답변 사례 쿼리의 복합 인덱스", () => {
    // 쿼리는 이제 **한 곳**에만 있다: utils/feedbackPrompt.ts 의 buildPastExamplesText
    //   .where("status","==","resolved").orderBy("repliedAt","desc").limit(5)
    // 예전에는 두 API 파일이 각자 복제하고 있었고, 이 테스트도 그 두 곳을 훑었다.
    // 프롬프트 인젝션 경계를 세우면서 구현을 합쳤다(2026-09-12) — 복제를 남기면 한쪽만
    // 고쳐지기 때문이다. 그래서 여기도 합쳐진 위치를 보고, **다시 복제되면 잡도록** 했다.
    it("status ASC + repliedAt DESC 인덱스가 선언돼 있다", () => {
        const found = indexes.find((index) => {
            if (index.collectionGroup !== "feedbacks" || index.queryScope !== "COLLECTION") return false;
            const [first, second] = index.fields;
            return first?.fieldPath === "status" && first.order === "ASCENDING"
                && second?.fieldPath === "repliedAt" && second.order === "DESCENDING";
        });
        expect(found).toBeDefined();
    });

    it("공유 빌더가 여전히 그 쿼리 형태를 쓴다 (쿼리가 바뀌면 인덱스도 바꿔야 한다)", () => {
        // 쿼리를 바꾸고 인덱스를 그대로 두면 위 테스트는 통과하는데 프로덕션은 깨진다.
        // 그래서 쿼리 쪽 형상도 함께 고정한다.
        const source = readFileSync(join(__dirname, "..", "utils", "feedbackPrompt.ts"), "utf-8");
        expect(source).toContain('.where("status", "==", "resolved")');
        expect(source).toContain('.orderBy("repliedAt", "desc")');
    });

    it("두 API 파일은 쿼리를 직접 들고 있지 않다 (복제가 되살아나면 여기서 잡는다)", () => {
        // 복제가 되살아나면 이 파일의 위 검사는 여전히 통과하면서, 새로 생긴 사본만
        // 조용히 인덱스·경계 밖에 놓인다. 그 상태 자체를 막는다.
        for (const file of ["generateFeedbackDraft.ts", "regenerateFeedbackDraft.ts"]) {
            const source = readFileSync(join(__dirname, "..", "api", file), "utf-8");
            expect(source).not.toContain('.where("status", "==", "resolved")');
            expect(source).toContain("buildPastExamplesText");
        }
    });
});
