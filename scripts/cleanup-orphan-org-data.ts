/**
 * 고아 기관 데이터 진단·정리 — 이미 사라진 기관이 남긴 업무 데이터를 **백업한 뒤** 지운다.
 *
 * ## 왜 생겼나
 * 2026-11 이전의 기관 영구 삭제(주간 `autoPurgeOrgs` 와 슈퍼관리자 [영구 삭제])는
 * `organizations/{orgId}` 문서와 소속 users 만 지웠다. 이용자(장애유형·연락처)·활동기록·계획·
 * 바우처 원본·기관 하위 설정이 고아로 남았고, 기관 문서가 없으니 다시는 파기 대상에 걸리지 않는다.
 * 앞으로의 삭제는 PR #406·#407 이 고쳤다 — 이 스크립트는 **이미 남은 것**을 치운다.
 *
 * 무엇이 "고아"인가: 기관 격리 필드(`orgId`/`organizationId`)가 가리키는 `organizations/{id}`
 * 문서가 **존재하지 않는** 데이터. 탈퇴·삭제 상태로 문서가 남아 있는 기관은 고아가 아니다 —
 * 30일 복구 기간이 있고, 지나면 자동 파기가 처리한다.
 *
 * 지우는 범위는 자동 파기와 같다(`functions/src/utils/orgDataPurge.ts` 를 그대로 쓴다):
 * 기관 귀속 최상위 컬렉션 + 이용자 하위 이력 + `organizations/{id}` 아래 하위 컬렉션 + Storage
 * `organizations/{id}/`. **접속기록(accessLogs)·결제/청구 기록은 남긴다**(법정 보존).
 *
 * ## 세 가지 모드
 *  1. 진단 (기본, `--org` 없음) — **읽기 전용**. 모든 컬렉션을 격리 필드만 골라(select) 훑어
 *     고아 orgId 별 건수를 낸다. 쓰기 없음.
 *  2. 미리보기 (`--org=<id>`) — 그 기관의 삭제 대상 목록·건수. 쓰기 없음.
 *  3. 실행 (`--org=<id> --execute`) — 대상 문서 전체를 `backups/` 에 JSON 으로 쓰고, **그 쓰기가
 *     성공한 뒤에만** 지운다. 기관 문서가 존재하면 거부한다(살아 있는 기관 보호).
 *
 * ## 안전장치
 *  - `--execute` 는 `--org` 필수 — 전체 일괄 삭제 경로를 두지 않는다.
 *  - 에뮬레이터가 아니면 `--execute` 에 `FIREBASE_MIGRATION_PROD_CONFIRM=YES` 가 함께 필요하다.
 *  - 감사 트리거는 기관 문서가 없는 기관의 서버 삭제를 건별로 남기지 않는다(#406) — 대신 이
 *    스크립트가 기관별 파기 요약 접속기록 1건을 남긴다.
 *
 * ## 백업과 되돌리기
 * 백업 JSON 은 `restore-orphan-backup.ts` 형식이다(`collection` 은 하위 컬렉션이면 전체 경로).
 *   npx tsx scripts/restore-orphan-backup.ts --file=backups/orphan-org-<id>-<시각>.json [--execute]
 * Storage 파일은 백업하지 않는다(대부분 이미 30일 정리 대상이던 증빙서류 사본).
 * ⚠️ 백업 파일 자체가 지우려던 개인정보다. 복원이 필요 없다고 확인되면 **로컬 백업도 지운다.**
 *
 * ## 실행 — 레포 루트에서 (gcloud ADC 또는 GOOGLE_APPLICATION_CREDENTIALS)
 * PowerShell:
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/cleanup-orphan-org-data.ts                          # 진단 (읽기 전용)
 *   npx tsx scripts/cleanup-orphan-org-data.ts --org=<orgId>            # 미리보기
 *   $env:FIREBASE_MIGRATION_PROD_CONFIRM = "YES"
 *   npx tsx scripts/cleanup-orphan-org-data.ts --org=<orgId> --execute  # 백업 후 삭제
 * 에뮬레이터: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 를 세팅하면 그쪽으로 붙는다.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import {
    getFirestore,
    Timestamp,
    type CollectionReference,
    type DocumentData,
    type DocumentReference,
    type Firestore,
} from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
    ORG_PURGE_RETAINED_SUBCOLLECTIONS,
    ORG_PURGE_ROOT_COLLECTIONS,
    purgeOrgData,
    summarizePurgeCounts,
} from '../functions/src/utils/orgDataPurge';

function getArg(name: string): string | undefined {
    const hit = process.argv.find(a => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : undefined;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

const ORG_ID = getArg('org');
const EXECUTE = hasFlag('execute');
const IS_EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
// 에뮬레이터 기본 프로젝트는 migrate-template.ts 와 같은 demo-project (다른 프로젝트면 FIREBASE_PROJECT_ID 로 지정)
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID ?? (IS_EMULATOR ? 'demo-project' : undefined);
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? `${PROJECT_ID}.firebasestorage.app`;
const SCAN_PAGE = 1000;

/** 접속기록 보존기간 — functions/src/utils/auditLog.ts AUDIT_RETENTION_DAYS 와 같다 */
const AUDIT_RETENTION_DAYS = 730;

interface BackupDoc {
    collection: string;
    id: string;
    label: string;
    data: DocumentData;
}

// ── 진단 ────────────────────────────────────────────────────────────────

/** 컬렉션 전체를 격리 필드만 골라 훑어 orgId → 건수를 센다 (문서 1건 = 읽기 1회) */
async function countByOrg(db: Firestore, collection: string, field: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
        let q = db.collection(collection).select(field).orderBy('__name__').limit(SCAN_PAGE);
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        for (const d of snap.docs) {
            const v = d.get(field);
            if (typeof v === 'string' && v) counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        if (snap.size < SCAN_PAGE) return counts;
        last = snap.docs[snap.docs.length - 1];
    }
}

async function diagnose(db: Firestore): Promise<void> {
    const orgRefs = await db.collection('organizations').listDocuments();
    const orgSnaps = orgRefs.length > 0 ? await db.getAll(...orgRefs) : [];
    const existing = new Set(orgSnaps.filter(s => s.exists).map(s => s.id));
    // 문서는 없는데 하위 컬렉션만 남은 기관(listDocuments 는 이런 "유령" 경로도 돌려준다)
    const phantom = orgSnaps.filter(s => !s.exists).map(s => s.id);
    console.log(`존재하는 기관 문서: ${existing.size}개 · 문서 없이 하위 컬렉션만 남은 기관: ${phantom.length}개\n`);

    const orphan = new Map<string, Record<string, number>>();
    const bump = (orgId: string, key: string, n: number) => {
        const row = orphan.get(orgId) ?? {};
        row[key] = (row[key] ?? 0) + n;
        orphan.set(orgId, row);
    };

    for (const { collection, field } of ORG_PURGE_ROOT_COLLECTIONS) {
        const counts = await countByOrg(db, collection, field);
        let orphanDocs = 0;
        for (const [orgId, n] of counts) {
            if (existing.has(orgId)) continue;
            bump(orgId, collection, n);
            orphanDocs += n;
        }
        const total = [...counts.values()].reduce((a, b) => a + b, 0);
        console.log(`  ${collection.padEnd(30)} 전체 ${String(total).padStart(6)}건 · 고아 ${orphanDocs}건`);
    }

    for (const orgId of phantom) {
        for (const sub of await db.collection('organizations').doc(orgId).listCollections()) {
            const n = (await sub.count().get()).data().count;
            const key = ORG_PURGE_RETAINED_SUBCOLLECTIONS.has(sub.id) ? `(보존) ${sub.id}` : `organizations/${sub.id}`;
            bump(orgId, key, n);
        }
    }

    // 계정은 이 스크립트가 지우지 않는다 — 보고만 한다.
    const userCounts = await countByOrg(db, 'users', 'organizationId');
    for (const [orgId, n] of userCounts) if (!existing.has(orgId)) bump(orgId, '(보고만) users', n);

    const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: 'organizations/' }).catch(() => [[]]);
    for (const f of files as { name: string }[]) {
        const orgId = f.name.split('/')[1];
        if (orgId && !existing.has(orgId)) bump(orgId, 'storage 파일', 1);
    }

    // 보존(접속기록)·보고만(계정) 항목뿐이면 지울 것이 없다 — 이미 정리된 기관이다.
    const isDeletable = (key: string) => !key.startsWith('(');
    const pending = [...orphan].filter(([, row]) => Object.keys(row).some(isDeletable));
    const done = [...orphan].filter(([, row]) => !Object.keys(row).some(isDeletable));
    const line = (orgId: string, row: Record<string, number>) =>
        `  - ${orgId}: ${Object.entries(row).map(([k, n]) => `${k} ${n}`).join(', ')}`;

    console.log(`\n지울 데이터가 남은 고아 기관 ${pending.length}곳`);
    for (const [orgId, row] of pending) console.log(line(orgId, row));
    if (done.length > 0) {
        console.log(`\n보존 기록·계정만 남은 기관 ${done.length}곳 (이 스크립트가 지울 것 없음)`);
        for (const [orgId, row] of done) console.log(line(orgId, row));
    }
    if (pending.length > 0) {
        console.log('\n한 기관씩 미리보기 → 실행:  --org=<orgId>  →  --org=<orgId> --execute');
    }
}

// ── 한 기관 ─────────────────────────────────────────────────────────────

/** 문서와 그 아래 하위 컬렉션 문서를 재귀로 모은다 */
async function collectTree(ref: DocumentReference, label: string, out: BackupDoc[]): Promise<void> {
    const snap = await ref.get();
    if (snap.exists) out.push({ collection: ref.parent.path, id: ref.id, label, data: snap.data() ?? {} });
    for (const sub of await ref.listCollections()) await collectCollection(sub, `${label}/${sub.id}`, out);
}

async function collectCollection(col: CollectionReference, label: string, out: BackupDoc[]): Promise<void> {
    for (const ref of await col.listDocuments()) await collectTree(ref, label, out);
}

async function collectOrgTargets(db: Firestore, orgId: string): Promise<BackupDoc[]> {
    const out: BackupDoc[] = [];
    for (const target of ORG_PURGE_ROOT_COLLECTIONS) {
        const snap = await db.collection(target.collection).where(target.field, '==', orgId).get();
        for (const d of snap.docs) {
            if (target.hasSubcollections) await collectTree(d.ref, target.collection, out);
            else out.push({ collection: target.collection, id: d.id, label: target.collection, data: d.data() });
        }
    }
    for (const sub of await db.collection('organizations').doc(orgId).listCollections()) {
        if (ORG_PURGE_RETAINED_SUBCOLLECTIONS.has(sub.id)) continue;
        await collectCollection(sub, `organizations/${sub.id}`, out);
    }
    return out;
}

async function runForOrg(db: Firestore, orgId: string): Promise<void> {
    const orgSnap = await db.collection('organizations').doc(orgId).get();
    if (orgSnap.exists) {
        console.error(`🛑 organizations/${orgId} 문서가 존재합니다 — 고아가 아닙니다. 지우지 않습니다.`);
        console.error('   탈퇴·삭제 기관이면 30일 뒤 자동 파기되거나, 슈퍼관리자 화면의 [영구 삭제]를 쓰세요.');
        process.exit(1);
    }

    const targets = await collectOrgTargets(db, orgId);
    const byLabel = new Map<string, number>();
    for (const t of targets) byLabel.set(t.label, (byLabel.get(t.label) ?? 0) + 1);
    const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: `organizations/${orgId}/` }).catch(() => [[]]);

    console.log(`기관 ${orgId} (문서 없음) — 삭제 대상 ${targets.length}건, Storage 파일 ${files.length}개`);
    for (const [label, n] of byLabel) console.log(`  ${label.padEnd(36)} ${n}건`);

    if (!EXECUTE) {
        console.log('\n미리보기만 했습니다. 지우려면 --execute 를 붙이세요 (백업 후 삭제).');
        return;
    }
    if (targets.length === 0 && files.length === 0) {
        console.log('지울 것이 없습니다.');
        return;
    }

    // 1. 백업 — 쓰기가 성공해야만 다음으로 간다
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = resolve(getArg('out') ?? `./backups/orphan-org-${orgId}-${stamp}.json`);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify({
        // restore-orphan-backup.ts 의 BackupFile 형식(meta.projectId·orgId·exportedAt·total + documents)
        meta: {
            projectId: PROJECT_ID,
            orgId,
            exportedAt: new Date().toISOString(),
            total: targets.length,
            note: '복원: npx tsx scripts/restore-orphan-backup.ts --file=<이 파일> --execute · 개인정보다 — 복원이 필요 없으면 이 파일도 지운다',
        },
        documents: targets,
    }, null, 2), 'utf8');
    console.log(`\n💾 백업: ${outPath} (${targets.length}건)`);

    // 2. 삭제 — 자동 파기와 같은 함수
    await getStorage().bucket(BUCKET).deleteFiles({ prefix: `organizations/${orgId}/` });
    const summary = summarizePurgeCounts(await purgeOrgData(db, orgId));

    // 3. 파기 기록 — 감사 트리거는 기관 문서가 없는 서버 삭제를 건별로 남기지 않는다
    const now = new Date();
    const kst = new Date(now.getTime() + 9 * 3_600_000);
    await db.collection(`organizations/${orgId}/accessLogs`).add({
        actorUid: 'system:cleanupOrphanOrgData',
        actorRole: 'system',
        sessionId: null,
        at: Timestamp.fromDate(now),
        yearMonth: `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`,
        action: 'delete',
        resource: 'organizations',
        subjectIds: [],
        subjectCount: summary.total,
        queryCond: `고아 기관 데이터 파기 — ${summary.text}`,
        changedFields: [],
        source: 'trigger',
        isBulk: true,
        expireAt: Timestamp.fromMillis(now.getTime() + AUDIT_RETENTION_DAYS * 86_400_000),
    });

    console.log(`🗑️  삭제 완료 — ${summary.text}, Storage 파일 ${files.length}개`);
    const left = await collectOrgTargets(db, orgId);
    console.log(left.length === 0 ? '✅ 남은 대상 0건' : `⚠️ 아직 ${left.length}건 남음 — 다시 실행하세요`);
}

async function main(): Promise<void> {
    if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 필요합니다 (에뮬레이터면 FIRESTORE_EMULATOR_HOST).');
    if (EXECUTE && !ORG_ID) {
        console.error('--execute 는 --org=<orgId> 와 함께만 쓸 수 있습니다. 전체 일괄 삭제는 지원하지 않습니다.');
        process.exit(1);
    }
    if (EXECUTE && !IS_EMULATOR && process.env.FIREBASE_MIGRATION_PROD_CONFIRM !== 'YES') {
        console.error('🛑 운영 DB 삭제입니다. FIREBASE_MIGRATION_PROD_CONFIRM=YES 를 함께 세팅해야 합니다.');
        process.exit(1);
    }

    initializeApp(IS_EMULATOR ? { projectId: PROJECT_ID } : { projectId: PROJECT_ID, credential: applicationDefault() });
    const db = getFirestore();
    console.log(`${IS_EMULATOR ? 'ℹ️ 에뮬레이터' : '⚠️ 운영'} DB (${PROJECT_ID}) · ${EXECUTE ? '⚡ 실행' : '🔍 읽기 전용'}\n`);

    if (ORG_ID) await runForOrg(db, ORG_ID);
    else await diagnose(db);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error('❌ 실패:', err);
        process.exit(1);
    });
}
