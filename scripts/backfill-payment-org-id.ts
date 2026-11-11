/**
 * 백필 — `payments` 문서에 결제한 기관(`orgId`)을 채운다.
 *
 * ## 왜
 * 결제 원장의 주인은 결제한 사람이 아니라 기관이다. 2026-11 부터 firestore.rules 는
 * `isOrgAdmin(resource.data.orgId)` 로 결제 내역을 열고, 결제 내역 화면도 `orgId` 로 조회한다.
 * 그런데 그 전에 `confirmPayment` 가 만든 문서에는 `uid` 만 있고 `orgId` 가 없다 — 그대로 두면
 * 기존 결제 내역이 화면에서 사라진다(규칙 평가 실패 = 거부).
 *
 * ## 어디서 가져오나
 * `payments/{orderId}` 의 문서 ID 가 주문 ID 다. 주문(`orders/{orderId}`)은 createOrder 가 처음부터
 * `orgId` 를 서버 claims 에서 적어 두었으므로 그 값을 옮긴다. 주문이 없거나 주문에도 orgId 가 없으면
 * 건드리지 않고 보고만 한다(사람이 판단).
 *
 * `--from-payer`: 주문이 없는 결제(createOrder 도입 전, 2026-05)는 **결제자의 현재 소속 기관**으로
 * 채운다. 결제자가 superAdmin 이면 운영자의 연동 시험 결제일 가능성이 커서 제외한다(보고만) —
 * 기관 관리자에게 운영자의 시험 결제가 보이면 안 된다.
 *
 * ## 안전장치
 *  - 기본은 미리보기(읽기 전용). `--execute` 일 때만 쓴다.
 *  - 운영 DB 쓰기는 `FIREBASE_MIGRATION_PROD_CONFIRM=YES` 가 함께 필요하다.
 *  - 멱등 — 이미 orgId 가 있는 문서는 건너뛴다. `orgId` 한 필드만 갱신하고 다른 값은 건드리지 않는다.
 *
 * ## 실행 — 레포 루트에서 (gcloud ADC 또는 GOOGLE_APPLICATION_CREDENTIALS)
 * PowerShell:
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/backfill-payment-org-id.ts              # 미리보기
 *   $env:FIREBASE_MIGRATION_PROD_CONFIRM = "YES"
 *   npx tsx scripts/backfill-payment-org-id.ts --execute    # 적용
 * 에뮬레이터: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 를 세팅하면 그쪽으로 붙는다.
 */
import { pathToFileURL } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const EXECUTE = process.argv.includes('--execute');
const FROM_PAYER = process.argv.includes('--from-payer');
const IS_EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID ?? (IS_EMULATOR ? 'demo-project' : undefined);
const BATCH_SIZE = 450;

async function main(): Promise<void> {
    if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 필요합니다 (에뮬레이터면 FIRESTORE_EMULATOR_HOST).');
    if (EXECUTE && !IS_EMULATOR && process.env.FIREBASE_MIGRATION_PROD_CONFIRM !== 'YES') {
        console.error('🛑 운영 DB 쓰기입니다. FIREBASE_MIGRATION_PROD_CONFIRM=YES 를 함께 세팅해야 합니다.');
        process.exit(1);
    }
    initializeApp(IS_EMULATOR ? { projectId: PROJECT_ID } : { projectId: PROJECT_ID, credential: applicationDefault() });
    const db = getFirestore();
    console.log(`${IS_EMULATOR ? 'ℹ️ 에뮬레이터' : '⚠️ 운영'} DB (${PROJECT_ID}) · ${EXECUTE ? '⚡ 적용' : '🔍 미리보기'}\n`);

    const payments = await db.collection('payments').get();
    const missing = payments.docs.filter(d => {
        const v = d.get('orgId');
        return typeof v !== 'string' || v === '';
    });
    console.log(`payments 전체 ${payments.size}건 · orgId 없음 ${missing.length}건`);
    if (missing.length === 0) {
        console.log('채울 것이 없습니다.');
        return;
    }

    const orderRefs = missing.map(d => db.collection('orders').doc(d.id));
    const orders = orderRefs.length > 0 ? await db.getAll(...orderRefs) : [];
    const plan: { ref: FirebaseFirestore.DocumentReference; orgId: string }[] = [];
    const unresolved: string[] = [];
    for (const [i, p] of missing.entries()) {
        const orgId = orders[i]?.get('orgId');
        if (typeof orgId === 'string' && orgId) {
            plan.push({ ref: p.ref, orgId });
            continue;
        }
        const reason = orders[i]?.exists ? '주문에 orgId 없음' : '주문 없음';
        const payerUid = p.get('uid');
        if (FROM_PAYER && typeof payerUid === 'string' && payerUid) {
            const payer = await db.collection('users').doc(payerUid).get();
            const payerOrg = payer.get('organizationId');
            if (payer.get('role') === 'superAdmin') {
                unresolved.push(`${p.id} (${reason} · 결제자가 superAdmin — 시험 결제로 보고 제외)`);
            } else if (typeof payerOrg === 'string' && payerOrg) {
                plan.push({ ref: p.ref, orgId: payerOrg });
                console.log(`  ${p.id}: ${reason} → 결제자 현재 기관 ${payerOrg}`);
            } else {
                unresolved.push(`${p.id} (${reason} · 결제자 소속 없음)`);
            }
            continue;
        }
        unresolved.push(`${p.id} (${reason}${FROM_PAYER ? '' : ' — --from-payer 로 결제자 기관을 쓸 수 있다'})`);
    }

    const byOrg = new Map<string, number>();
    for (const { orgId } of plan) byOrg.set(orgId, (byOrg.get(orgId) ?? 0) + 1);
    console.log(`\n채울 수 있음 ${plan.length}건`);
    for (const [orgId, n] of byOrg) console.log(`  - ${orgId}: ${n}건`);
    if (unresolved.length > 0) {
        console.log(`\n⚠️ 채울 수 없음 ${unresolved.length}건 — 사람이 확인해야 한다 (규칙상 기관 관리자에게 보이지 않는다)`);
        for (const line of unresolved) console.log(`  - ${line}`);
    }

    if (!EXECUTE) {
        console.log('\n미리보기만 했습니다. 적용하려면 --execute 를 붙이세요.');
        return;
    }

    let written = 0;
    for (let i = 0; i < plan.length; i += BATCH_SIZE) {
        const batch = db.batch();
        for (const { ref, orgId } of plan.slice(i, i + BATCH_SIZE)) batch.update(ref, { orgId });
        await batch.commit();
        written += Math.min(BATCH_SIZE, plan.length - i);
    }
    console.log(`\n✅ ${written}건에 orgId 를 채웠습니다.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error('❌ 실패:', err);
        process.exit(1);
    });
}
