/**
 * 당사자 변경 이력 복구 — 문서 `history` 필드의 5건 상한 때문에 밀려난 이력을 되살린다.
 *
 * ## 배경
 *
 * `updateBeneficiary`/`addBeneficiary` 는 문서의 `history` 필드에 **최신 5건만** 담고, 전체
 * 이력은 서브컬렉션 `beneficiaries/{id}/hourHistories/{적용연월}` 에 따로 써 왔다. 그런데 그
 * 서브컬렉션을 읽는 코드가 앱 어디에도 없다(순수 보관용). 그래서 이력이 6건을 넘긴 당사자는
 * 가장 오래된 달이 문서에서 사라지고, `getBeneficiaryHoursForMonth` 가 그 달을 "이력 없음"으로
 * 취급해 **문서의 현재 값으로 과거 달을 계산**했다 — 배정시간·시비 시간·그룹형태 전부.
 *
 * 앱 코드에서는 상한을 없앴지만(2026-08), **이미 문서에서 밀려난 이력은 저절로 돌아오지 않는다.**
 * 이 스크립트가 서브컬렉션에 남아 있는 원본을 문서 배열로 되돌린다.
 *
 * ## 실행
 *
 * ```bash
 * # ① 에뮬레이터 드라이런 (기본)
 * npx tsx scripts/migrate-beneficiary-history-uncap.ts
 * # ② 에뮬레이터 실제 쓰기
 * npx tsx scripts/migrate-beneficiary-history-uncap.ts --run
 * # ③ 한 기관만 먼저 검증
 * npx tsx scripts/migrate-beneficiary-history-uncap.ts --run --org=<orgId>
 * # ④ 프로덕션 (반드시 `npm run db-export` 백업 후)
 * GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_MIGRATION_PROD_CONFIRM=YES \
 *   npx tsx scripts/migrate-beneficiary-history-uncap.ts --run
 * ```
 *
 * 멱등성: 서브컬렉션에만 있는 이력이 없으면 해당 문서를 스킵한다(재실행 안전).
 */
import admin from 'firebase-admin';
import { runMigration } from './migrate-template';

interface HistoryEntry {
  appliedYearMonth: string;
  allottedHours?: number;
  cityHours?: number | null;
  cityGroupType?: string | null;
  isActive?: boolean;
  updatedAt?: string;
  reason?: string;
}

interface BeneficiaryDocData {
  name?: string;
  orgId?: string;
  history?: HistoryEntry[];
}

function sortDesc(history: HistoryEntry[]): HistoryEntry[] {
  return [...history].sort((a, b) => {
    const monthCompare = b.appliedYearMonth.localeCompare(a.appliedYearMonth);
    if (monthCompare !== 0) return monthCompare;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--run');
  const orgArg = args.find(a => a.startsWith('--org='));
  const targetOrgId = orgArg ? orgArg.slice('--org='.length) : undefined;

  const db = admin.firestore();

  // runMigration 의 transform 은 동기 콜백이므로, 서브컬렉션 이력을 미리 모아 둔다.
  console.log('⏳ hourHistories 서브컬렉션을 먼저 수집합니다...');
  const colRef = db.collection('beneficiaries');
  const listQuery = targetOrgId ? colRef.where('orgId', '==', targetOrgId) : colRef;
  const listSnap = await listQuery.get();

  const subByDocId = new Map<string, HistoryEntry[]>();
  for (const d of listSnap.docs) {
    const subSnap = await d.ref.collection('hourHistories').get();
    subByDocId.set(
      d.id,
      subSnap.docs
        .map(s => s.data() as HistoryEntry)
        .filter(h => typeof h.appliedYearMonth === 'string' && /^\d{4}-\d{2}$/.test(h.appliedYearMonth)),
    );
  }
  console.log(`📚 ${listSnap.size}명의 서브컬렉션 이력을 수집했습니다.\n`);

  await runMigration<BeneficiaryDocData, { history: HistoryEntry[]; updatedAt: admin.firestore.FieldValue }>({
    collectionName: 'beneficiaries',
    dryRun,
    batchSize: 450,
    queryFilter: targetOrgId ? ref => ref.where('orgId', '==', targetOrgId) : undefined,
    transform: (docId, data) => {
      const docHistory = Array.isArray(data.history) ? data.history : [];
      const subHistory = subByDocId.get(docId) ?? [];

      // 문서에 있는 적용 연월은 문서 값을 우선한다(최근에 저장된 쪽). 문서에서 밀려나
      // 서브컬렉션에만 남은 달만 되살린다.
      const byMonth = new Map<string, HistoryEntry>();
      subHistory.forEach(h => byMonth.set(h.appliedYearMonth, h));
      docHistory.forEach(h => byMonth.set(h.appliedYearMonth, h));

      const recovered = byMonth.size - docHistory.length;
      if (recovered <= 0) return null; // 되살릴 이력 없음 → 스킵 (멱등성 가드)

      console.log(`  ↪︎ ${data.name ?? docId}: 이력 ${docHistory.length}건 → ${byMonth.size}건 (+${recovered})`);
      return {
        history: sortDesc([...byMonth.values()]),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };
    },
  });
}

import { fileURLToPath } from 'url';

const isMain = process.argv[1] && (
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1].endsWith('migrate-beneficiary-history-uncap.ts')
);

if (isMain) {
  main().catch(error => {
    console.error('❌ 이력 복구 마이그레이션 실패:', error);
    process.exit(1);
  });
}
