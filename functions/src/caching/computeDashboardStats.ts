import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
    buildDashboardStats,
    AllTimeAggregate,
    DashboardSourceDocument,
    ParsedData,
} from "./dashboard/builder";

/** 전체 기간 집계 캐시 문서. 하루 1회 풀스캔이 갱신한다. */
const ALL_TIME_DOC = "system/dashboardAllTime";

/**
 * 이 시간이 지난 캐시는 못 쓴다 → 풀스캔으로 갱신한다.
 * 6시간 주기이므로 20시간이면 하루에 정확히 한 번만 풀스캔이 걸린다(4회 중 1회).
 */
const ALL_TIME_MAX_AGE_MS = 20 * 60 * 60 * 1000;

/**
 * 증분 실행이 읽는 최근 창의 길이.
 *
 * 창 지표가 필요한 최장 구간은 "전월 1일 ~ 지금"이다. 매월 1일에 그 값이 최대가 되므로
 * (전월 1일까지 최대 62일) 넉넉히 90일을 잡는다. 30일 시계열·7일 활성·시간대 분포는
 * 모두 이 안에 들어온다.
 */
const RECENT_WINDOW_DAYS = 90;

/**
 * 최근 창 활동기록을 **두 쿼리의 합집합**으로 읽는다.
 *
 * 빌더는 기록의 시각을 `timestamp || createdAt || date` 순으로 정한다. Firestore 쿼리는
 * 한 번에 한 필드만 범위 조건을 걸 수 있어, 어느 한 필드로만 자르면 빌더가 창 안이라고
 * 볼 문서를 놓친다 — 예컨대 지난달 날짜로 뒤늦게 입력된 기록은 `date` 로는 밖이지만
 * `createdAt` 으로는 안이다. 그 불일치는 대시보드 수치를 **조용히** 바꾸므로,
 * 두 필드로 각각 긁어 문서 ID 로 합친다. (`timestamp` 는 현행 스키마에 없는 레거시 필드다)
 */
async function fetchRecentRecords(
    db: FirebaseFirestore.Firestore,
    now: Date,
): Promise<DashboardSourceDocument[]> {
    const cutoff = new Date(now.getTime() - RECENT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const cutoffDateKey = cutoff.toISOString().slice(0, 10); // 'YYYY-MM-DD'

    const [byDate, byCreatedAt] = await Promise.all([
        db.collection("activityRecords").where("date", ">=", cutoffDateKey).get(),
        db.collection("activityRecords").where("createdAt", ">=", Timestamp.fromDate(cutoff)).get(),
    ]);

    const merged = new Map<string, DashboardSourceDocument>();
    for (const snap of [byDate, byCreatedAt]) {
        for (const d of snap.docs) merged.set(d.id, { id: d.id, ...d.data() });
    }
    return [...merged.values()];
}

/** 캐시를 읽는다. 없거나 낡았으면 null → 호출부가 풀스캔한다. */
async function readAllTimeCache(
    db: FirebaseFirestore.Firestore,
    now: Date,
): Promise<AllTimeAggregate | null> {
    const snap = await db.doc(ALL_TIME_DOC).get();
    if (!snap.exists) return null;
    const data = snap.data();
    const computedAt = Number(data?.computedAt ?? 0);
    if (!computedAt || now.getTime() - computedAt > ALL_TIME_MAX_AGE_MS) return null;

    const agg = data?.aggregate as AllTimeAggregate | undefined;
    // 모양이 어긋난 캐시로 계산하면 대시보드가 조용히 틀린다 — 의심스러우면 풀스캔한다.
    if (!agg || typeof agg.totalActivityMinutes !== "number" || !agg.perOrg || !agg.orgActiveMonths) {
        return null;
    }
    return agg;
}

/**
 * SuperAdmin 대시보드 통계를 배치 계산하여 system/ 문서에 캐싱.
 * 활동기록은 전체 기간을 조회해 전체/기관 활동시간과 전월 통계를 정확히 계산한다.
 * 스냅샷 역직렬화(parsing) 비용을 1회로 줄이고, 서브모듈(builder)로 위임한다.
 *
 * 저장 경로:
 *   - system/dashboardStats       (카운터 & 요약)
 *   - system/dashboardTimeSeries  (30일 시계열 & 분포)
 *   - system/dashboardOrgRankings (조직별 데이터)
 */
export async function computeAllDashboardStats(): Promise<void> {
    const startTime = Date.now();
    const db = getFirestore();
    const now = new Date();

    // 0. 전체 기간 집계를 캐시에서 쓸 수 있는지 먼저 본다 (ADR-0007 안 A).
    //    쓸 수 있으면 활동기록을 최근 창만 읽는다 — 이 컬렉션이 read 비용의 전부다.
    const allTimeCache = await readAllTimeCache(db, now);
    const fullScan = allTimeCache === null;

    // 1. 컬렉션 병렬 조회
    //    organizations·users·beneficiaries·billingSnapshots 는 기관·이용자 수에 비례해
    //    총량이 작으므로 매 실행 전체를 읽는다. 활동기록만 창을 적용한다.
    const [
        orgSnap,
        userSnap,
        records,
        beneficiarySnap,
        pendingAppSnap,
        billingSnap,
    ] = await Promise.all([
        db.collection("organizations").get(),
        db.collection("users").get(),
        fullScan
            ? db.collection("activityRecords").get()
                .then(s => s.docs.map(d => ({ id: d.id, ...d.data() })) as DashboardSourceDocument[])
            : fetchRecentRecords(db, now),
        db.collection("beneficiaries").get(),
        db.collection("orgApplications").where("status", "==", "pending").count().get(),
        // 청구 추세용. 기관×청구월 1건이라 활동기록과 달리 총량이 선형으로 작다
        // (기관 100곳 × 24개월 = 2,400건). ADR-0007 의 이행 조건에 실질적 영향이 없다.
        db.collection("billingSnapshots").get(),
    ]);

    // 2. 메모리 상으로 1회 파싱하여 O(N) 순회 준비 (역직렬화 비용 최소화)
    const parsedData: ParsedData = {
        orgs: orgSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        users: userSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        records,
        // 풀스캔일 때만 배열 길이가 전체 수다. 증분에서는 캐시 값을 빌더가 쓴다.
        totalRecordsCount: fullScan ? records.length : undefined,
        beneficiaries: beneficiarySnap.docs.map(d => ({ id: d.id, ...d.data() })),
        billingSnapshots: billingSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        pendingAppsCount: pendingAppSnap.data().count,
        allTimeCache: allTimeCache ?? undefined,
    };

    // 2-1. 기관별 통계용 사전 버킷팅.
    // buildDashboardStats 는 orgFilterId 로 각 컬렉션을 필터링하므로, 기관마다 전체 배열을 재순회하면
    // O(기관수 × 전체문서수) 가 된다. 큰 배열을 orgId 로 미리 버킷팅해
    // 기관별 호출에는 해당 기관 문서만 넘긴다.
    const bucketBy = (
        arr: DashboardSourceDocument[],
        keyOf: (data: DashboardSourceDocument) => string | undefined,
    ): Map<string, DashboardSourceDocument[]> => {
        const m = new Map<string, DashboardSourceDocument[]>();
        for (const d of arr) {
            const k = keyOf(d);
            if (!k) continue;
            const list = m.get(k);
            if (list) list.push(d); else m.set(k, [d]);
        }
        return m;
    };
    const usersByOrg = bucketBy(parsedData.users, d => d.organizationId);
    const recordsByOrg = bucketBy(
        parsedData.records,
        d => d.organizationId || d.orgId,
    );
    const benByOrg = bucketBy(parsedData.beneficiaries, d => d.organizationId || d.orgId);

    // 3. 글로벌 통계 생성
    const allStats = buildDashboardStats(parsedData, null, startTime);
    
    const writeChunks: {docRef: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.DocumentData}[] = [];
    writeChunks.push({ docRef: db.doc("system/dashboardStats"), data: allStats.dashboardStats });
    writeChunks.push({ docRef: db.doc("system/dashboardTimeSeries"), data: allStats.dashboardTimeSeries });
    writeChunks.push({ docRef: db.doc("system/dashboardOrgRankings"), data: allStats.dashboardOrgRankings });

    // 4. 각 승인된 기관별 통계 생성 (버킷팅한 부분 집합만 넘겨 전체 재순회 회피)
    const approvedOrgs = allStats.dashboardOrgRankings.topOrgs;
    for (const org of approvedOrgs) {
        const orgParsed: ParsedData = {
            orgs: parsedData.orgs,
            users: usersByOrg.get(org.id) ?? [],
            records: recordsByOrg.get(org.id) ?? [],
            beneficiaries: benByOrg.get(org.id) ?? [],
            // 증분에서는 버킷 길이가 그 기관의 전체 수가 아니다 — 캐시가 진실이다.
            totalRecordsCount: fullScan ? (recordsByOrg.get(org.id)?.length ?? 0) : undefined,
            pendingAppsCount: parsedData.pendingAppsCount,
            allTimeCache: allTimeCache ?? undefined,
        };
        const orgStats = buildDashboardStats(orgParsed, org.id, startTime);
        writeChunks.push({ docRef: db.doc(`system/dashboardStats_${org.id}`), data: orgStats.dashboardStats });
        writeChunks.push({ docRef: db.doc(`system/dashboardTimeSeries_${org.id}`), data: orgStats.dashboardTimeSeries });
    }

    // 5. 배치 쓰기 처리
    const chunkLimit = 400;
    for (let i = 0; i < writeChunks.length; i += chunkLimit) {
        const chunk = writeChunks.slice(i, i + chunkLimit);
        const batch = db.batch();
        chunk.forEach(w => batch.set(w.docRef, w.data));
        await batch.commit();
    }

    // 6. 풀스캔이었으면 전체 기간 집계를 캐시에 남긴다 — 다음 3회 실행이 이걸 재사용한다.
    //    증분 실행은 캐시를 다시 쓰지 않는다(같은 값을 왕복시킬 뿐이고, computedAt 이
    //    갱신되면 풀스캔이 영원히 오지 않아 캐시가 늙지 않는 것처럼 보인다).
    if (fullScan) {
        await db.doc(ALL_TIME_DOC).set({
            computedAt: Date.now(),
            aggregate: allStats.allTimeAggregate,
        });
    }

    const elapsed = Date.now() - startTime;
    console.log(`[computeDashboardStats] 완료(${fullScan ? "풀스캔" : "증분"}): ${elapsed}ms, orgs=${allStats.dashboardStats.approvedOrgs}, records=${allStats.dashboardStats.totalRecords}, recordsRead=${records.length}, users=${allStats.dashboardStats.totalUsers}, dbWrites=${writeChunks.length}`);
}
