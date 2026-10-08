/**
 * 진단 스크립트(READ-ONLY) — 바우처 취소 행의 형태·분포 확인
 *
 * (2026-08 이후) computeVoucherHours 는 취소 행(승인취소/매입취소)을 차감이 아니라
 * 합계에서 제외하므로 아래 '−2× 조합'은 더 이상 발생하지 않는다. 1~4 는 취소·인정결제
 * 행의 분포를 확인하는 진단 용도로 남겨 둔다.
 *
 * 5) 취소 행 형태 (ADR-0021) — 대조·월 합계는 취소 행을 '원결제 행 자체(결제구분만 바뀜,
 *    양수)'로 보고 제외만 한다. 원결제 정상 행이 남고 **음수 차감 행**이 따로 붙는 형태가
 *    들어오면 이 규칙은 원결제를 계속 센다(과다 계상). 취소 행을 부호별로 나눠 같은 날 같은
 *    분 정상/소급 짝 0건/1건/2건 이상을 세고, **음수 취소에 짝이 있는 사례**를 표시한다.
 *
 * 쓰기 없음.
 *
 * 실행:
 *   FIREBASE_PROJECT_ID=disability-record-app npx tsx scripts/diagnose-voucher-cancel-combo.ts
 *   (GOOGLE_APPLICATION_CREDENTIALS 또는 gcloud ADC 필요)
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { resolveVoucherServiceDate } from '../src/utils/voucherParserUtils';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

function mask(name: unknown): string {
  const s = String(name ?? '');
  return s.length <= 1 ? s : s[0] + '*'.repeat(s.length - 1);
}

async function main() {
  const col = db.collection('voucherPayments');

  // 전체 개수 (집계 쿼리 — 저비용)
  const totalSnap = await col.count().get();
  console.log(`voucherPayments 전체: ${totalSnap.data().count}건`);

  // 1) 취소 행 전수 조회 (보통 소수)
  const cancelSnap = await col.where('paymentType', 'in', ['승인취소', '매입취소']).get();
  console.log(`\npaymentType 취소(승인취소·매입취소) 행: ${cancelSnap.size}건`);
  const stDist = new Map<string, number>();
  const combos: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  cancelSnap.docs.forEach(d => {
    const st = String(d.data().serviceType ?? '(없음)');
    stDist.set(st, (stDist.get(st) ?? 0) + 1);
    if (st === '인정결제') combos.push(d);
  });
  console.log('  취소 행의 serviceType 분포:', Object.fromEntries(stDist));

  // 2) 인정결제 행의 paymentType 분포
  const recogSnap = await col.where('serviceType', '==', '인정결제').get();
  console.log(`\nserviceType 인정결제 행: ${recogSnap.size}건`);
  const ptDist = new Map<string, number>();
  recogSnap.docs.forEach(d => {
    const pt = String(d.data().paymentType ?? '(없음)');
    ptDist.set(pt, (ptDist.get(pt) ?? 0) + 1);
  });
  console.log('  인정결제 행의 paymentType 분포:', Object.fromEntries(ptDist));

  // 3) 이중 차감 대상 조합
  console.log(`\n>>> 취소+인정결제 조합(−2× 대상): ${combos.length}건`);
  combos.slice(0, 5).forEach(d => {
    const v = d.data();
    console.log(`  - org=${v.orgId} ym=${v.yearMonth} 이용자=${mask(v.beneficiaryName)} ` +
      `paymentType=${v.paymentType} usedHours=${v.usedHours} amount=${v.amount} approvedAt=${v.approvedAt}`);
  });

  // 4) 음수 usedHours (파서 음수 HMM 버그 영향 범위)
  const negSnap = await col.where('usedHours', '<', 0).count().get();
  console.log(`\nusedHours < 0 행: ${negSnap.data().count}건`);

  // 5) 취소 행 형태 (ADR-0021) — 취소가 있는 (기관 × 월)만 읽는다
  const minutesOf = (v: FirebaseFirestore.DocumentData) =>
    Math.round(Math.abs(Number(v.totalMinutes) || Number(v.usedHours ?? 0) * 60));
  const groupKey = (v: FirebaseFirestore.DocumentData) =>
    `${String(v.beneficiaryName ?? '').replace(/\s/g, '')}|${resolveVoucherServiceDate(v.startTime, v.approvedAt)}`;
  const orgMonths = new Set(cancelSnap.docs.map(d => `${d.data().orgId}|${d.data().yearMonth}`));
  const shape = new Map<string, { none: number; one: number; many: number }>();
  const suspects: string[] = [];
  let suspectCount = 0;
  for (const om of orgMonths) {
    const [orgId, yearMonth] = om.split('|');
    const monthSnap = await col.where('orgId', '==', orgId).where('yearMonth', '==', yearMonth).get();
    const groups = new Map<string, FirebaseFirestore.DocumentData[]>();
    monthSnap.docs.forEach(d => {
      const v = d.data();
      const arr = groups.get(groupKey(v)) ?? [];
      arr.push(v);
      groups.set(groupKey(v), arr);
    });
    groups.forEach(rows => rows.forEach(c => {
      if (c.paymentType !== '승인취소' && c.paymentType !== '매입취소') return;
      const sign = (Number(c.totalMinutes) || Number(c.usedHours ?? 0)) < 0 ? '음수' : '양수';
      const partners = rows.filter(p =>
        (p.paymentType === '정상결제' || p.paymentType === '소급결제') && p.serviceType !== '인정결제'
        && minutesOf(p) === minutesOf(c)).length;
      const cur = shape.get(sign) ?? { none: 0, one: 0, many: 0 };
      if (partners === 0) cur.none++; else if (partners === 1) cur.one++; else cur.many++;
      shape.set(sign, cur);
      if (sign === '음수' && partners > 0) {
        suspectCount++;
        if (suspects.length < 10) {
          suspects.push(`  - org=${orgId} ym=${yearMonth} 이용자=${mask(c.beneficiaryName)} ` +
            `서비스일=${resolveVoucherServiceDate(c.startTime, c.approvedAt)} 분=${minutesOf(c)} 짝=${partners}건`);
        }
      }
    }));
  }
  console.log('\n취소 행 형태 (부호별 · 같은 날 같은 분 정상/소급 짝 0건 / 1건 / 2건 이상):');
  shape.forEach((c, sign) => console.log(`  ${sign} 취소: 짝 없음 ${c.none} · 1건 ${c.one} · 2건 이상 ${c.many}`));
  console.log('  (양수 취소의 짝은 원결제가 아니라 재결제다 — 제외 규칙이 맞다)');
  console.log(`>>> 음수 취소인데 짝이 있는 사례(별도 차감 행 의심, ADR-0021): ${suspectCount}건`);
  suspects.forEach(line => console.log(line));

  console.log('\n완료 (읽기 전용 — 어떤 문서도 수정하지 않았습니다)');
}

main().catch(e => { console.error(e); process.exit(1); });
