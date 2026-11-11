/**
 * orgDataPurgeCoverage — 기관 영구 파기 목록이 firestore.rules 의 컬렉션을 빠짐없이 분류하는가
 *
 * 파기 누락은 **조용하다**. 새 기관 귀속 컬렉션을 만들고 `ORG_PURGE_ROOT_COLLECTIONS` 에 넣지
 * 않으면, 탈퇴 기관의 그 데이터만 아무 경고 없이 영구히 남는다 — 실제로 이용자·활동기록 전부가
 * 그렇게 남아 있었다. 그래서 rules 의 최상위 컬렉션은 모두 아래 셋 중 하나로 분류돼야 한다:
 *  1. 파기 대상     — ORG_PURGE_ROOT_COLLECTIONS
 *  2. 일부러 남김   — ORG_PURGE_EXCLUDED_ROOT_COLLECTIONS (사유 포함)
 *  3. 기관 데이터 아님 — 아래 NOT_ORG_SCOPED (사유 포함)
 *
 * `organizations/{orgId}` 아래 하위 컬렉션은 listCollections 로 전부 훑으므로 목록이 필요 없다
 * (남기는 것만 ORG_PURGE_RETAINED_SUBCOLLECTIONS 에 둔다).
 */
jest.mock("firebase-admin/firestore", () => ({}));

import { readFileSync } from "fs";
import { join } from "path";
import {
    ORG_PURGE_EXCLUDED_ROOT_COLLECTIONS,
    ORG_PURGE_RETAINED_SUBCOLLECTIONS,
    ORG_PURGE_ROOT_COLLECTIONS,
} from "../utils/orgDataPurge";

/** 기관 격리 필드가 없는 컬렉션 — 기관을 지울 때 함께 지울 대상이 아니다 */
const NOT_ORG_SCOPED: Record<string, string> = {
    favorites: "사용자(userId) 단위 즐겨찾기 — 기관 격리 필드가 없다",
    feedbacks: "운영자에게 보낸 건의·문의 — 플랫폼 운영 기록이다(첨부는 Storage 수명주기로 파기)",
    orgApplications: "기관 가입 신청서 — 증빙서류는 cleanupCertificateImages 가 파기한다",
    system: "플랫폼 공용 설정(공휴일 등)",
};

const rules = readFileSync(join(__dirname, "..", "..", "..", "firestore.rules"), "utf-8");

/** `match /databases/{database}/documents {` 바로 아래(들여쓰기 4칸)의 컬렉션 */
const topLevelCollections = [...rules.matchAll(/^ {4}match \/([A-Za-z_]+)\/\{/gm)].map(m => m[1]);

/** `organizations/{orgId}` 블록 안(들여쓰기 6칸)의 하위 컬렉션 */
const orgSubcollections = [...rules.matchAll(/^ {6}match \/([A-Za-z_]+)\/\{/gm)].map(m => m[1]);

const purged = new Set<string>(ORG_PURGE_ROOT_COLLECTIONS.map(t => t.collection));

describe("기관 영구 파기 — 컬렉션 분류 커버리지", () => {
    it("rules 에서 최상위 컬렉션을 읽어 왔다 (정규식이 rules 형식 변경으로 깨지지 않았는지)", () => {
        expect(topLevelCollections).toEqual(expect.arrayContaining(["organizations", "beneficiaries", "users"]));
        expect(topLevelCollections.length).toBeGreaterThan(15);
    });

    it.each(topLevelCollections)("%s 는 파기·보존·기관 무관 중 하나로 분류돼 있다", collection => {
        const buckets = [
            purged.has(collection),
            collection in ORG_PURGE_EXCLUDED_ROOT_COLLECTIONS,
            collection in NOT_ORG_SCOPED,
        ].filter(Boolean);
        // 정확히 하나 — 두 곳에 있으면 의도가 모순된다.
        expect(buckets).toHaveLength(1);
    });

    it("파기 목록에 rules 에 없는(오타·폐기된) 컬렉션이 없다", () => {
        for (const collection of purged) {
            expect(topLevelCollections).toContain(collection);
        }
    });

    it("파기 대상의 격리 필드가 rules 가 검사하는 필드와 같다 (AGENTS_SHARED.md §4)", () => {
        for (const { collection, field } of ORG_PURGE_ROOT_COLLECTIONS) {
            const block = rules.slice(rules.indexOf(`    match /${collection}/{`));
            const next = block.slice(1).search(/^ {4}match \//m);
            const body = next === -1 ? block : block.slice(0, next + 1);
            expect({ collection, usesField: body.includes(`.${field}`) }).toEqual({ collection, usesField: true });
        }
    });

    it("남기는 하위 컬렉션(접속기록)이 실제로 organizations 아래에 있다", () => {
        for (const sub of ORG_PURGE_RETAINED_SUBCOLLECTIONS) {
            expect(orgSubcollections).toContain(sub);
        }
    });
});
