/**
 * orgDataPurge — 영구삭제되는 기관의 업무 데이터를 지우는 공용 헬퍼 (`autoPurgeOrgs` 가 쓴다)
 *
 * Firestore 는 상위 문서를 지워도 다른 컬렉션·하위 컬렉션을 지우지 않는다. 예전 `autoPurgeOrgs` 는
 * `organizations/{orgId}` 문서와 소속 users 만 지워서, 이용자(장애유형·생년월일·연락처)·활동기록·
 * 계획·바우처 결제 원본이 **탈퇴 뒤에도 영구히** 남았다(개인정보보호법 제21조 파기 의무 위반).
 * 약관 제7조·처리방침 제4조도 "삭제 시 기관의 모든 데이터가 삭제된다" 고 약속한다.
 *
 * 무엇을 남기나 — **법이 보존을 요구하는 것만** 남긴다:
 *  - `organizations/{orgId}/accessLogs` — 접속기록. 안전성 확보조치 기준 제8조(2년·권한 3년),
 *    처리방침 제8조의2·제9조. 문서마다 `expireAt` 이 있어 TTL 이 기간 만료 시 지운다(ADR-0006).
 *  - `orders` · `payments` · `billingSnapshots` — 대금결제 기록(전자상거래법 5년). 이용자 개인정보는
 *    없다(청구 인원 수·금액뿐). 기관 격리 필드로 지우지 않도록 아래 목록에 **넣지 않는다**.
 *
 * 그 밖의 기관 데이터는 기관(개인정보처리자) 소유이고, 위탁이 끝나면 수탁자는 파기한다.
 *
 * ⚠️ 새 기관 귀속 컬렉션을 만들면 여기에 넣어야 한다. 빠뜨리면 그 컬렉션만 조용히 영구 잔존한다 —
 *    `orgDataPurgeCoverage.test.ts` 가 firestore.rules 의 최상위 컬렉션과 이 목록을 대조해 막는다.
 */
import type { BulkWriter, Firestore } from "firebase-admin/firestore";

/** 기관 격리 필드로 찾아 지우는 최상위 컬렉션 (필드명은 AGENTS_SHARED.md §4 대조표) */
export const ORG_PURGE_ROOT_COLLECTIONS = [
    // 하위 컬렉션 `hourHistories` 가 있다 — recursiveDelete 로 함께 지운다.
    { collection: "beneficiaries", field: "orgId", hasSubcollections: true },
    { collection: "activityRecords", field: "orgId", hasSubcollections: false },
    { collection: "activityPlans", field: "orgId", hasSubcollections: false },
    { collection: "beneficiaryMonthlyActivities", field: "orgId", hasSubcollections: false },
    { collection: "voucherPayments", field: "orgId", hasSubcollections: false },
    { collection: "programs", field: "orgId", hasSubcollections: false },
    { collection: "substituteStaff", field: "orgId", hasSubcollections: false },
    // 클라이언트 모듈은 제거됐지만(R12) 예전 기관의 문서가 남아 있을 수 있다.
    { collection: "groups", field: "orgId", hasSubcollections: false },
    { collection: "classMatchings", field: "organizationId", hasSubcollections: false },
    { collection: "notifications", field: "organizationId", hasSubcollections: false },
] as const;

/**
 * 기관 격리 필드가 있지만 **일부러 지우지 않는** 최상위 컬렉션과 그 이유.
 * `users` 는 superAdmin 예외가 있어 `detachOrgMembers` 가 따로 처리한다.
 */
export const ORG_PURGE_EXCLUDED_ROOT_COLLECTIONS: Record<string, string> = {
    users: "detachOrgMembers 가 처리 (superAdmin 은 소속만 끊고 남긴다)",
    organizations: "기관 문서 자체 — 업무 데이터를 다 지운 뒤 마지막에 지운다",
    orders: "대금결제 기록 — 전자상거래법 5년 보존",
    payments: "대금결제 기록 — 전자상거래법 5년 보존",
    billingSnapshots: "청구 근거(인원 수·금액) — 전자상거래법 5년 보존",
};

/** `organizations/{orgId}` 아래에서 남기는 하위 컬렉션. 나머지는 전부 지운다. */
export const ORG_PURGE_RETAINED_SUBCOLLECTIONS: ReadonlySet<string> = new Set(["accessLogs"]);

/**
 * 파기를 시작하며 기관 문서에 남기는 표시. 감사 트리거(`auditDataWrite`)는 이 표시가 있거나
 * 기관 문서가 이미 없으면, 서버(Admin SDK)가 지운 문서마다 접속기록을 남기지 않는다 —
 * 수천 건의 건별 로그 대신 `autoPurgeOrgs` 가 파기 요약 1건을 남긴다.
 */
export const ORG_PURGE_STARTED_FIELD = "purgeStartedAt";

/** 한 번에 가져와 지우는 문서 수 — 메모리와 BulkWriter 큐를 적당히 유지한다 */
const PAGE_SIZE = 400;

export type OrgPurgeCounts = Record<string, number>;

async function purgeRootCollection(
    db: Firestore,
    writer: BulkWriter,
    target: (typeof ORG_PURGE_ROOT_COLLECTIONS)[number],
    orgId: string,
): Promise<number> {
    let deleted = 0;
    // 지운 문서는 다음 조회에 안 나오므로 커서 없이 같은 쿼리를 비워질 때까지 반복한다.
    for (;;) {
        const snap = await db.collection(target.collection).where(target.field, "==", orgId).limit(PAGE_SIZE).get();
        if (snap.empty) return deleted;

        for (const doc of snap.docs) {
            if (target.hasSubcollections) {
                await db.recursiveDelete(doc.ref, writer);
            } else {
                void writer.delete(doc.ref);
            }
        }
        await writer.flush();
        deleted += snap.size;
    }
}

/**
 * 기관의 업무 데이터를 지우고 컬렉션별 삭제 건수를 돌려준다. `organizations/{orgId}` 문서와
 * 보존 대상(위 주석)은 건드리지 않는다.
 *
 * 멱등이다 — 중간에 실패해 다음 주에 다시 돌아도 남은 것만 지운다. 실패는 예외로 올려
 * 호출자가 기관 문서를 남기게 한다(문서를 먼저 지우면 더는 purge 대상으로 잡히지 않는다).
 */
export async function purgeOrgData(db: Firestore, orgId: string): Promise<OrgPurgeCounts> {
    const counts: OrgPurgeCounts = {};
    let failed = false;
    const writer = db.bulkWriter();
    // 기본 동작은 일시 오류만 재시도한다. 끝내 실패한 건이 있으면 기관 문서를 남겨 다음 주에 재시도한다.
    writer.onWriteError((err) => {
        if (err.failedAttempts < 5) return true;
        failed = true;
        return false;
    });

    try {
        for (const target of ORG_PURGE_ROOT_COLLECTIONS) {
            counts[target.collection] = await purgeRootCollection(db, writer, target, orgId);
        }

        const orgRef = db.collection("organizations").doc(orgId);
        for (const sub of await orgRef.listCollections()) {
            if (ORG_PURGE_RETAINED_SUBCOLLECTIONS.has(sub.id)) continue;
            const before = (await sub.count().get()).data().count;
            await db.recursiveDelete(sub, writer);
            counts[`organizations/${sub.id}`] = before;
        }
    } finally {
        await writer.close();
    }

    if (failed) {
        throw new Error(`기관 데이터 일부를 지우지 못했습니다 (orgId=${orgId}) — 다음 주에 다시 시도합니다`);
    }
    return counts;
}

/** 로그·감사 요약용 한 줄 — 0건인 컬렉션은 뺀다 */
export function summarizePurgeCounts(counts: OrgPurgeCounts): { total: number; text: string } {
    const entries = Object.entries(counts).filter(([, n]) => n > 0);
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    const text = entries.length > 0 ? entries.map(([name, n]) => `${name} ${n}건`).join(", ") : "남은 업무 데이터 없음";
    return { total, text };
}
