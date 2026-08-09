/**
 * 진단 스크립트(READ-ONLY) — 바우처(국비) 정산의 이름 기반 수급자 매칭 실태 조사
 *
 * 배경: voucherPayments 에는 beneficiaryId 가 없어 정산이 **공백 제거한 이름**으로 수급자를
 * 찾는다(monthlyReportCalculations.ts:130, useMonthlyCalculations.ts:91). 실제 결제 엑셀에는
 * 동명이인을 구분하려고 `이영미(운정)` 같은 괄호형, `정재훈B` 같은 접미사형 표기가 쓰이는데,
 * 현재 정규화는 공백만 제거하므로 이런 행이 매칭에 실패해 정산·대조에서 조용히 빠질 수 있다.
 *
 * 이 스크립트는 "실제로 몇 건이 새고 있는가"를 세어 ID 전환 작업의 규모와 긴급도를 정한다.
 * **쓰기 없음. 어떤 문서도 수정하지 않는다.**
 *
 * 측정 항목
 *   A. 현재 로직 재현 — 공백 제거 + 활성 수급자만 → 매칭 실패 건수 (= 지금 새고 있는 양)
 *   B. 종결 수급자까지 후보에 넣으면 회수되는 건수
 *   C. 표기 정규화(괄호·접미사 분리)까지 하면 추가 회수되는 건수
 *   D. 이름만으로는 못 가르는 동명이인 — 생년월일 복합키가 필요한 실제 규모
 *   E. beneficiaries 의 birthDate 충전율·형식 (복합키 실현 가능성)
 *   F. 수급자 문서 이름에도 괄호·접미사 표기가 쓰이는지 (정규화 방향 결정)
 *
 * 매칭은 반드시 **기관(orgId) 안에서만** 한다 — 전체를 뭉뚱그리면 타 기관 동명이인이 섞인다.
 *
 * 실행:
 *   FIREBASE_PROJECT_ID=disability-record-app npx tsx scripts/diagnose-voucher-name-matching.ts
 *   (GOOGLE_APPLICATION_CREDENTIALS 또는 gcloud ADC 필요)
 *
 * 옵션:
 *   SAMPLE_LIMIT=10   사례 출력 개수 (기본 10, 이름은 항상 마스킹)
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

const SAMPLE_LIMIT = Number(process.env.SAMPLE_LIMIT ?? 10);

/** 개인정보 보호 — 진단 출력에 이름 원문을 남기지 않는다 */
function mask(name: unknown): string {
  const s = String(name ?? '');
  return s.length <= 1 ? s : s[0] + '*'.repeat(s.length - 1);
}

/** 현재 프로덕션 로직과 동일한 정규화 (공백 제거만) */
function currentNormalize(name: unknown): string {
  return String(name ?? '').replace(/\s/g, '');
}

/**
 * 표기 분리 — 괄호형 `이영미(운정)` / 접미사형 `정재훈B` 에서 이름과 힌트를 나눈다.
 * 한글 이름 뒤에 붙은 1~2자 라틴 문자만 접미사로 본다(한글 이름 자체를 깎지 않도록 보수적).
 */
function splitAnnotation(rawName: unknown): { base: string; hint: string | null; kind: 'paren' | 'suffix' | null } {
  const s = currentNormalize(rawName);
  const paren = s.match(/^(.+?)[（(]([^）)]*)[）)]$/);
  if (paren) return { base: paren[1], hint: paren[2] || null, kind: 'paren' };
  const suffix = s.match(/^([가-힣]{2,})([A-Za-z]{1,2})$/);
  if (suffix) return { base: suffix[1], hint: suffix[2], kind: 'suffix' };
  return { base: s, hint: null, kind: null };
}

interface Ben { id: string; name: string; birthDate: unknown; isActive: unknown; terminationDate: unknown; }

/**
 * 비활성(종결) 수급자 판정 — 스키마 주석대로 종결일자가 있으면 그것이 진실이고,
 * 없을 때만 isActive 가 이용 여부를 뜻한다. 진단에서는 "후보에서 빠졌을 가능성"을
 * 넓게 보려는 목적이므로 둘 중 하나라도 종결을 가리키면 비활성으로 센다.
 */
function isTerminated(b: Ben): boolean {
  const td = b.terminationDate;
  if (td !== undefined && td !== null && String(td) !== '') return true;
  return b.isActive === false;
}

function pushCount<K>(m: Map<K, number>, k: K, n = 1) { m.set(k, (m.get(k) ?? 0) + n); }

async function main() {
  console.log(`프로젝트: ${PROJECT_ID}`);
  console.log('READ-ONLY 진단 — 쓰기 없음\n');

  // ── 수급자 로드 (기관별 색인) ─────────────────────────────
  const benSnap = await db.collection('beneficiaries')
    .select('name', 'birthDate', 'orgId', 'isActive', 'terminationDate').get();
  console.log(`beneficiaries 전체: ${benSnap.size}명`);

  /** orgId → (정규화이름 → 후보들) */
  const byOrgActive = new Map<string, Map<string, Ben[]>>();
  const byOrgAll = new Map<string, Map<string, Ben[]>>();
  /** orgId → (표기분리이름 → 후보들) — C 측정용 */
  const byOrgAllBase = new Map<string, Map<string, Ben[]>>();

  let birthFilled = 0;
  const birthFormat = new Map<string, number>();
  const benAnnotation = new Map<string, number>(); // 수급자 이름의 표기 종류 분포

  const addTo = (m: Map<string, Map<string, Ben[]>>, org: string, key: string, b: Ben) => {
    if (!key) return;
    let inner = m.get(org);
    if (!inner) { inner = new Map(); m.set(org, inner); }
    const arr = inner.get(key);
    if (arr) arr.push(b); else inner.set(key, [b]);
  };

  benSnap.docs.forEach(d => {
    const data = d.data();
    const org = String(data.orgId ?? '');
    const b: Ben = {
      id: d.id, name: String(data.name ?? ''), birthDate: data.birthDate,
      isActive: data.isActive, terminationDate: data.terminationDate,
    };

    // E. birthDate 충전율·형식
    const bd = b.birthDate;
    if (bd !== undefined && bd !== null && String(bd) !== '') {
      birthFilled++;
      const fmt =
        typeof bd === 'object' && bd !== null && typeof (bd as { toDate?: unknown }).toDate === 'function' ? 'Timestamp'
        : /^\d{4}-\d{2}-\d{2}$/.test(String(bd)) ? 'YYYY-MM-DD'
        : /^\d{4}-\d{2}-\d{2}T/.test(String(bd)) ? 'ISO8601'
        : /^\d{8}$/.test(String(bd)) ? 'YYYYMMDD'
        : `기타(${String(bd).slice(0, 12)}…)`;
      pushCount(birthFormat, fmt);
    }

    // F. 수급자 이름 표기 종류
    const ann = splitAnnotation(b.name);
    pushCount(benAnnotation, ann.kind ?? '표기없음');

    const key = currentNormalize(b.name);
    addTo(byOrgAll, org, key, b);
    addTo(byOrgAllBase, org, ann.base, b);
    if (!isTerminated(b)) addTo(byOrgActive, org, key, b);
  });

  console.log(`  birthDate 채워진 수급자: ${birthFilled}명 (${(birthFilled / Math.max(benSnap.size, 1) * 100).toFixed(1)}%)`);
  console.log('  birthDate 형식 분포:', Object.fromEntries(birthFormat));
  console.log('  수급자 이름 표기 분포:', Object.fromEntries(benAnnotation));

  // ── 바우처 로드 ───────────────────────────────────────────
  const vSnap = await db.collection('voucherPayments')
    .select('beneficiaryName', 'orgId', 'yearMonth').get();
  console.log(`\nvoucherPayments 전체: ${vSnap.size}건`);

  let matchedNow = 0;         // A 성공
  let failedNow = 0;          // A 실패
  let recoveredByTerm = 0;    // B
  let recoveredByAnnot = 0;   // C
  let stillUnmatched = 0;     // A/B/C 모두 실패
  let ambiguousNow = 0;       // D: 이름키에 후보 2명 이상
  const voucherAnnotation = new Map<string, number>();
  const failSamples: string[] = [];
  const ambiguousSamples = new Map<string, { org: string; n: number; count: number }>();
  const orgFail = new Map<string, number>();

  vSnap.docs.forEach(d => {
    const v = d.data();
    const org = String(v.orgId ?? '');
    const rawName = v.beneficiaryName;
    const key = currentNormalize(rawName);
    const ann = splitAnnotation(rawName);
    pushCount(voucherAnnotation, ann.kind ?? '표기없음');

    const activeHit = byOrgActive.get(org)?.get(key);
    if (activeHit && activeHit.length > 0) {
      matchedNow++;
      if (activeHit.length > 1) {
        ambiguousNow++;
        const k = `${org}|${key}`;
        const prev = ambiguousSamples.get(k);
        if (prev) prev.count++;
        else ambiguousSamples.set(k, { org, n: activeHit.length, count: 1 });
      }
      return;
    }

    // 현재 로직으로는 실패
    failedNow++;
    pushCount(orgFail, org);

    const allHit = byOrgAll.get(org)?.get(key);
    if (allHit && allHit.length > 0) { recoveredByTerm++; return; }        // B: 종결자였다

    const baseHit = byOrgAllBase.get(org)?.get(ann.base);
    if (baseHit && baseHit.length > 0) { recoveredByAnnot++; return; }     // C: 표기 차이였다

    stillUnmatched++;
    if (failSamples.length < SAMPLE_LIMIT) {
      failSamples.push(`org=${org} ym=${v.yearMonth} 이름=${mask(rawName)} 표기=${ann.kind ?? '없음'}`);
    }
  });

  // ── 출력 ─────────────────────────────────────────────────
  const pct = (n: number) => `${(n / Math.max(vSnap.size, 1) * 100).toFixed(2)}%`;

  console.log('  바우처 이름 표기 분포:', Object.fromEntries(voucherAnnotation));

  console.log('\n────────── A. 현재 로직(공백제거 + 활성자만) ──────────');
  console.log(`  매칭 성공: ${matchedNow}건 (${pct(matchedNow)})`);
  console.log(`  매칭 실패: ${failedNow}건 (${pct(failedNow)})  ← 지금 정산·대조에서 빠지고 있는 양`);

  console.log('\n────────── 실패분의 원인 분해 ──────────');
  console.log(`  B. 종결 수급자였다 (후보에 포함만 하면 회수): ${recoveredByTerm}건`);
  console.log(`  C. 표기 차이였다 (괄호·접미사 정규화로 회수): ${recoveredByAnnot}건`);
  console.log(`  X. 그래도 못 찾음 (수동 매핑 또는 데이터 보완 필요): ${stillUnmatched}건`);

  console.log('\n────────── D. 동명이인 (생년월일 복합키가 필요한 규모) ──────────');
  console.log(`  이름키에 후보가 2명 이상인 바우처: ${ambiguousNow}건`);
  console.log(`  해당 이름키 종류: ${ambiguousSamples.size}개`);
  [...ambiguousSamples.entries()].slice(0, SAMPLE_LIMIT).forEach(([k, v]) => {
    const name = k.split('|')[1] ?? '';
    console.log(`    - org=${v.org} 이름=${mask(name)} 후보 ${v.n}명 / 바우처 ${v.count}건`);
  });

  if (failSamples.length) {
    console.log('\n────────── 미해소 사례 (이름 마스킹) ──────────');
    failSamples.forEach(s => console.log(`    - ${s}`));
  }

  const topOrgs = [...orgFail.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (topOrgs.length) {
    console.log('\n────────── 실패가 많은 기관 상위 5 ──────────');
    topOrgs.forEach(([org, n]) => console.log(`    - org=${org}: ${n}건`));
  }

  console.log('\n────────── 판단 가이드 ──────────');
  if (failedNow === 0) {
    console.log('  현재 매칭 실패가 0건입니다. 이름 조인이 당장 새고 있지는 않으나,');
    console.log('  동명이인(D)이 있다면 금액 합산 위험은 그대로이므로 ID 전환은 여전히 유효합니다.');
  } else {
    console.log(`  실패 ${failedNow}건 중 ${recoveredByTerm + recoveredByAnnot}건은 코드 수정만으로 회수됩니다`);
    console.log('  (종결자 포함 + 표기 정규화). 이는 ID 전환의 4단계가 아니라 즉시 고칠 수 있는 부분입니다.');
  }
  if (ambiguousNow > 0) {
    console.log(`  동명이인 ${ambiguousNow}건은 이름만으로 절대 가를 수 없습니다 → 생년월일 복합키 필요(계획 1~2단계).`);
  }

  console.log('\n완료 (읽기 전용 — 어떤 문서도 수정하지 않았습니다)');
}

main().catch(e => { console.error(e); process.exit(1); });
