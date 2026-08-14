import { getFirestore } from "firebase-admin/firestore";
import {
    buildDashboardStats,
    DashboardSourceDocument,
    ParsedData,
} from "./dashboard/builder";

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

    // 1. 컬렉션 병렬 조회
    const [
        orgSnap,
        userSnap,
        recordSnap,
        beneficiarySnap,
        pendingAppSnap,
        billingSnap,
    ] = await Promise.all([
        db.collection("organizations").get(),
        db.collection("users").get(),
        db.collection("activityRecords").get(),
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
        records: recordSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        totalRecordsCount: recordSnap.docs.length,
        beneficiaries: beneficiarySnap.docs.map(d => ({ id: d.id, ...d.data() })),
        billingSnapshots: billingSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        pendingAppsCount: pendingAppSnap.data().count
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
            totalRecordsCount: recordsByOrg.get(org.id)?.length ?? 0,
            pendingAppsCount: parsedData.pendingAppsCount,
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

    const elapsed = Date.now() - startTime;
    console.log(`[computeDashboardStats] 완료: ${elapsed}ms, orgs=${allStats.dashboardStats.approvedOrgs}, records=${allStats.dashboardStats.totalRecords}, users=${allStats.dashboardStats.totalUsers}, dbWrites=${writeChunks.length}`);
}
