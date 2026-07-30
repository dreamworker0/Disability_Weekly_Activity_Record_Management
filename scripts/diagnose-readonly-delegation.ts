/**
 * 진단 스크립트(READ-ONLY) — 직원 메뉴 위임(employeeMenuPermissions) 사용 현황
 *
 * 목적: '읽기 전용(read)' 위임을 실제로 쓰는 기관이 있는지 센다.
 * 읽기 전용으로 위임된 화면도 편집 UI가 그대로 렌더되는 미완 지점이 있어
 * (`.agent/rules/role-based-access.md` §1.1), 컨트롤 비활성화(Phase 1) 착수 여부와
 * 우선순위를 이 수치로 정한다. read 를 쓰는 기관이 0이면 배너만으로 충분하다.
 *
 * organizations 문서의 name·employeeMenuPermissions 두 필드만 읽는다. 쓰기 없음.
 *
 * 실행 (PowerShell — 이 저장소의 기본 셸):
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "<sa.json 절대경로>"
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/diagnose-readonly-delegation.ts
 *
 * 실행 (bash):
 *   GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/diagnose-readonly-delegation.ts
 *
 * 서비스 계정 키는 Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성.
 * (사용자 계정 ADC 로는 Firestore 데이터 IAM 권한이 없어 403 이 난다 — 2026-07-30 확인)
 * 에뮬레이터 데이터를 보려면 FIRESTORE_EMULATOR_HOST 를 함께 지정한다.
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) {
  // bash 문법(VAR=값 명령)은 PowerShell 에서 동작하지 않아 실제로 여기서 걸린 적이 있다.
  console.error('❌ FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.\n');
  console.error('PowerShell:');
  console.error('  $env:GOOGLE_APPLICATION_CREDENTIALS = "<sa.json 절대경로>"');
  console.error('  $env:FIREBASE_PROJECT_ID = "disability-record-app"');
  console.error('  npx tsx scripts/diagnose-readonly-delegation.ts\n');
  console.error('bash:');
  console.error('  GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_PROJECT_ID=disability-record-app \\');
  console.error('    npx tsx scripts/diagnose-readonly-delegation.ts');
  process.exit(1);
}
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

type Access = 'read' | 'write';

async function main() {
  console.log('🔬 직원 메뉴 위임 현황 진단 (READ-ONLY)\n');

  const snap = await db.collection('organizations').select('name', 'employeeMenuPermissions').get();

  const readByMenu = new Map<string, number>();
  const writeByMenu = new Map<string, number>();
  const orgsWithRead: { name: string; menus: string[] }[] = [];
  const orgsWithWrite: { name: string; menus: string[] }[] = [];
  let orgsWithAnyDelegation = 0;

  for (const doc of snap.docs) {
    const data = doc.data();
    const name = String(data.name ?? doc.id);
    const perms = (data.employeeMenuPermissions ?? {}) as Record<string, Access>;
    const entries = Object.entries(perms);
    if (entries.length === 0) continue;
    orgsWithAnyDelegation += 1;

    const reads = entries.filter(([, v]) => v === 'read').map(([k]) => k);
    const writes = entries.filter(([, v]) => v === 'write').map(([k]) => k);

    if (reads.length > 0) {
      orgsWithRead.push({ name, menus: reads });
      reads.forEach(m => readByMenu.set(m, (readByMenu.get(m) ?? 0) + 1));
    }
    if (writes.length > 0) {
      orgsWithWrite.push({ name, menus: writes });
      writes.forEach(m => writeByMenu.set(m, (writeByMenu.get(m) ?? 0) + 1));
    }
  }

  // 한 기관이 read 와 write 를 동시에 쓸 수 있어(실제로 그런 기관이 있다) 단순히
  // read 개수 + write 개수를 나열하면 합이 위임 기관 수를 넘어 모순처럼 보인다.
  // 겹치지 않는 세 갈래로 쪼개 합이 맞게 출력한다.
  const readNames = new Set(orgsWithRead.map(o => o.name));
  const writeNames = new Set(orgsWithWrite.map(o => o.name));
  const bothCount = [...readNames].filter(n => writeNames.has(n)).length;

  console.log(`전체 기관: ${snap.size}개`);
  console.log(`메뉴 위임을 설정한 기관: ${orgsWithAnyDelegation}개`);
  console.log(`  ├─ read 만 사용:         ${readNames.size - bothCount}개`);
  console.log(`  ├─ write 만 사용:        ${writeNames.size - bothCount}개`);
  console.log(`  └─ read·write 함께 사용: ${bothCount}개`);
  console.log(`(유형별 합계 — 중복 포함: read ${readNames.size}개 / write ${writeNames.size}개)\n`);

  const dump = (title: string, orgs: { name: string; menus: string[] }[], byMenu: Map<string, number>) => {
    if (orgs.length === 0) {
      console.log(`${title}: 없음\n`);
      return;
    }
    console.log(`${title}:`);
    for (const o of orgs) console.log(`  ${o.name} → ${o.menus.join(', ')}`);
    console.log('  ── 메뉴별 기관 수 ──');
    [...byMenu.entries()].sort((a, b) => b[1] - a[1]).forEach(([m, c]) => console.log(`  ${m}: ${c}`));
    console.log('');
  };

  dump('=== read(읽기 전용) 위임 ===', orgsWithRead, readByMenu);
  dump('=== write 위임 (참고) ===', orgsWithWrite, writeByMenu);

  if (orgsWithRead.length === 0) {
    console.log('👉 결론: read 위임을 쓰는 기관이 없다. 컨트롤 비활성화(Phase 1)는 우선순위 낮음 —');
    console.log('   AdminLayout 의 읽기 전용 배너만으로 충분하다.');
  } else {
    const top = [...readByMenu.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
    console.log(`👉 결론: read 위임이 실제로 쓰인다. Phase 1(진입점 게이팅)을 아래 순서로 진행 권장:`);
    console.log(`   ${top.join(' → ')}`);
  }

  console.log('\n✅ 진단 완료 — 변경 없음.');
}

main().catch(err => { console.error('❌ 진단 실패:', err); process.exit(1); });
