/**
 * 복원 스크립트 — `cleanup-orphan-beneficiary-refs.ts` 가 만든 백업 JSON 을 되돌린다.
 *
 * 정리 스크립트는 지우기 전에 문서 전체를 JSON 으로 내보낸다. 그 파일만 있으면 삭제를
 * 취소할 수 있다. 이 스크립트가 그 절반을 담당한다.
 *
 * ## JSON 을 그대로 set() 하면 안 되는 이유
 * Firestore Timestamp 는 JSON 직렬화 과정에서 `{_seconds, _nanoseconds}` 라는 **평범한
 * 객체**가 된다. 그대로 쓰면 `createdAt`·`updatedAt` 이 Timestamp 가 아닌 맵으로 복원되어
 * `orderBy('createdAt')` 도, `toDate()` 도 깨진다. 화면에서는 날짜 자리가 비어 보인다.
 * 그래서 여기서 **재귀적으로 Timestamp 로 되살린 뒤** 쓴다.
 *
 * ## 안전장치
 *  1. **dry-run 기본** — `--execute` 없으면 무엇을 되살릴지 출력만 한다.
 *  2. **기존 문서는 건너뛴다** — 같은 id 가 이미 살아 있으면 덮어쓰지 않는다.
 *     정말 덮어써야 하면 `--overwrite` 를 명시한다.
 *  3. **기관 확인** — 백업의 `meta.orgId` 를 출력한다. `--org=` 를 주면 일치할 때만 진행한다.
 *
 * ## 되살리기 전에 확인할 것
 * 고아 문서를 되살려도 **이용자 문서는 돌아오지 않는다.** 참조 대상이 없는 상태 그대로
 * 복원되므로 대시보드에 다시 삭제된 이용자 이름이 뜬다. 되살리는 목적이 "잘못 지웠으니
 * 이용자를 재등록하고 기록을 살린다" 라면, 이용자를 **먼저 재등록**하고(같은 문서 ID 로)
 * 이 스크립트를 돌려야 정상 상태가 된다.
 *
 * ## 실행 — 반드시 **레포 루트**에서
 *
 * bash / zsh (macOS·Linux):
 *   GOOGLE_APPLICATION_CREDENTIALS=<키파일경로> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/restore-orphan-backup.ts --file=backups/orphan-backup-....json
 *
 * PowerShell (Windows) — 환경변수를 먼저 세팅한다:
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\경로\키파일.json"
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/restore-orphan-backup.ts --file=backups\orphan-backup-....json            # 미리보기
 *   npx tsx scripts/restore-orphan-backup.ts --file=backups\orphan-backup-....json --execute  # 실제 복원
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

function getArg(name: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

/** Firestore writeBatch 한도는 500 이다. 여유를 둬 450 씩 끊는다. */
const BATCH_SIZE = 450;
/** 존재 확인(getAll)의 한 번 요청 크기. 너무 크면 gRPC 메시지 한도에 걸린다. */
const EXISTS_CHUNK = 300;

interface BackupDoc {
  collection: string;
  id: string;
  label: string;
  data: Record<string, unknown>;
}

interface BackupFile {
  meta?: {
    projectId?: string;
    orgId?: string;
    exportedAt?: string;
    total?: number;
  };
  documents?: BackupDoc[];
}

/**
 * `{_seconds, _nanoseconds}` 로 납작해진 Timestamp 를 재귀적으로 되살린다.
 *
 * 두 키만 가진 객체를 Timestamp 로 본다 — 앱 데이터에 이 조합을 쓰는 필드는 없다.
 * 배열·중첩 객체(활동기록의 슬롯 배열 등) 안쪽까지 훑는다.
 */
export function reviveTimestamps(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(reviveTimestamps);

  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (
    keys.length === 2 &&
    typeof obj._seconds === 'number' &&
    typeof obj._nanoseconds === 'number'
  ) {
    return new Timestamp(obj._seconds, obj._nanoseconds);
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = reviveTimestamps(v);
  return out;
}

/** 복원 전 존재 확인 — 이미 살아 있는 문서를 조용히 덮어쓰지 않기 위해서다. */
async function findExisting(db: Firestore, docs: BackupDoc[]): Promise<Set<string>> {
  const existing = new Set<string>();

  for (let i = 0; i < docs.length; i += EXISTS_CHUNK) {
    const chunk = docs.slice(i, i + EXISTS_CHUNK);
    const refs = chunk.map(d => db.collection(d.collection).doc(d.id));
    const snaps = await db.getAll(...refs);
    snaps.forEach((s, idx) => {
      if (s.exists) existing.add(`${chunk[idx].collection}/${chunk[idx].id}`);
    });
  }

  return existing;
}

function summarize(docs: BackupDoc[]): Map<string, number> {
  const perLabel = new Map<string, number>();
  for (const d of docs) perLabel.set(d.label, (perLabel.get(d.label) ?? 0) + 1);
  return perLabel;
}

async function restore(db: Firestore, docs: BackupDoc[]): Promise<number> {
  let written = 0;

  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const chunk = docs.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const d of chunk) {
      const data = reviveTimestamps(d.data) as FirebaseFirestore.DocumentData;
      batch.set(db.collection(d.collection).doc(d.id), data);
    }
    await batch.commit();
    written += chunk.length;
    console.log(`  복원 ${written}/${docs.length} …`);
  }

  return written;
}

async function main() {
  const FILE = getArg('file');
  const EXPECT_ORG = getArg('org');
  const EXECUTE = hasFlag('execute');
  const OVERWRITE = hasFlag('overwrite');

  if (!FILE) {
    console.error('--file=<백업 JSON 경로> 는 필수입니다.');
    console.error('예: npx tsx scripts/restore-orphan-backup.ts --file=backups/orphan-backup-<orgId>-<시각>.json');
    process.exit(1);
  }

  const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
  if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
  initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
  const db = getFirestore();

  const path = resolve(FILE);
  console.log(`고아 백업 복원 — ${EXECUTE ? '⚠️  실제 쓰기 모드' : '미리보기(dry-run) — 아무것도 쓰지 않습니다'}`);
  console.log(`프로젝트: ${PROJECT_ID}`);
  console.log(`백업 파일: ${path}\n`);

  const parsed = JSON.parse(readFileSync(path, 'utf8')) as BackupFile;
  const docs = parsed.documents ?? [];

  if (docs.length === 0) {
    console.log('백업에 문서가 없습니다. 복원할 것이 없습니다.');
    return;
  }

  console.log(`백업 정보: 기관 ${parsed.meta?.orgId ?? '(알 수 없음)'} / 내보낸 시각 ${parsed.meta?.exportedAt ?? '(알 수 없음)'}`);

  // 백업이 만들어진 프로젝트와 지금 붙은 프로젝트가 다르면 멈춘다 — 운영 백업을
  // 개발 프로젝트에 쏟아붓는(혹은 그 반대) 사고를 막는다.
  if (parsed.meta?.projectId && parsed.meta.projectId !== PROJECT_ID) {
    console.error(`\n백업의 프로젝트(${parsed.meta.projectId})와 현재 프로젝트(${PROJECT_ID})가 다릅니다. 중단합니다.`);
    process.exit(1);
  }
  if (EXPECT_ORG && parsed.meta?.orgId && parsed.meta.orgId !== EXPECT_ORG) {
    console.error(`\n--org=${EXPECT_ORG} 와 백업의 기관(${parsed.meta.orgId})이 다릅니다. 중단합니다.`);
    process.exit(1);
  }

  console.log(`\n복원 대상 ${docs.length}건:`);
  for (const [label, n] of summarize(docs)) {
    console.log(`  ${label.padEnd(10)} ${String(n).padStart(6)} 건`);
  }

  console.log('\n기존 문서 확인 중…');
  const existing = await findExisting(db, docs);
  const fresh = docs.filter(d => !existing.has(`${d.collection}/${d.id}`));

  if (existing.size > 0) {
    console.log(`이미 존재하는 문서 ${existing.size}건 — ${OVERWRITE ? '⚠️  --overwrite 이므로 덮어씁니다' : '건너뜁니다 (덮어쓰려면 --overwrite)'}`);
  } else {
    console.log('이미 존재하는 문서 없음.');
  }

  const target = OVERWRITE ? docs : fresh;
  if (target.length === 0) {
    console.log('\n새로 쓸 문서가 없습니다. 이미 모두 복원돼 있습니다. ✅');
    return;
  }

  if (!EXECUTE) {
    console.log(`\n미리보기이므로 여기서 끝냅니다. 실제로 ${target.length}건을 쓰려면 --execute 를 붙이세요.`);
    console.log('참고: 고아 문서만 되살아납니다. 이용자 문서는 백업에 없으므로, 이용자를 되살리려면');
    console.log('      같은 문서 ID 로 먼저 재등록한 뒤 이 스크립트를 실행하세요.');
    return;
  }

  console.log('\n복원 중…');
  const written = await restore(db, target);

  console.log(`\n${'='.repeat(60)}`);
  console.log(`${written}건을 복원했습니다.`);
  console.log('이용자 문서는 복원되지 않습니다 — 필요하면 같은 ID 로 이용자를 재등록하세요.');
}

// 직접 실행할 때만 돈다. import 하면 부수효과 없이 reviveTimestamps 만 쓸 수 있다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    console.error(e);
    process.exit(1);
  });
}
