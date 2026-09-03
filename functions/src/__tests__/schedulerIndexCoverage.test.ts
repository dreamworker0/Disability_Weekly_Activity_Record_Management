/**
 * schedulerIndexCoverage.test.ts — 야간 스케줄러 쿼리가 쓰는 복합 인덱스가 실제로 선언돼 있는가
 *
 * 이 검사가 필요한 이유는 **고장 방식이 조용해서**다. 인덱스가 빠져도 빌드·타입체크·
 * 단위 테스트는 모두 초록이다(스케줄러 테스트는 Firestore 를 목으로 대체한다).
 * 드러나는 건 프로덕션의 매일 04:00, `FAILED_PRECONDITION: The query requires an index`
 * 하나뿐이고, 그때까지 증빙서류 사본은 파기되지 않은 채 남는다.
 *
 * 실제로 그렇게 샜다 — PR #209 가 pending 규칙(createdAt 기준)을 더하면서
 * `status + rejectedAt` ASC 만 넣고 `status + createdAt` ASC 를 빠뜨렸다.
 * 목록 화면용 `status + createdAt` **DESC** 가 이미 있어서 덮이는 것처럼 보이지만,
 * Firestore 는 부등호 필드의 암묵 정렬(ASC)에 맞는 방향의 인덱스만 쓴다.
 *
 * 그래서 여기서 고정하는 것: **RETENTION_RULES 에 상태를 추가하면 인덱스도 따라온다.**
 */
jest.mock("firebase-admin/firestore", () => ({
    getFirestore: jest.fn(),
    FieldValue: { serverTimestamp: jest.fn() },
    Timestamp: { fromDate: jest.fn() },
    QueryDocumentSnapshot: class {},
}));
jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
jest.mock("../utils/helpers", () => ({ log: jest.fn() }));

import { readFileSync } from "fs";
import { join } from "path";
import { RETENTION_RULES } from "../scheduler/cleanupCertificateImages";

type IndexField = { fieldPath: string; order?: string; arrayConfig?: string };
type CompositeIndex = { collectionGroup: string; queryScope: string; fields: IndexField[] };

const indexes: CompositeIndex[] = JSON.parse(
    readFileSync(join(__dirname, "..", "..", "..", "firestore.indexes.json"), "utf-8"),
).indexes;

/**
 * `where(a,"==") + where(b,"<=")` 를 커버하는 인덱스가 있는가.
 *
 * `__name__` 은 Firestore 가 알아서 붙이므로 앞의 두 필드만 본다. 방향은 둘 다
 * ASCENDING 이어야 한다 — 부등호 필드에 암묵 적용되는 정렬이 오름차순이기 때문이다.
 */
function hasAscIndex(collectionGroup: string, equalityField: string, rangeField: string): boolean {
    return indexes.some(index => {
        if (index.collectionGroup !== collectionGroup || index.queryScope !== "COLLECTION") return false;
        const [first, second] = index.fields;
        return (
            first?.fieldPath === equalityField &&
            first?.order === "ASCENDING" &&
            second?.fieldPath === rangeField &&
            second?.order === "ASCENDING"
        );
    });
}

describe("야간 스케줄러 — firestore.indexes.json 커버리지", () => {
    describe("cleanupCertificateImages", () => {
        it.each(RETENTION_RULES.map(rule => [rule.status, rule.dateField] as const))(
            "%s 규칙의 status + %s ASC 인덱스가 선언돼 있다",
            (_status, dateField) => {
                expect(hasAscIndex("organizations", "status", dateField)).toBe(true);
            },
        );

        it("목록 화면용 DESC 인덱스는 이 쿼리를 대신하지 못한다 — ASC 를 따로 센다", () => {
            const createdAtIndexes = indexes.filter(
                index =>
                    index.collectionGroup === "organizations" &&
                    index.fields[0]?.fieldPath === "status" &&
                    index.fields[1]?.fieldPath === "createdAt",
            );
            const orders = createdAtIndexes.map(index => index.fields[1]?.order);
            expect(orders).toContain("ASCENDING");
            expect(orders).toContain("DESCENDING");
        });
    });

    describe("autoPurgeOrgs", () => {
        // deleted·withdrawn 두 쿼리 모두 (status, deletedAt) 짝이라 인덱스는 하나면 된다.
        it("status + deletedAt ASC 인덱스가 선언돼 있다", () => {
            expect(hasAscIndex("organizations", "status", "deletedAt")).toBe(true);
        });
    });
});
