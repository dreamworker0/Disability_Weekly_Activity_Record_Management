/**
 * 정리 스크립트 — 삭제된 이용자를 참조하는 고아 문서를 **백업한 뒤** 삭제한다.
 *
 * 먼저 `diagnose-orphan-beneficiary-refs.ts` 로 무엇이 얼마나 남았는지 보고,
 * 지울 대상이 맞다고 판단한 뒤에 이 스크립트를 쓴다.
 *
 * ## 안전장치 네 겹
 *  1. **`--org` 필수** — 전체 기관 일괄 삭제 경로를 아예 두지 않는다. 실수의 폭발 반경을
 *     한 기관으로 묶는다.
 *  2. **dry-run 기본** — `--execute` 를 명시하지 않으면 무엇을 지울지 출력만 하고 끝난다.
 *  3. **백업 먼저** — 삭제 대상 문서 전체를 JSON 으로 내보내고, **그 파일 쓰기가 성공한
 *     뒤에만** 삭제로 넘어간다. 백업에 실패하면 아무것도 지우지 않는다.
 *  4. **살아 있는 이용자는 건드리지 않는다** — 현재 `beneficiaries` 에 존재하는 id 를
 *     참조하는 문서, `beneficiaryId` 가 비어 있는 문서(활동계획의 '반 공통')는 대상에서 뺀다.
 *
 * ## 백업 파일로 되돌리려면
 * `restore-orphan-backup.ts` 를 쓴다. 손으로 `set(data)` 하면 안 된다 — Firestore Timestamp 가
 * JSON 에서 `{_seconds,_nanoseconds}` 평범한 객체로 직렬화되어, 그대로 쓰면 `createdAt` 등이
 * Timestamp 가 아닌 맵으로 복원돼 정렬·`toDate()` 가 깨진다. 복원 스크립트가 이를 되살린다.
 *
 *   npx tsx scripts/restore-orphan-backup.ts --file=<백업.json>            # 미리보기
 *   npx tsx scripts/restore-orphan-backup.ts --file=<백업.json> --execute  # 실제 복원
 *
 * ## 지우기 전에 확인할 것
 * 활동기록은 서비스 제공 증빙이라 보존 의무 대상일 수 있다. 이 스크립트는 그 판단을 하지
 * 않는다 — 판단은 사람이 하고, 스크립트는 판단한 대로 실행만 한다.
 *
 * ## 실행 — 반드시 **레포 루트**에서
 *
 * bash / zsh (macOS·Linux):
 *   GOOGLE_APPLICATION_CREDENTIALS=<키파일경로> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId>            # 미리보기
 *   GOOGLE_APPLICATION_CREDENTIALS=<키파일경로> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId> --execute  # 백업 후 삭제
 *
 * PowerShell (Windows) — 한 줄 앞에 붙이는 bash 문법이 없다. 환경변수를 먼저 세팅한다:
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\경로\키파일.json"
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId>              # 미리보기
 *   npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId> --execute    # 백업 후 삭제
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { BENEFICIARY_REFERENCES } from '../src/lib/firestore/beneficiaryReferences';

function getArg(name: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

const ORG_ID = getArg('org');
const EXECUTE = hasFlag('execute');

if (!ORG_ID) {
  console.error('--org=<orgId> 는 필수입니다. 전체 기관 일괄 삭제는 지원하지 않습니다.');
  console.error('먼저 diagnose-orphan-beneficiary-refs.ts 로 대상을 확인하세요.');
  process.exit(1);
}

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

/** Firestore writeBatch 한도는 500 이다. 여유를 둬 450 씩 끊는다. */
const BATCH_SIZE = 450;

interface OrphanDoc {
  collection: string;
  id: string;
  label: string;
  /** 복원용 원본 데이터 전체 */
  data: FirebaseFirestore.DocumentData;
}

async function collectOrphans(orgId: string): Promise<{ orphans: OrphanDoc[]; scanned: number; aliveCount: number }> {
  const benSnap = await db.collection('beneficiaries').where('orgId', '==', orgId).get();
  const aliveIds = new Set(benSnap.docs.map(d => d.id));

  const orphans: OrphanDoc[] = [];
  let scanned = 0;

  for (const spec of BENEFICIARY_REFERENCES) {
    const snap = await db.collection(spec.col).where(spec.orgField, '==', orgId).get();
    scanned += snap.size;

    for (const d of snap.docs) {
      const data = d.data();
      const benId = data.beneficiaryId ? String(data.beneficiaryId) : '';

      // 활동계획의 '반 공통' 문서는 beneficiaryId 가 비어 있다 — 이용자를 참조하지 않으므로
      // 고아가 아니다. 이걸 대상에 넣으면 정상 문서를 지운다.
      if (!benId) continue;
      if (aliveIds.has(benId)) continue;

      orphans.push({ collection: spec.col, id: d.id, label: spec.label, data });
    }
  }

  return { orphans, scanned, aliveCount: aliveIds.size };
}

function summarize(orphans: OrphanDoc[]): Map<string, number> {
  const perLabel = new Map<string, number>();
  for (const o of orphans) perLabel.set(o.label, (perLabel.get(o.label) ?? 0) + 1);
  return perLabel;
}

/** 삭제 대상 이용자별 요약 — 지우기 직전에 "누구의 자료를 지우는지" 눈으로 확인하게 한다. */
function summarizeByBeneficiary(orphans: OrphanDoc[]): Map<string, { name: string; count: number }> {
  const perBen = new Map<string, { name: string; count: number }>();
  for (const o of orphans) {
    const id = String(o.data.beneficiaryId ?? '');
    const name = String(o.data.beneficiaryName ?? '') || '(이름 없음)';
    const cur = perBen.get(id);
    if (cur) {
      cur.count++;
      if (cur.name === '(이름 없음)' && name !== '(이름 없음)') cur.name = name;
    } else {
      perBen.set(id, { name, count: 1 });
    }
  }
  return perBen;
}

/**
 * 백업 기본 위치는 `backups/` 다 — 레포 루트가 아니다.
 *
 * 이 파일에는 이용자 이름과 활동기록 내용(개인정보)이 그대로 들어간다. 루트에 떨어뜨리면
 * `git add .` 한 번에 그대로 커밋될 수 있다. `backups/` 는 .gitignore 에 이미 등록돼 있어
 * 실수로 올라가지 않는다.
 */
function writeBackup(orphans: OrphanDoc[], orgId: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = resolve(getArg('out') ?? `./backups/orphan-backup-${orgId}-${stamp}.json`);
  mkdirSync(dirname(outPath), { recursive: true });

  const payload = {
    meta: {
      projectId: PROJECT_ID,
      orgId,
      exportedAt: new Date().toISOString(),
      total: orphans.length,
      counts: Object.fromEntries(summarize(orphans)),
      note: '복원: npx tsx scripts/restore-orphan-backup.ts --file=<이 파일> --execute (Timestamp 는 {_seconds,_nanoseconds} 로 직렬화되어 있어 손으로 set() 하면 안 된다)',
    },
    documents: orphans,
  };

  // 백업 실패 시 여기서 throw 되어 삭제로 넘어가지 않는다 — 그게 이 함수의 요점이다.
  writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
  return outPath;
}

async function deleteOrphans(orphans: OrphanDoc[]): Promise<number> {
  let deleted = 0;

  for (let i = 0; i < orphans.length; i += BATCH_SIZE) {
    const chunk = orphans.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const o of chunk) batch.delete(db.collection(o.collection).doc(o.id));
    await batch.commit();
    deleted += chunk.length;
    console.log(`  삭제 ${deleted}/${orphans.length} …`);
  }

  return deleted;
}

async function main() {
  console.log(`고아 참조 정리 — ${EXECUTE ? '⚠️  실제 삭제 모드' : '미리보기(dry-run) — 아무것도 지우지 않습니다'}`);
  console.log(`프로젝트: ${PROJECT_ID} / 기관: ${ORG_ID}\n`);

  const { orphans, scanned, aliveCount } = await collectOrphans(ORG_ID!);
  console.log(`이용자 ${aliveCount}명 / 참조 문서 ${scanned}건 스캔`);

  if (orphans.length === 0) {
    console.log('고아 문서가 없습니다. 정리할 것이 없습니다. ✅');
    return;
  }

  console.log(`\n삭제 대상 ${orphans.length}건:`);
  for (const [label, n] of summarize(orphans)) {
    console.log(`  ${label.padEnd(10)} ${String(n).padStart(6)} 건`);
  }

  console.log('\n삭제된 이용자별:');
  for (const [id, { name, count }] of summarizeByBeneficiary(orphans)) {
    console.log(`  · ${name} [${id}] — ${count}건`);
  }

  if (!EXECUTE) {
    console.log('\n미리보기이므로 여기서 끝냅니다. 실제로 지우려면 --execute 를 붙이세요.');
    console.log('그때는 삭제 전에 위 문서 전체를 JSON 으로 백업합니다.');
    return;
  }

  console.log('\n백업 중…');
  const outPath = writeBackup(orphans, ORG_ID!);
  console.log(`백업 완료: ${outPath}`);
  console.log('(이 파일이 있어야 되돌릴 수 있습니다. 지우지 마세요.)');

  console.log('\n삭제 중…');
  const deleted = await deleteOrphans(orphans);

  console.log(`\n${'='.repeat(60)}`);
  console.log(`${deleted}건을 삭제했습니다. 백업: ${outPath}`);
  console.log('대시보드 "검토 대기 기록"에서 삭제된 이용자 이름이 사라졌는지 확인하세요.');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
