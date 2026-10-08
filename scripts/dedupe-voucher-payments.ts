/**
 * 일회성 정리 스크립트: voucherPayments 의 완전 중복 문서 제거
 *
 * 업로드(`saveVoucherRows`)는 행마다 새 문서를 만들고 중복을 확인하지 않는다. 같은 엑셀(또는
 * 기간이 겹치는 엑셀)을 두 번 올리면 같은 결제가 두 벌 저장되고, 월 합계·대조에 두 번 잡힌다.
 * (2026-10-09 확인: 한 기관 2026-06-02 한 이용자의 정상결제·송영 승인취소 행이 순번까지 같은
 * 채로 두 벌씩 저장돼 있었다.)
 *
 * 중복 판정 — 결제 내용 필드가 **전부** 같을 때만(아래 FINGERPRINT_FIELDS). 업로드 메타
 * (`createdAt`·`uploadedBy`·감사 배치 마커)는 비교하지 않는다. 한 묶음에서 가장 먼저 저장된
 * 문서(createdAt, 같으면 문서 id 순) 하나를 남기고 나머지를 지운다. 다시 돌려도 결과가 같다.
 *
 * 안전장치 (data-migration-script 스킬 3절 — 파괴적 작업):
 * - 기본은 **읽기 전용 드라이런**. 지울 문서를 출력만 한다(이름 마스킹).
 * - 삭제는 `--execute` + `--org=<orgId>` + `FIREBASE_MIGRATION_PROD_CONFIRM=YES` 셋 다 필요.
 * - 삭제 전에 지울 문서 원본을 `backups/`(gitignore)에 JSON 으로 저장한다 — 복원은 그 파일로.
 * - FIREBASE_PROJECT_ID 가 없으면 에뮬레이터(demo-project)에 붙는다.
 *
 * 실행:
 *   # 에뮬레이터 드라이런
 *   npx tsx scripts/dedupe-voucher-payments.ts
 *   # 프로덕션 드라이런 (읽기 전용 — gcloud ADC)
 *   FIREBASE_PROJECT_ID=disability-record-app npx tsx scripts/dedupe-voucher-payments.ts [--org=<orgId>] [--ym=YYYY-MM]
 *   # 프로덕션 삭제 (npm run db-export 백업 먼저)
 *   FIREBASE_PROJECT_ID=disability-record-app FIREBASE_MIGRATION_PROD_CONFIRM=YES \
 *     npx tsx scripts/dedupe-voucher-payments.ts --execute --org=<orgId> [--ym=YYYY-MM]
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, Timestamp, type DocumentData, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const EXECUTE = args.includes('--execute');
const ORG = arg('org');
const YM = arg('ym');
const BATCH_SIZE = 400;

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  initializeApp({ projectId: 'demo-project' });
  console.log('ℹ️ 로컬 에뮬레이터에 연결했습니다 (demo-project).');
} else {
  if (EXECUTE && process.env.FIREBASE_MIGRATION_PROD_CONFIRM !== 'YES') {
    console.error('🛑 운영 DB 삭제에는 FIREBASE_MIGRATION_PROD_CONFIRM=YES 가 필요합니다. 중단합니다.');
    process.exit(1);
  }
  initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
  console.log(`⚠️ 운영 DB(${PROJECT_ID})에 연결했습니다.`);
}
if (EXECUTE && !ORG) {
  console.error('🛑 --execute 는 --org=<orgId> 로 대상 기관을 좁혀야 합니다. 중단합니다.');
  process.exit(1);
}
const db = getFirestore();

/** 결제 내용 필드 — 이 값들이 전부 같으면 같은 결제다. 레거시 이름은 정본으로 접어 비교한다(ADR-0003). */
const FINGERPRINT_FIELDS = [
  'orgId', 'yearMonth', 'seq', 'approvedAt', 'paymentType', 'businessType', 'serviceType',
  'beneficiaryName', 'headcount', 'staffName', 'amount', 'totalMinutes', 'startTime', 'endTime',
  'paymentMethod', 'retroReason',
] as const;
const LEGACY: Record<string, string> = { staffName: 'providerName', headcount: 'targetPersonnel', retroReason: 'retroactiveReason' };

function fingerprint(v: DocumentData): string {
  return JSON.stringify(FINGERPRINT_FIELDS.map(f => {
    if (f === 'totalMinutes') return Math.round(Number(v.totalMinutes) || Number(v.usedHours ?? 0) * 60);
    const raw = v[f] ?? (LEGACY[f] ? v[LEGACY[f]] : undefined);
    return raw === undefined || raw === null ? '' : String(raw);
  }));
}

const createdMillis = (d: QueryDocumentSnapshot) => {
  const c = d.get('createdAt');
  return c instanceof Timestamp ? c.toMillis() : Number.MAX_SAFE_INTEGER;
};
const mask = (s: unknown) => { const t = String(s ?? ''); return t.length <= 1 ? t : t[0] + '*'.repeat(t.length - 1); };

async function main() {
  console.log(`모드: ${EXECUTE ? '⚡ 삭제 실행' : '🔍 드라이런 (읽기 전용)'} · 기관=${ORG ?? '전체'} · 월=${YM ?? '전체'}\n`);

  let q: FirebaseFirestore.Query = db.collection('voucherPayments');
  if (ORG) q = q.where('orgId', '==', ORG);
  if (YM) q = q.where('yearMonth', '==', YM);
  const snap = await q.get();
  console.log(`조회: ${snap.size}건`);

  const groups = new Map<string, QueryDocumentSnapshot[]>();
  snap.docs.forEach(d => {
    const key = fingerprint(d.data());
    const arr = groups.get(key);
    if (arr) arr.push(d); else groups.set(key, [d]);
  });

  const toDelete: QueryDocumentSnapshot[] = [];
  groups.forEach(docs => {
    if (docs.length < 2) return;
    const [keep, ...extra] = [...docs].sort((a, b) => createdMillis(a) - createdMillis(b) || a.id.localeCompare(b.id));
    const v = keep.data();
    console.log(`\n· org=${v.orgId} ym=${v.yearMonth} 이용자=${mask(v.beneficiaryName)} seq=${v.seq} ${v.approvedAt} ` +
      `${v.paymentType}/${v.serviceType} ${v.amount}원 — ${docs.length}벌`);
    console.log(`    남김 ${keep.id}`);
    extra.forEach(d => console.log(`    삭제 ${d.id}`));
    toDelete.push(...extra);
  });

  console.log(`\n중복 묶음 ${[...groups.values()].filter(g => g.length > 1).length}개 · 삭제 대상 ${toDelete.length}건`);
  if (!EXECUTE || toDelete.length === 0) {
    if (!EXECUTE && toDelete.length) console.log('드라이런이라 아무것도 지우지 않았습니다. 지우려면 --execute --org=<orgId>.');
    return;
  }

  const dir = join(process.cwd(), 'backups');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `dedupe-voucher-payments-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify(toDelete.map(d => ({ id: d.id, data: d.data() })), null, 2), 'utf8');
  console.log(`💾 삭제 대상 원본 백업: ${file}`);

  for (let i = 0; i < toDelete.length; i += BATCH_SIZE) {
    const batch = db.batch();
    toDelete.slice(i, i + BATCH_SIZE).forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  console.log(`✅ ${toDelete.length}건 삭제 완료`);
}

main().catch(e => { console.error(e); process.exit(1); });
