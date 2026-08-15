/**
 * 진단 스크립트(READ-ONLY) — 삭제된 이용자를 참조하는 고아 문서 집계
 *
 * ## 왜 필요한가
 * `deleteBeneficiary` 는 `beneficiaries/{id}` 문서와 서브컬렉션 `hourHistories` 만 지운다.
 * 그 이용자의 `beneficiaryId` 를 들고 있는 다른 컬렉션은 그대로 남는다. 서버 쪽에도
 * `onDocumentDeleted` 캐스케이드 트리거가 없다. 그래서 이용자를 지우면 활동기록·활동계획이
 * 주인 없는 상태로 남는다.
 *
 * 화면은 이 사실을 알 수 없다. 대시보드 '검토 대기 기록'은 `activityRecords` 를
 * `orgId` + `status == 'pending_review'` 로만 조회하고(이용자 명단과 조인하지 않는다),
 * 문서에 **비정규화되어 저장된** `beneficiaryName` 을 그대로 그린다. 그래서 이미 삭제된
 * 사람의 이름이 계속 목록에 뜨고, 승인하려 해도 대상이 없어 영원히 대기 상태로 남는다.
 *
 * ## 이 스크립트가 하지 않는 것
 * **아무것도 쓰지 않는다.** 무엇이 얼마나 남았는지만 센다. 활동기록은 서비스 제공 증빙이라
 * 보존 의무 대상일 수 있고, 테스트 데이터인지 실제 기록인지도 코드가 판단할 수 없다.
 * 정리 여부와 방법은 이 출력을 보고 사람이 정할 사안이다.
 *
 * ## 읽기 비용 주의
 * 대상 컬렉션을 기관 단위로 전체 스캔한다(문서 수만큼 읽기 과금). `computeDashboardStats`
 * 가 이미 6시간마다 전체 스캔을 돌고 있으므로, 무료 읽기 한도(5만/일)를 함께 쓴다는 점을
 * 감안해 운영 트래픽이 적은 시간대에 돌리고 가능하면 `--org` 로 좁힐 것.
 *
 * ## 실행 — 반드시 **레포 루트**에서
 *
 * bash / zsh (macOS·Linux):
 *   GOOGLE_APPLICATION_CREDENTIALS=<키파일경로> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/diagnose-orphan-beneficiary-refs.ts [--org=<orgId>] [--samples=5]
 *
 * PowerShell (Windows) — 한 줄 앞에 붙이는 bash 문법이 없다. 환경변수를 먼저 세팅한다:
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\경로\키파일.json"
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/diagnose-orphan-beneficiary-refs.ts --org=<orgId>
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { BENEFICIARY_REFERENCES } from '../src/lib/firestore/beneficiaryReferences';

function getArg(name: string): string | undefined {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

const ONLY_ORG = getArg('org');
const SAMPLES = Number(getArg('samples') ?? 5);

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

// 참조 컬렉션 목록은 삭제 가드와 **같은 정의**를 쓴다 — 목록이 갈라지면 가드는 막았는데
// 진단은 못 찾는 상황이 생긴다. (순수 데이터 모듈이라 웹 SDK 가 딸려오지 않는다)
const REFERENCES = BENEFICIARY_REFERENCES;

/** 고아 문서 하나에서 뽑아낸 표시용 정보. */
interface OrphanHit {
  docId: string;
  beneficiaryId: string;
  name?: string;
  date?: string;
  status?: string;
}

/** 이용자 1명 기준으로 모은 고아 집계. */
interface OrphanGroup {
  beneficiaryId: string;
  /** 비정규화 이름 중 처음 만난 값 — 삭제돼서 명단에는 없는 이름이다 */
  name?: string;
  /** 컬렉션 label → 건수 */
  counts: Map<string, number>;
  /** 컬렉션 label → 상태별 건수 */
  statuses: Map<string, Map<string, number>>;
  /** 날짜 최소·최대 */
  minDate?: string;
  maxDate?: string;
  samples: OrphanHit[];
}

function bump(m: Map<string, number>, key: string) {
  m.set(key, (m.get(key) ?? 0) + 1);
}

async function diagnoseOrg(orgId: string, orgName: string): Promise<boolean> {
  // 1. 현재 살아 있는 이용자 id 집합. 이 집합에 없는 beneficiaryId 가 고아다.
  const benSnap = await db.collection('beneficiaries').where('orgId', '==', orgId).get();
  const aliveIds = new Set(benSnap.docs.map(d => d.id));

  // 2. 참조 컬렉션을 훑으며 고아를 이용자 단위로 모은다.
  const groups = new Map<string, OrphanGroup>();
  const scanned = new Map<string, number>();

  for (const spec of REFERENCES) {
    const snap = await db.collection(spec.col).where(spec.orgField, '==', orgId).get();
    scanned.set(spec.label, snap.size);

    for (const d of snap.docs) {
      const data = d.data();
      const benId = data.beneficiaryId ? String(data.beneficiaryId) : '';

      // 활동계획의 '반 공통' 문서는 beneficiaryId 가 비어 있다 — 애초에 이용자를 참조하지
      // 않으므로 고아가 아니다. 빈 값을 고아로 세면 정상 문서가 전부 잡힌다.
      if (!benId) continue;
      if (aliveIds.has(benId)) continue;

      let g = groups.get(benId);
      if (!g) {
        g = { beneficiaryId: benId, counts: new Map(), statuses: new Map(), samples: [] };
        groups.set(benId, g);
      }

      const name = spec.nameField ? String(data[spec.nameField] ?? '') || undefined : undefined;
      const date = spec.dateField ? String(data[spec.dateField] ?? '') || undefined : undefined;
      const status = spec.statusField ? String(data[spec.statusField] ?? '') || undefined : undefined;

      if (!g.name && name) g.name = name;
      bump(g.counts, spec.label);

      if (status) {
        if (!g.statuses.has(spec.label)) g.statuses.set(spec.label, new Map());
        bump(g.statuses.get(spec.label)!, status);
      }

      // 날짜 형식이 'YYYY-MM-DD' 와 'YYYY-MM' 로 섞여 있지만 둘 다 사전순 = 시간순이라
      // 문자열 비교로 최소·최대를 잡아도 안전하다.
      if (date) {
        if (!g.minDate || date < g.minDate) g.minDate = date;
        if (!g.maxDate || date > g.maxDate) g.maxDate = date;
      }

      if (g.samples.length < SAMPLES) {
        g.samples.push({ docId: d.id, beneficiaryId: benId, name, date, status });
      }
    }
  }

  const scannedTotal = [...scanned.values()].reduce((a, b) => a + b, 0);

  if (groups.size === 0) {
    console.log(`\n■ ${orgName} (${orgId})`);
    console.log(`  이용자 ${aliveIds.size}명 / 참조 문서 ${scannedTotal}건 스캔 — 고아 없음 ✅`);
    return false;
  }

  console.log(`\n■ ${orgName} (${orgId})`);
  console.log(`  이용자 ${aliveIds.size}명 / 참조 문서 ${scannedTotal}건 스캔`);
  console.log(`  ⚠️  삭제된 이용자 ${groups.size}명을 참조하는 고아 문서가 있습니다.`);

  // 컬렉션별 합계
  const perCol = new Map<string, number>();
  for (const g of groups.values()) {
    for (const [label, n] of g.counts) perCol.set(label, (perCol.get(label) ?? 0) + n);
  }
  console.log('\n  [컬렉션별 고아 건수]');
  for (const spec of REFERENCES) {
    const n = perCol.get(spec.label) ?? 0;
    const total = scanned.get(spec.label) ?? 0;
    console.log(`    ${spec.label.padEnd(10)} ${String(n).padStart(6)} / ${total} 건`);
  }

  // 이용자별 상세
  console.log('\n  [삭제된 이용자별 상세]');
  const sorted = [...groups.values()].sort((a, b) => {
    const sum = (g: OrphanGroup) => [...g.counts.values()].reduce((x, y) => x + y, 0);
    return sum(b) - sum(a);
  });

  for (const g of sorted) {
    const total = [...g.counts.values()].reduce((a, b) => a + b, 0);
    const breakdown = [...g.counts].map(([label, n]) => `${label} ${n}`).join(', ');
    const period = g.minDate ? ` | ${g.minDate}~${g.maxDate}` : '';
    console.log(`\n    · ${g.name ?? '(이름 없음)'}  [${g.beneficiaryId}]  총 ${total}건${period}`);
    console.log(`      ${breakdown}`);

    for (const [label, st] of g.statuses) {
      const s = [...st].map(([k, n]) => `${k}=${n}`).join(' ');
      console.log(`      ${label} 상태: ${s}`);
    }

    for (const s of g.samples) {
      const bits = [s.date, s.status].filter(Boolean).join(' ');
      console.log(`      예) ${s.docId}${bits ? `  (${bits})` : ''}`);
    }
  }

  return true;
}

async function main() {
  console.log('고아 참조 진단 (READ-ONLY — 쓰기 없음)');
  console.log(`프로젝트: ${PROJECT_ID}`);

  const orgSnap = ONLY_ORG
    ? await db.collection('organizations').where('__name__', '==', ONLY_ORG).get()
    : await db.collection('organizations').get();

  if (orgSnap.empty) {
    console.log(ONLY_ORG ? `기관 ${ONLY_ORG} 을(를) 찾을 수 없습니다.` : '기관이 없습니다.');
    return;
  }

  let affected = 0;
  for (const orgDoc of orgSnap.docs) {
    const name = String(orgDoc.data().name ?? '(이름 없음)');
    if (await diagnoseOrg(orgDoc.id, name)) affected++;
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log(`기관 ${orgSnap.size}곳 중 ${affected}곳에 고아 참조가 있습니다.`);
  if (affected > 0) {
    console.log('\n다음 판단이 필요합니다:');
    console.log('  1. 실제 서비스 제공 기록인가, 테스트 데이터인가');
    console.log('  2. 실제 기록이라면 보존 의무 대상인가 (활동기록은 제공 증빙일 수 있음)');
    console.log('  3. 이용자를 되살릴 것인가(재등록), 기록을 정리할 것인가');
    console.log('\n이 스크립트는 아무것도 지우지 않습니다. 정리 스크립트는 위 판단 후 별도로 만드십시오.');
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
