/**
 * 진단 스크립트(READ-ONLY) — 기관 증빙서류 AI 판별 현황
 *
 * 목적: "비영리로 판별되지 않으면 접수 자체를 막자"는 정책을 넣어도 되는지,
 * 그 임계값을 어디에 둘지를 **실제 데이터로** 정하기 위한 근거를 만든다.
 *
 * 핵심 질문은 하나다 — **AI 가 '비영리 아님/판단 불가' 라고 한 신청 중,
 * 사람이 결국 승인한 건이 몇 %인가.** 그 비율이 곧 접수 차단을 도입했을 때
 * 애먼 기관을 돌려보냈을 비율(오차단률)이다.
 *
 * 지금 구조상 자동 승인 조건(기관명 일치·고유번호 추출·비영리 판별·중복 없음)에
 * 미달해도 자동 거절은 하지 않고 pending 으로 남겨 superAdmin 이 판단한다
 * (`src/lib/orgApprovalBlockers.ts`). 그래서 '사람의 최종 판정'이 정답지 역할을 한다.
 *
 * organizations 문서만 읽는다. 쓰기 없음.
 *
 * 실행 (PowerShell — 이 저장소의 기본 셸):
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "<sa.json 절대경로>"
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/diagnose-org-document-verification.ts
 *
 * 실행 (bash):
 *   GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_PROJECT_ID=disability-record-app \
 *     npx tsx scripts/diagnose-org-document-verification.ts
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
  console.error('  npx tsx scripts/diagnose-org-document-verification.ts\n');
  console.error('bash:');
  console.error('  GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_PROJECT_ID=disability-record-app \\');
  console.error('    npx tsx scripts/diagnose-org-document-verification.ts');
  process.exit(1);
}
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

/** 사람의 최종 판정 — 정답지로 쓸 수 있는 상태인지 구분한다. */
type Verdict = '승인' | '거절' | '미확정';

interface Row {
  id: string;
  name: string;
  status: string;
  verdict: Verdict;
  aiVerified: boolean | undefined;
  /** AI 의 비영리 판별. undefined = 분석 전이거나 구버전 문서(=판단 불가). */
  nonProfit: boolean | undefined;
  documentType: string | undefined;
  uniqueNumber: string | undefined;
  extractedName: string | undefined;
  nameMatch: boolean | undefined;
  duplicate: boolean | undefined;
  ocrFailed: boolean;
}

/**
 * 고유번호/사업자번호 중간 2자리 — 국세청 코드 체계상 단체 성격이 여기서 갈린다.
 *
 *   82        비영리법인·단체 (고유번호증이 여기)
 *   83        국가·지방자치단체·지자체조합
 *   89        법인격 없는 사단·재단·기타 단체  ← 비영리인 경우가 많다
 *   81·85~88  영리법인 (본점·지점)
 *   80        다단계판매원
 *   01~79     개인 과세사업자 / 90~99 개인 면세사업자
 *
 * 프로덕션의 `isNonProfitDocument` 는 82/81/80 만 점수에 반영한다 — 83·89 가
 * 빠져 있어 지자체 직영 시설이나 법인격 없는 단체가 감점 없이 통과하지도,
 * 가점을 받지도 못한다. 차단 정책을 넣을 거라면 여기부터 손봐야 한다.
 */
function midCode(uniqueNumber: string | undefined): string | null {
  return uniqueNumber?.match(/\d{3}-(\d{2})-\d{5}/)?.[1] ?? null;
}

/** 영리법인이 확실한 코드만. 80(다단계판매원)·개인사업자 코드는 넣지 않는다. */
const FOR_PROFIT_CORP_CODES = new Set(['81', '85', '86', '87', '88']);

/** 로그에 번호를 통으로 남기지 않는다 — 중간 2자리만 있으면 분석에 충분하다. */
function maskNumber(uniqueNumber: string | undefined): string {
  const mid = midCode(uniqueNumber);
  if (mid) return `***-${mid}-*****`;
  return uniqueNumber ? '(형식 불일치)' : '(없음)';
}

/**
 * 제안 정책 B — "명백히 영리인 것만 차단" 이 잡아낼 대상인지.
 *
 * 프로덕션의 `isNonProfitDocument`(점수제)와 다르다. 저쪽은 '비영리인가'를 묻고
 * 이쪽은 '영리라고 단정할 수 있는가'를 묻는다 — 차단은 단정할 수 있을 때만
 * 해야 오차단이 안 난다. 이 함수는 아직 어디에도 적용돼 있지 않은 **후보 규칙**이며,
 * 아래 시뮬레이션에서 오차단률을 재는 용도로만 쓴다.
 */
function isDefinitelyForProfit(row: Row): boolean {
  const mid = midCode(row.uniqueNumber);
  if (mid && FOR_PROFIT_CORP_CODES.has(mid)) return true;

  const name = `${row.extractedName || ''} ${row.name || ''}`;
  return /주식회사|\(주\)|유한회사|유한책임/.test(name);
}

function pct(part: number, whole: number): string {
  if (whole === 0) return '—';
  return `${((part / whole) * 100).toFixed(1)}%`;
}

/** 값별 건수를 많은 순으로 출력한다. */
function printDistribution(title: string, counts: Map<string, number>, total: number) {
  console.log(`\n${title}`);
  if (counts.size === 0) {
    console.log('  (해당 없음)');
    return;
  }
  [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([key, count]) => {
      console.log(`  ${key.padEnd(24)} ${String(count).padStart(4)}건  (${pct(count, total)})`);
    });
}

function tally(rows: Row[], key: (row: Row) => string): Map<string, number> {
  const counts = new Map<string, number>();
  rows.forEach(row => {
    const k = key(row);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  });
  return counts;
}

async function main() {
  console.log('🔬 기관 증빙서류 AI 판별 현황 (READ-ONLY)\n');
  console.log(`프로젝트: ${PROJECT_ID}`);

  const snap = await db
    .collection('organizations')
    .select('name', 'status', 'aiVerified', 'aiVerifyDetail', 'aiVerifyError')
    .get();

  const rows: Row[] = snap.docs.map(doc => {
    const data = doc.data() as Record<string, unknown>;
    const detail = (data.aiVerifyDetail ?? {}) as Record<string, unknown>;
    const status = typeof data.status === 'string' ? data.status : 'pending';

    // withdrawn(자진 탈퇴)·deleted 는 승인을 거쳐 들어온 뒤 나간 기관이므로 '승인' 쪽이다.
    const verdict: Verdict =
      status === 'approved' || status === 'withdrawn' || status === 'deleted' ? '승인'
        : status === 'rejected' ? '거절'
          : '미확정';

    return {
      id: doc.id,
      name: typeof data.name === 'string' ? data.name : '(이름 없음)',
      status,
      verdict,
      aiVerified: typeof data.aiVerified === 'boolean' ? data.aiVerified : undefined,
      nonProfit: typeof detail.nonProfit === 'boolean' ? detail.nonProfit : undefined,
      documentType: typeof detail.documentType === 'string' ? detail.documentType : undefined,
      uniqueNumber: typeof detail.uniqueNumber === 'string' ? detail.uniqueNumber : undefined,
      extractedName: typeof detail.extractedName === 'string' ? detail.extractedName : undefined,
      nameMatch: typeof detail.nameMatch === 'boolean' ? detail.nameMatch : undefined,
      duplicate: typeof detail.duplicateUniqueNumber === 'boolean' ? detail.duplicateUniqueNumber : undefined,
      ocrFailed: data.aiVerifyError != null,
    };
  });

  const total = rows.length;
  console.log(`대상 기관 문서: ${total}건`);
  if (total === 0) {
    console.log('\n⚠️  organizations 컬렉션이 비어 있습니다. 프로젝트/인증을 확인하세요.');
    return;
  }

  printDistribution('📋 상태 분포', tally(rows, r => r.status), total);

  printDistribution(
    '🤖 AI 비영리 판별 결과',
    tally(rows, r =>
      r.nonProfit === true ? '비영리로 판별'
        : r.nonProfit === false ? '비영리 아님'
          : r.ocrFailed ? '판단 불가 (OCR 실패)'
            : '판단 불가 (분석 전·구버전)',
    ),
    total,
  );

  printDistribution('📄 문서 유형', tally(rows, r => r.documentType || '(읽지 못함)'), total);
  printDistribution(
    '🔢 고유번호 중간 2자리 (82=비영리, 83=국가·지자체, 89=법인격 없는 단체 / 81·85~88=영리법인)',
    tally(rows, r => midCode(r.uniqueNumber) ?? '(추출 실패)'),
    total,
  );

  // ── 여기부터가 본론: 차단 정책을 걸었다면 무슨 일이 났을까 ──────────────
  const decided = rows.filter(r => r.verdict !== '미확정');
  const pendingCount = total - decided.length;

  console.log('\n' + '─'.repeat(64));
  console.log('🚧 접수 차단 정책 시뮬레이션');
  console.log('─'.repeat(64));
  console.log(`\n정답지로 쓸 수 있는 건(사람이 승인/거절을 끝낸 건): ${decided.length}건`);
  if (pendingCount > 0) {
    console.log(`아직 pending 이라 정답을 모르는 건: ${pendingCount}건 — 아래 계산에서 제외했다.`);
  }

  const approved = decided.filter(r => r.verdict === '승인');
  console.log(`그중 승인된 기관: ${approved.length}건`);

  // 정책 A — 요청하신 "비영리로 판별되지 않으면 접수 거부" (판단 불가 포함)
  const blockedByA = decided.filter(r => r.nonProfit !== true);
  const wrongA = blockedByA.filter(r => r.verdict === '승인');

  // 정책 B — "명백히 영리인 것만 거부", 판단 불가는 통과시켜 사람이 본다
  const blockedByB = decided.filter(isDefinitelyForProfit);
  const wrongB = blockedByB.filter(r => r.verdict === '승인');

  console.log('\n[정책 A] 비영리로 판별되지 않으면 접수 거부 (판단 불가도 거부)');
  console.log(`  차단됐을 신청        : ${blockedByA.length}건`);
  console.log(`  그중 실제 정상 기관  : ${wrongA.length}건  ← 오차단`);
  console.log(`  정상 기관 오차단률   : ${pct(wrongA.length, approved.length)} (승인 ${approved.length}건 기준)`);

  console.log('\n[정책 B] 명백히 영리인 서류만 거부 (영리법인 코드 81·85~88 또는 주식회사·유한회사)');
  console.log(`  차단됐을 신청        : ${blockedByB.length}건`);
  console.log(`  그중 실제 정상 기관  : ${wrongB.length}건  ← 오차단`);
  console.log(`  정상 기관 오차단률   : ${pct(wrongB.length, approved.length)} (승인 ${approved.length}건 기준)`);

  if (wrongA.length > 0) {
    console.log('\n⚠️  정책 A 였다면 가입을 못 했을 정상 기관:');
    wrongA.forEach(r => {
      const reason = r.nonProfit === false ? '비영리 아님으로 판별'
        : r.ocrFailed ? 'OCR 실패'
          : '분석 기록 없음';
      console.log(`  · ${r.name}  [${reason}]  문서: ${r.documentType || '읽지 못함'}  번호: ${maskNumber(r.uniqueNumber)}`);
    });
  }

  // 자동 승인이 실제로 얼마나 일을 덜어주고 있는지 — 차단보다 이쪽이 먼저 개선 대상일 수 있다.
  const autoVerified = rows.filter(r => r.aiVerified === true).length;
  console.log('\n' + '─'.repeat(64));
  console.log(`🔁 자동 승인 통과: ${autoVerified}건 / ${total}건 (${pct(autoVerified, total)})`);
  console.log(`   나머지 ${total - autoVerified}건은 superAdmin 이 손으로 판단했다.`);

  const blockerCounts = new Map<string, number>();
  rows.filter(r => r.aiVerified !== true).forEach(r => {
    if (r.nameMatch === false) blockerCounts.set('기관명 불일치', (blockerCounts.get('기관명 불일치') ?? 0) + 1);
    if (!r.uniqueNumber) blockerCounts.set('고유번호 못 읽음', (blockerCounts.get('고유번호 못 읽음') ?? 0) + 1);
    if (r.nonProfit === false) blockerCounts.set('비영리 아님', (blockerCounts.get('비영리 아님') ?? 0) + 1);
    if (r.duplicate === true) blockerCounts.set('고유번호 중복', (blockerCounts.get('고유번호 중복') ?? 0) + 1);
    if (r.ocrFailed) blockerCounts.set('OCR 실패', (blockerCounts.get('OCR 실패') ?? 0) + 1);
  });
  printDistribution('🧱 자동 승인 미충족 사유 (중복 집계)', blockerCounts, total - autoVerified);

  console.log('\n' + '─'.repeat(64));
  console.log('📌 읽는 법');
  console.log('  · 정책 A 오차단률이 0% 에 가깝고 표본이 충분하면 → 접수 차단을 검토할 만하다.');
  console.log('  · 0% 가 아니면 그 숫자가 곧 "가입을 못 하고 이탈했을 복지관 수" 다.');
  console.log('  · 표본이 적으면(수십 건 미만) 어느 수치도 근거가 되지 못한다 —');
  console.log('    이때는 차단 대신 제출 전 안내·사전 검사부터 넣는 편이 안전하다.');
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error('\n❌ 진단 실패:', error);
    process.exit(1);
  });
